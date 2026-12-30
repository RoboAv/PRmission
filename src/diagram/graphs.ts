import {
  type DiagramState,
  type Graph,
  type Trace,
  type Unit,
  type Port,
  type Direction,
  createBoard,
  indexGraph,
  makePort,
  makeUnit,
  makeWire,
  splitUnit,
} from './model'
import { demoFiles } from '../domain'

const subsystems = [
  [
    'rq',
    'Требования',
    'requirements',
    'Собирает контекст, требования и открытые вопросы.',
    ['Контекст задачи', 'Формализация', 'Уточнение'],
    ['условия', 'вопросы'],
  ],
  [
    'validate',
    'Валидатор',
    'requirements',
    'Ищет пропуски и противоречия в требованиях и плане.',
    ['Полнота', 'Согласованность', 'Отчёт'],
    ['пропуски', 'конфликты'],
  ],
  [
    'approve',
    'Согласование',
    'review',
    'Передаёт решения человеку и фиксирует границы одобрения.',
    ['Обзор изменений', 'Риски', 'Приёмка'],
    ['изменения', 'риск'],
  ],
  [
    'lattice',
    'Решётки',
    'lattice',
    'Хранит аппроксимации кода и истории подстановок для неизвестных.',
    ['Неизвестные', 'Подстановки', 'Аппроксимации'],
    ['контракт', 'код'],
  ],
  [
    'plan',
    'Планировщик',
    'plan',
    'Связывает шаги с требованиями, зависимостями и условиями приёмки.',
    ['Декомпозиция', 'Зависимости', 'Порядок шагов'],
    ['шаги', 'граф'],
  ],
  [
    'register',
    'Реестр версий',
    'history',
    'Хранит версии, основания решений и историю пересмотров.',
    ['Снимки', 'Решения', 'Журнал'],
    ['снимок', 'запись'],
  ],
  [
    'choice',
    'Детектор решений',
    'lattice',
    'Выявляет варианты реализации и решения, требующие выбора автора.',
    ['Альтернативы', 'Сравнение', 'Выбор'],
    ['подходы', 'различия'],
  ],
  [
    'verify',
    'Верификатор',
    'review',
    'Сопоставляет результат с критериями и показывает неподтверждённые свойства.',
    ['Критерии', 'Проверки', 'Результаты'],
    ['свойства', 'свидетельства'],
  ],
  [
    'run',
    'Координатор',
    'run',
    'Формирует задание и управляет подключённым агентом через адаптер.',
    ['Контекст шага', 'Адаптер агента', 'Ответ агента'],
    ['запрос', 'ответ'],
  ],
] as const

/** Implementation anchors describe the shipped PRmission build, never paths in the user's workspace. */
const implementations: Record<string, string[]> = {
  rq: ['proposals.ts · request', 'proposals.ts · validateReqs', 'planning.tsx · Requirements'],
  validate: ['domain.ts · reqErrors', 'domain.ts · planErrors', 'model.ts · analyse'],
  approve: ['workflow.tsx · Review', 'domain.ts · acceptanceErrors', 'domain.ts · acceptStep'],
  lattice: ['lattice/engine.ts · holes', 'lattice/engine.ts · substitute', 'lattice/workspace.ts · fill'],
  plan: ['proposals.ts · validatePlan', 'domain.ts · planErrors', 'domain.ts · stepOf'],
  register: ['store.ts · Store', 'domain.ts · recordEvent', 'workflow.tsx · History'],
  choice: ['lattice/fca.ts · concepts', 'lattice/fca.ts · covers', 'lattice/workspace.ts · combineDraft'],
  verify: ['domain.ts · checkReady', 'execution/checks.ts · runCheck', 'workflow.tsx · Review'],
  run: ['proposals.ts · request', 'execution/agents.ts · runAgent', 'proposals.ts · parseProposal'],
}

function adapterGraph(graph: Graph) {
  const owner = graph.nodes.find((n) => n.id === 'run-1')!
  const parts = [
    ['Выбор адаптера', 'execution/agents.ts · runAgent'],
    ['Codex', 'execution/codex.ts · runAppServer'],
    ['Внешний агент', 'execution/agents.ts · prmission/1'],
    ['Проверка ответа', 'execution/agents.ts · validate'],
  ].map(([name, description], i) => ({
    ...makeUnit(name, owner.id, 'adapter-' + i),
    origin: 'spec' as const,
    action: 'run',
    description: 'src/' + description,
  }))
  owner.composite = true
  for (const p of owner.ports) {
    const child = p.direction === 'in' ? parts[0] : parts[3]
    const inner = makePort(p.direction, p.name, p.type, p.id + '-inner')
    child.ports.push(inner)
    p.delegate = inner.id
  }
  graph.nodes.push(...parts)
  for (const [a, b, label] of [
    [0, 1, 'app-server'],
    [0, 2, 'prmission/1'],
    [1, 3, 'протокол'],
    [2, 3, 'JSON'],
  ] as const) {
    graph.links.push(makeWire(parts[a], parts[b], label, 'spec', 'adapter-link-' + a + b))
  }
}

export function coreGraph(): Graph {
  const nodes = subsystems.map(([id, name, action, description]) => ({
    ...makeUnit(name, '', id),
    description,
    origin: 'spec' as const,
    action,
  }))
  const pairs = [
    [0, 1, 'условия'],
    [1, 2, 'отчёт'],
    [3, 4, 'варианты'],
    [5, 4, 'версия'],
    [6, 7, 'сценарии'],
    [7, 8, 'итог'],
    [0, 3, 'контекст'],
    [4, 1, 'модель'],
    [2, 5, 'решение'],
    [3, 6, 'аналоги'],
    [4, 7, 'план'],
    [5, 8, 'допуск'],
  ] as const
  const graph: Graph = {
    nodes,
    links: pairs.map(([a, b, label]) => makeWire(nodes[a], nodes[b], label, 'spec', 'pair-' + a + b)),
  }
  for (const [id, , , , children, labels] of subsystems) {
    const parts = splitUnit(graph, id, [...children], [...labels], 'spec')
    parts.forEach((part, i) => {
      part.description = 'src/' + implementations[id][i]
    })
  }
  adapterGraph(graph)
  return graph
}

/** A single source of live annotations for both the inspector and the map. */
export function traceFor(unit: Unit, trace: Trace): string {
  if (unit.path) return trace.files.includes(unit.path) ? 'Файл задачи' : ''
  switch (unit.id.split('-')[0]) {
    case 'rq':
      return trace.requirements.length + ' треб.'
    case 'validate':
      return trace.issue ? 'Есть замечание' : ''
    case 'approve':
      return trace.phase
    case 'lattice':
      return trace.files.length + ' файл.'
    case 'plan':
      return trace.step
    case 'verify':
      return trace.checks.length + ' пров.'
    case 'run':
      return trace.agent
    default:
      return ''
  }
}

const extensions = [
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'cjs',
  'mjs',
  'py',
  'rs',
  'go',
  'java',
  'kt',
  'cs',
  'rb',
  'php',
  'cpp',
  'c',
  'h',
  'hpp',
  'swift',
]
const source = new RegExp('\\.(' + extensions.join('|') + ')$', 'i')
const fileId = (path: string) => 'path:' + path
const label = (path: string) => path.split('/').pop()!
const key = (...parts: string[]) => 'scan:' + JSON.stringify(parts)
function safePath(path: string) {
  return (
    !!path &&
    !/[:\\\0]/.test(path) &&
    !path.split('/').some((s) => !s || s === '..' || s === '.' || s === '.git')
  )
}

export function fileGraph(files: string[]): Graph {
  const seen = new Map<string, Unit>()
  for (const path of files.filter(safePath).sort()) {
    const parts = path.split('/')
    let parent = '',
      full = ''
    for (const [index, name] of parts.entries()) {
      full = full ? full + '/' + name : name
      const id = fileId(full)
      if (!seen.has(id)) {
        const isFile = index === parts.length - 1
        seen.set(id, {
          ...makeUnit(name, parent, id),
          origin: 'scan',
          kind: isFile ? 'file' : 'folder',
          path: isFile ? full : undefined,
          description: full,
        })
      }
      parent = id
    }
  }
  return { nodes: [...seen.values()], links: [] }
}

function resolveImport(files: Set<string>, file: string, spec: string) {
  const parts = file.split('/').slice(0, -1)
  for (const part of spec.split('/')) {
    if (part === '..') {
      if (!parts.length) return
      parts.pop()
    } else if (part && part !== '.') parts.push(part)
  }
  const base = parts.join('/')
  if (files.has(base)) return base
  for (const ext of extensions) {
    for (const path of [base + '.' + ext, base + '/index.' + ext, base.replace(/\.js$/, '.ts')]) {
      if (files.has(path)) return path
    }
  }
}

function facts(code: string) {
  const symbols: { name: string; line: number; declaration: string }[] = []
  const imports = new Set<string>()
  // Line-based discovery intentionally records evidence, not compiler-level certainty.
  for (const [i, text] of code.split(/\r?\n/).entries()) {
    const line = text.trim().slice(0, 1000)
    if (!line || /^(\/\/|#(?!include)|\/\*|\*)/.test(line)) continue
    const declaration =
      line.match(
        /^(?:(?:export|default|declare|public|protected|private|static|abstract|pub|async|final)\s+)*(?:function\*?|class|interface|type|enum|struct|fn|def|func|fun|module)\s+([\w$]+)/,
      ) || line.match(/^(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s+)?(?:function\b|[^;]+=>)/)
    if (declaration)
      symbols.push({
        name: declaration[1],
        line: i + 1,
        declaration: line.split(/\{|=>/, 1)[0].trim().slice(0, 160),
      })
    for (const match of line.matchAll(
      /(?:\bfrom\s+|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*|#include\s*)['"]([^'"]+)['"]/g,
    )) {
      imports.add(match[1])
    }
  }
  return { symbols, imports }
}

/** Expose an import at the least common container, delegating through intermediate folders. */
function importsBetween(graph: Graph, from: Unit, to: Unit, nodes: Map<string, Unit>) {
  const left = from.path!,
    right = to.path!
  let level = 0
  const a = left.split('/'),
    b = right.split('/')
  while (level < Math.min(a.length, b.length) - 1 && a[level] === b[level]) level++
  const path = (parts: string[]) => fileId(parts.slice(0, level + 1).join('/'))
  const id = key('import', left, right)
  function boundary(unit: Unit, end: string, direction: Direction, name: string): Port {
    let delegate: string | undefined
    for (;;) {
      const port: Port = makePort(direction, name, 'module', key(id, unit.id, direction))
      if (delegate) port.delegate = delegate
      unit.ports.push(port)
      if (unit.id === end) return port
      delegate = port.id
      unit = nodes.get(unit.parent)!
    }
  }
  const output = boundary(from, path(a), 'out', left + ' → ' + right)
  const input = boundary(to, path(b), 'in', left + ' → ' + right)
  graph.links.push({
    id,
    source: path(a),
    target: path(b),
    origin: 'scan',
    parent: nodes.get(path(a))!.parent,
    output: output.id,
    input: input.id,
    name: 'импорт ' + label(right),
    evidence: left + ' → ' + right,
  })
}

export function analyze(files: string[], contents: Record<string, string>): Graph {
  const graph = fileGraph(files)
  const units = indexGraph(graph).units
  const paths = new Set(graph.nodes.filter((n) => n.path).map((n) => n.path!))
  const stats = { total: paths.size, read: 0, unresolved: 0, skipped: [] as string[] }
  for (const path of paths) {
    if (!source.test(path) || !Object.hasOwn(contents, path)) {
      stats.skipped.push(path)
      continue
    }
    const file = units.get(fileId(path))!
    const { symbols, imports } = facts(contents[path])
    stats.read++
    const declared = new Map<string, number>()
    for (const { name, line, declaration } of symbols) {
      const occurrence = (declared.get(name) ?? 0) + 1
      declared.set(name, occurrence)
      graph.nodes.push({
        ...makeUnit(name, file.id, key('symbol', path, name, String(occurrence))),
        kind: 'symbol',
        origin: 'scan',
        path,
        line,
        description: declaration,
      })
    }
    const resolved = new Set<string>()
    for (const spec of imports) {
      const target = spec.startsWith('.') ? resolveImport(paths, path, spec) : undefined
      if (!target) stats.unresolved++
      else if (target !== path && !resolved.has(target)) {
        importsBetween(graph, file, units.get(fileId(target))!, units)
        resolved.add(target)
      }
    }
  }
  graph.analysis = stats
  return graph
}

export async function inspect(files: string[], readFile: (path: string) => Promise<string>) {
  const contents: Record<string, string> = {}
  const queue = files.filter((p) => safePath(p) && source.test(p)).slice(0, 200)
  for (let index = 0; index < queue.length; index += 5) {
    await Promise.all(
      queue.slice(index, index + 5).map(async (path) => {
        try {
          const code = await readFile(path)
          if (code.length <= 200_000 && !code.includes('\0')) contents[path] = code
        } catch {
          /* The analysis summary accounts for every skipped path. */
        }
      }),
    )
  }
  return analyze(files, contents)
}

/** Keep authored structure, ports and links. Refresh scanner-owned facts only. */
export function mergeAnalysis(graph: Graph, found: Graph) {
  const newUnits = indexGraph(found).units
  const keep = new Set<string>()
  for (const w of graph.links)
    if (w.origin !== 'scan') {
      keep.add(w.source)
      keep.add(w.target)
    }
  for (const n of graph.nodes) if (n.origin !== 'scan') keep.add(n.id)
  const previous = indexGraph(graph).units
  for (const id of keep) {
    const parent = previous.get(id)?.parent
    if (parent) keep.add(parent)
  }
  graph.nodes = graph.nodes.filter((n) => newUnits.has(n.id) || keep.has(n.id))
  for (const fresh of found.nodes) {
    const old = previous.get(fresh.id)
    if (!old) graph.nodes.push(fresh)
    else {
      const ports = old.ports.filter((p) => !p.id.startsWith('scan:'))
      if (old.origin === 'scan') Object.assign(old, fresh)
      const retained = old.origin === 'scan' ? ports : old.ports
      const known = new Set(retained.map((p) => p.id))
      old.ports = [...retained, ...fresh.ports.filter((p) => !known.has(p.id))]
    }
  }
  graph.links = graph.links.filter((w) => w.origin !== 'scan')
  const keepLinks = new Set(graph.links.map((w) => w.id))
  graph.links.push(...found.links.filter((w) => !keepLinks.has(w.id)))
  graph.analysis = found.analysis
}

export function initialize(files: string[], project = fileGraph(files)): DiagramState {
  return {
    format: 'components-1',
    mode: 'core',
    core: createBoard(coreGraph(), 'plan'),
    project: createBoard(project, project.nodes[0]?.id),
  }
}
export function createDemoDiagram(contents: Record<string, string> = demoFiles) {
  return initialize(Object.keys(contents), analyze(Object.keys(contents), contents))
}
