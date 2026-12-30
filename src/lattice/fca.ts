import { holes } from './engine.ts'

/** Evidence about a feature is independent from the result of a code check. */
export type Evidence = 'yes' | 'no' | 'unknown' | 'conflict' | 'na'
export interface Feature {
  title: string
  /** A non-empty literal defines the observable "source contains this text". */
  literal?: string
}
export interface Sample {
  title: string
  code: string
  origin: string
  values: Evidence[]
}
export interface Context {
  attributes: Feature[]
  samples: Sample[]
}

export const evidenceLabels: Record<Evidence, string> = {
  yes: 'Подтверждено',
  no: 'Опровергнуто',
  unknown: 'Неизвестно',
  conflict: 'Противоречие',
  na: 'Неприменимо',
}
export function literalEvidence(code: string, literal: string): Evidence {
  const slots = holes(code)
  let start = 0
  for (const h of slots) {
    if (code.slice(start, h.start).replaceAll('□□', '□').includes(literal)) return 'yes'
    start = h.end
  }
  if (code.slice(start).replaceAll('□□', '□').includes(literal)) return 'yes'
  return slots.length ? 'unknown' : 'no'
}
export function evidence(object: Sample, feature: Feature, column: number): Evidence {
  if (feature.literal) return literalEvidence(object.code, feature.literal)
  return object.values[column] ?? 'unknown'
}

export interface BinaryContext {
  columns: number
  /** Positions refer to the original rows, even when other rows are excluded. */
  included: number[]
  excluded: number[]
  rows: boolean[][]
}
export function completeContext(input: Context): BinaryContext {
  const ctx: BinaryContext = { columns: input.attributes.length, rows: [], included: [], excluded: [] }
  input.samples.forEach((sample, index) => {
    const row = input.attributes.map((attribute, column) => evidence(sample, attribute, column))
    if (row.every((value) => value === 'yes' || value === 'no')) {
      ctx.included.push(index)
      ctx.rows.push(row.map((value) => value === 'yes'))
    } else ctx.excluded.push(index)
  })
  return ctx
}
export interface Concept {
  extent: number[]
  intent: number[]
}

/** B' and B''. The intersection of zero rows contains every attribute. */
export function closure(ctx: BinaryContext, attributes: number[]): Concept {
  const indices: number[] = []
  for (let i = 0; i < ctx.rows.length; i++) {
    if (attributes.every((j) => ctx.rows[i][j])) indices.push(i)
  }
  const intent: number[] = []
  for (let j = 0; j < ctx.columns; j++) {
    if (indices.every((i) => ctx.rows[i][j])) intent.push(j)
  }
  return { extent: indices.map((i) => ctx.included[i]), intent }
}

/** Ganter's NextClosure. Stop rendering before an exponential context locks
 * the UI. A user's individual query is always computed on all complete rows. */
export function concepts(ctx: BinaryContext, limit = 128): { nodes: Concept[]; truncated: boolean } {
  const nodes: Concept[] = []
  let current: Concept | undefined = closure(ctx, [])
  while (current) {
    if (nodes.length >= limit) return { nodes, truncated: true }
    nodes.push(current)
    const base: number[] = current.intent
    current = undefined
    for (let i = ctx.columns - 1; i >= 0; i--) {
      if (base.includes(i)) continue
      const candidate = closure(ctx, [...base.filter((k) => k < i), i])
      if (candidate.intent.every((k) => k >= i || base.includes(k))) {
        current = candidate
        break
      }
    }
  }
  return { nodes, truncated: false }
}

/** Cover relations among the displayed concepts, from general to specific. */
export function covers(nodes: Concept[]): Array<[number, number]> {
  const strict = nodes.map((a) =>
    nodes.map((b) => a.intent.length < b.intent.length && a.intent.every((k) => b.intent.includes(k))),
  )
  const edges: Array<[number, number]> = []
  strict.forEach((row, i) =>
    row.forEach((yes, j) => {
      if (yes && !row.some((through, k) => through && strict[k][j])) edges.push([i, j])
    }),
  )
  return edges
}

export const emptyContext = (): Context => ({ attributes: [], samples: [] })

export function csvContext(): Context {
  const attributes = [
    { title: 'Видимые строки', literal: '.visibleRows' },
    { title: 'Вывод таблицы', literal: 'table.' },
    { title: 'Колонки', literal: '.visibleColumns' },
    { title: 'Для пользователя' },
  ]
  return {
    attributes,
    samples: [
      {
        title: 'Печать',
        code: 'print(table.visibleRows, table.visibleColumns)',
        origin: 'Пример CSV',
        values: ['unknown', 'unknown', 'unknown', 'yes'],
      },
      {
        title: 'Копирование',
        code: 'copy(table.visibleRows)',
        origin: 'Пример CSV',
        values: ['unknown', 'unknown', 'unknown', 'yes'],
      },
      {
        title: 'Резервная копия',
        code: 'backup(table.rows)',
        origin: 'Пример CSV',
        values: ['unknown', 'unknown', 'unknown', 'no'],
      },
      {
        title: 'Предпросмотр',
        code: 'preview(table.rows, table.visibleColumns)',
        origin: 'Пример CSV',
        values: [],
      },
    ],
  }
}
