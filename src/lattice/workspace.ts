import {
  assemble,
  completedSource,
  escapeSource,
  holes,
  join,
  meet,
  shapeKey,
  substitute,
  type Conflict,
} from './engine.ts'
import { closure, completeContext, literalEvidence, csvContext, emptyContext, type Context } from './fca.ts'

export interface SketchNode {
  // Each entry is the current partial fragment in a root slot. null = ⊤.
  fields: string[] | null
}

export interface Diagnostic extends Conflict {
  slot: number
}

export type Action = 'root' | 'fill' | 'join' | 'meet' | 'revise'
export interface Event {
  action: Action
  node: number
  parents: number[] // event indices, not node indices
  note: string
  at: number
  fragment?: string
  conflicts?: Diagnostic[]
}

export interface Draft {
  title: string
  path: string
  original: string
  template: string
  nodes: SketchNode[]
  events: Event[]
  active: number
}
export interface Editor {
  path: string
  original: string
  template: string
  title: string
}

export interface LatticeState {
  drafts: Draft[]
  current: number
  context: Context
  editor?: Editor
}

export const emptyState = (): LatticeState => ({ drafts: [], current: 0, context: emptyContext() })

export function createDraft(input: Editor): Draft {
  const slots = holes(input.template)
  // A complete file is a direct substitution into the one-hole program.
  const template = slots.length ? input.template : '□код'
  const fields = holes(template).map((h) => template.slice(h.start, h.end))
  const base: Draft = {
    ...input,
    template,
    nodes: [{ fields }],
    active: 0,
    events: [{ node: 0, note: 'Основание', at: Date.now(), action: 'root', parents: [] }],
  }
  return slots.length ? base : fill(base, 0, 0, input.template)
}

export function sourceOf(draft: Draft, node = draft.events[draft.active].node): string | null {
  const data = draft.nodes[node].fields
  if (!data) return null
  return expand(draft.template, data)
}

function expand(template: string, fields: string[]): string {
  const pieces: string[] = []
  let next = 0
  const slots = holes(template)
  for (let i = 0; i < slots.length; i++) {
    const h = slots[i]
    pieces.push(template.slice(next, h.start), fields[i])
    next = h.end
  }
  pieces.push(template.slice(next))
  return assemble(pieces)
}

export const activeNode = (d: Draft) => d.events[d.active].node

// A length is only a cheap rejection filter. Always compare the exact keys on
// hits. Keep this cache out of the persistent model and discard it on reload.
const lengths = new WeakMap<SketchNode, { template: string; length: number }>()

function record(draft: Draft, fields: string[] | null, change: Omit<Event, 'node' | 'at'>): Draft {
  const key = fields === null ? null : shapeKey(expand(draft.template, fields))
  const existing = draft.nodes.findIndex((n) => {
    if (!n.fields || key === null) return n.fields === null && key === null
    const known = lengths.get(n)
    if (known && known.template === draft.template && known.length !== key.length) return false
    const candidate = shapeKey(expand(draft.template, n.fields))
    if (!known) lengths.set(n, { template: draft.template, length: candidate.length })
    return candidate === key
  })
  const node = existing === -1 ? draft.nodes.length : existing
  const created = { fields }
  if (existing === -1 && key !== null) lengths.set(created, { template: draft.template, length: key.length })
  return {
    ...draft,
    nodes: existing === -1 ? [...draft.nodes, created] : draft.nodes,
    active: draft.events.length,
    events: [...draft.events, { ...change, at: Date.now(), node }],
  }
}

export function openPlaces(draft: Draft) {
  const current = draft.nodes[activeNode(draft)]
  return (
    current.fields?.flatMap((field, slot) => holes(field).map((h, local) => ({ ...h, slot, local }))) ?? []
  )
}

export function fill(draft: Draft, slot: number, local: number, fragment: string): Draft {
  const fields = draft.nodes[activeNode(draft)].fields?.slice()
  if (!fields || fields[slot] === undefined) throw new Error('Нет подходящего места для подстановки.')
  const selected = holes(fields[slot])[local]
  if (!selected) throw new Error('Это место уже заполнено.')
  fields[slot] = substitute(fields[slot], local, fragment)
  return record(draft, fields, {
    action: 'fill',
    parents: [draft.active],
    fragment,
    note: 'Подстановка в □' + (selected.label || String(local + 1)),
  })
}

export function revise(draft: Draft, slot: number, fragment: string): Draft {
  const fields = draft.nodes[activeNode(draft)].fields?.slice()
  if (!fields || fields[slot] === undefined) throw new Error('Нет фрагмента для пересмотра.')
  fields[slot] = fragment
  return record(draft, fields, {
    action: 'revise',
    parents: [draft.active],
    fragment,
    note: 'Пересмотр места ' + (slot + 1),
  })
}

export function combineDraft(draft: Draft, otherEvent: number, operation: 'join' | 'meet'): Draft {
  const left = draft.nodes[activeNode(draft)].fields
  const right = draft.nodes[draft.events[otherEvent].node].fields
  const parents = [draft.active, otherEvent]
  const note = operation === 'join' ? 'Объединение' : 'Общее приближение'
  if (!left || !right) {
    return record(draft, operation === 'join' ? null : (left ?? right), { action: operation, parents, note })
  }
  const conflicts: Diagnostic[] = []
  const values: string[] = []
  left.forEach((a, slot) => {
    const b = right[slot]
    if (operation === 'meet') {
      values.push(meet(a, b)!)
    } else {
      const result = join(a, b)
      if (result.value !== null) values.push(result.value)
      for (const c of result.conflicts) conflicts.push({ ...c, slot })
    }
  })
  return record(draft, conflicts.length ? null : values, {
    action: operation,
    parents,
    note: conflicts.length ? 'Конфликт подстановок' : note,
    conflicts,
  })
}

export function latestEvent(draft: Draft, node: number): number {
  return draft.events.findLastIndex((e) => e.node === node)
}

export function readySource(draft: Draft, current: string): string {
  if (!draft.path) throw new Error('Привяжите черновик к файлу проекта.')
  if (current !== draft.original)
    throw new Error('Исходный файл изменился. Сверьте различия и создайте новую основу.')
  const code = sourceOf(draft)
  if (code === null) throw new Error('Разрешите конфликт перед проверкой.')
  const output = completedSource(code)
  if (output === current) throw new Error('Файл уже содержит этот код.')
  return output
}

export function createDemoLattice(): LatticeState {
  const original = 'export function exportTable(table) {\n  return toCsv(table.rows)\n}\n'
  const base = createDraft({
    title: 'Экспорт таблицы',
    path: 'src/export.ts',
    original,
    template: escapeSource(original).replace('table.rows', '□строки'),
  })
  let draft = fill(base, 0, 0, 'table.rows')
  draft = fill({ ...draft, active: 0 }, 0, 0, 'table.rows.filter(□условие)')
  draft = fill(draft, 0, 0, 'row => row.visible')
  draft = fill({ ...draft, active: 0 }, 0, 0, 'table.visibleRows')
  const pair = createDraft({
    title: 'Две подстановки',
    path: '',
    original: '',
    template: 'writeCsv(□строки, □столбцы)',
  })
  const one = fill(pair, 0, 0, 'table.visibleRows')
  const two = fill({ ...one, active: 0 }, 1, 0, 'table.visibleColumns')
  const both = combineDraft(two, 1, 'join')
  const same = fill({ ...both, active: 1 }, 1, 0, 'table.visibleColumns')
  return { drafts: [draft, same], current: 0, context: csvContext() }
}

/** A selected sketch wins over an older or newer copy of the same file.
 * Standalone snippets cannot be matched by their title or origin string. */
function scopedDrafts(data: LatticeState | null | undefined, scope: string[]) {
  const result = new Map<string, Draft>()
  if (!data) return result
  const allowed = new Set(scope)
  for (const draft of data.drafts) {
    if (draft.path && allowed.has(draft.path)) result.set(draft.path, draft)
  }
  const current = data.drafts[data.current]
  if (current?.path && allowed.has(current.path)) result.set(current.path, current)
  return result
}

export interface SketchSummary {
  file: string
  sketch: string | null
  reason: string
  open: number
  analogies: Array<{ file: string; features: string[] }>
}

/** Rebuild the context inside the granted file set. Neither free-form labels
 * nor externally supplied origin strings are evidence of permission. */
export function summarizeLattice(data: LatticeState | null | undefined, scopes: string[]): SketchSummary[] {
  if (!data) return []
  const sketches = Array.from(scopedDrafts(data, scopes), ([file, draft]) => {
    const sketch = sourceOf(draft)
    return {
      file,
      sketch,
      reason: draft.events[draft.active].action,
      open: sketch === null ? 0 : holes(sketch).length,
    }
  })
  // Only send observed literal values that occur in at least one in-scope
  // program. Never send manually authored evidence, source notes or names.
  const literals = [
    ...new Set(
      data.context.attributes.flatMap((a) =>
        a.literal &&
        sketches.some((s) => s.sketch !== null && literalEvidence(s.sketch, a.literal!) === 'yes')
          ? [a.literal]
          : [],
      ),
    ),
  ]
  const complete = sketches.filter((s) => s.sketch !== null && !s.open)
  return sketches.map((s) => {
    const peers = complete.filter((o) => o.file !== s.file)
    const query = literals.flatMap((v, i) =>
      s.sketch !== null && literalEvidence(s.sketch, v) === 'yes' ? [i] : [],
    )
    if (!peers.length || !query.length) return { ...s, analogies: [] }
    const local = completeContext({
      attributes: literals.map((literal) => ({ title: literal, literal })),
      samples: peers.map((p) => ({ title: p.file, code: p.sketch!, origin: p.file, values: [] })),
    })
    const { extent, intent } = closure(local, query)
    return {
      ...s,
      analogies: extent.map((i) => ({ file: peers[i].file, features: intent.map((j) => literals[j]) })),
    }
  })
}

/** For an open sketch, the known chunks must remain ordered and anchored at
 * both ends. This establishes only text preservation, never semantic safety.
 * Unlike a wildcard regexp this scan has no exponential backtracking. */
export function preservesSketch(sketch: string, actual: string) {
  const locations = holes(sketch)
  if (!locations.length) return completedSource(sketch) === actual
  const prefix = sketch.slice(0, locations[0].start).replaceAll('□□', '□')
  const suffix = sketch.slice(locations.at(-1)!.end).replaceAll('□□', '□')
  if (!actual.startsWith(prefix) || !actual.endsWith(suffix)) return false
  let next = prefix.length
  for (let i = 1; i < locations.length; i++) {
    const part = sketch.slice(locations[i - 1].end, locations[i].start).replaceAll('□□', '□')
    const found = actual.indexOf(part, next)
    if (found === -1) return false
    next = found + part.length
  }
  return next <= actual.length - suffix.length
}

export async function compareAgentChanges(
  data: LatticeState | null | undefined,
  changes: ReadonlyArray<{ path: string; kind?: string }>,
  readFile: (path: string) => Promise<string>,
): Promise<string[]> {
  const drafts = scopedDrafts(
    data,
    changes.map((c) => c.path),
  )
  const issues: string[] = []
  for (const { path, kind } of changes) {
    const draft = drafts.get(path)
    if (!draft) continue
    const sketch = sourceOf(draft)
    if (sketch === null) {
      issues.push(path + ' — в выбранном узле конфликт подстановок.')
    } else if (kind === 'deleted' || kind === 'removed' || kind === 'delete') {
      issues.push(path + ' — агент удалил файл, связанный с черновиком.')
    } else {
      try {
        const actual = await readFile(path)
        if (!preservesSketch(sketch, actual))
          issues.push(
            path +
              ' — изменения расходятся с кодом узла #' +
              (activeNode(draft) + 1) +
              '. Сверьте подстановки.',
          )
      } catch {
        issues.push(path + ' — не удалось сверить изменённый файл с черновиком.')
      }
    }
  }
  return issues
}
