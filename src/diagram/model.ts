/** Structural identities never depend on labels, coordinates or the current level. */
export type Origin = 'spec' | 'scan' | 'user' | 'agent'
export type Mode = 'core' | 'project'
export type Direction = 'in' | 'out'
export type Kind = 'component' | 'folder' | 'file' | 'symbol'
export interface Port {
  id: string
  name: string
  direction: Direction
  type: string
  /** A boundary delegates to a port on one direct child, with the same direction. */
  delegate?: string
}
export interface Unit {
  id: string
  parent: string
  name: string
  description: string
  kind: Kind
  origin: Origin
  ports: Port[]
  path?: string
  requirement?: string
  check?: string
  step?: string
  line?: number
  action?: string
  composite?: boolean
}
export interface Wire {
  id: string
  parent: string
  name: string
  source: string
  target: string
  output: string
  input: string
  origin: Origin
  evidence?: string
}
export interface Graph {
  nodes: Unit[]
  links: Wire[]
  analysis?: { read: number; total: number; unresolved: number; skipped: string[] }
}
export interface Trace {
  agent: string
  task: string
  step: string
  phase: string
  issue: string
  files: string[]
  requirements: string[]
  checks: string[]
}
export interface Point {
  x: number
  y: number
}
export interface Camera extends Point {
  zoom: number
}
export interface Place {
  picked?: string
  camera?: Camera
}
export interface Revision {
  graph: Graph
  at: string
  summary: string
  trace?: Trace
}
export interface Board {
  versions: Revision[]
  lastReport?: Graph['analysis']
  draft?: Graph
  undo: Delta[]
  redo: Delta[]
  /** An integer selects a read-only historical snapshot. */
  viewing?: number
  parent: string
  places: Record<string, Place>
  positions: Record<string, Point>
}
export interface DiagramState {
  format: 'components-1'
  mode: Mode
  core: Board
  project: Board
}
export const origins: Record<Origin, string> = {
  spec: 'Модель PRmission',
  scan: 'Из проекта',
  user: 'Правка автора',
  agent: 'Предложение агента',
}
export const kinds: Record<Kind, string> = {
  component: 'Компонент',
  folder: 'Каталог',
  file: 'Файл',
  symbol: 'Объявление',
}
export function uid(): string {
  return 'u-' + crypto.randomUUID()
}
export function makeUnit(name: string, parent = '', id = uid()): Unit {
  return { id, parent, name, description: '', kind: 'component', origin: 'user', ports: [] }
}
export function makePort(direction: Direction, name: string, type = '*', id = uid()): Port {
  return { id, direction, name, type }
}
export function makeWire(from: Unit, to: Unit, name: string, origin: Origin = 'user', id = uid()): Wire {
  const output = makePort('out', name, '*', id + '-out')
  const input = makePort('in', name, '*', id + '-in')
  from.ports.push(output)
  to.ports.push(input)
  return {
    id,
    parent: from.parent,
    name,
    source: from.id,
    target: to.id,
    output: output.id,
    input: input.id,
    origin,
  }
}
export function indexGraph(g: Graph) {
  const children = new Map<string, Unit[]>()
  const units = new Map<string, Unit>()
  const ports = new Map<string, { owner: Unit; port: Port }>()
  for (const n of g.nodes) {
    units.set(n.id, n)
    const siblings = children.get(n.parent)
    if (siblings) siblings.push(n)
    else children.set(n.parent, [n])
    for (const port of n.ports) ports.set(port.id, { owner: n, port })
  }
  const wires = new Map(g.links.map((w) => [w.id, w]))
  return { units, children, ports, wires }
}
export type Index = ReturnType<typeof indexGraph>
export function ancestors(ix: Index, id: string) {
  const result: Unit[] = []
  const seen = new Set<string>()
  let node = ix.units.get(id)
  while (node && !seen.has(node.id)) {
    seen.add(node.id)
    result.push(node)
    node = ix.units.get(node.parent)
  }
  return result.reverse()
}
export function descendants(ix: Index, id: string) {
  const ids = new Set([id])
  for (const current of ids) {
    for (const child of ix.children.get(current) || []) ids.add(child.id)
  }
  return ids
}
export function removeUnit(g: Graph, id: string) {
  const ids = descendants(indexGraph(g), id)
  g.nodes = g.nodes.filter((n) => !ids.has(n.id))
  g.links = g.links.filter((w) => !ids.has(w.source) && !ids.has(w.target))
  // Leave missing delegation targets visible to the validator and the author.
}
/** Keep the public interface when intentionally returning a composite to a single block. */
export function collapseUnit(g: Graph, id: string) {
  const ix = indexGraph(g)
  const owner = ix.units.get(id)
  if (!owner) throw new Error('Не найден составной компонент.')
  const ids = descendants(ix, id)
  ids.delete(id)
  g.nodes = g.nodes.filter((n) => !ids.has(n.id))
  g.links = g.links.filter((w) => !ids.has(w.source) && !ids.has(w.target))
  owner.origin = 'user'
  owner.composite = false
  for (const p of owner.ports) delete p.delegate
}
export function compatible(a: Port, b: Port) {
  return a.type === '*' || b.type === '*' || a.type === b.type
}
export interface Issue {
  object: string
  message: string
}
export function validate(g: Graph, ix = indexGraph(g)): Issue[] {
  const issues: Issue[] = []
  const done = new Set<string>()
  const used = new Set<string>()
  function issue(object: string, message: string) {
    issues.push({ object, message })
  }
  function identity(id: string, object: string) {
    if (!id || used.has(id)) issue(object, 'Идентификатор отсутствует или повторяется')
    used.add(id)
  }
  for (const n of g.nodes) {
    identity(n.id, n.id)
    if (!n.name.trim()) issue(n.id, 'Компоненту нужно имя')
    if (n.parent && !ix.units.has(n.parent)) issue(n.id, 'Нет родительского компонента')
    if (!done.has(n.id)) {
      const path = new Set<string>()
      let p: Unit | undefined = n
      while (p && !done.has(p.id)) {
        if (path.has(p.id)) {
          issue(p.id, 'Цикл вложенности компонентов')
          break
        }
        path.add(p.id)
        p = ix.units.get(p.parent)
      }
      for (const id of path) done.add(id)
    }
    const names = new Set<string>()
    for (const p of n.ports) {
      identity(p.id, n.id)
      const key = p.direction + '/' + p.name.trim()
      if (!p.name.trim() || !p.type.trim()) issue(n.id, 'Заполните имя и тип порта')
      if (names.has(key)) issue(n.id, 'Повторяется порт «' + p.name + '»')
      names.add(key)
      if (!p.delegate) {
        if (n.composite) issue(n.id, 'Порт «' + p.name + '» нужно связать с внутренним портом')
      } else {
        const inner = ix.ports.get(p.delegate)
        if (!inner || inner.owner.parent !== n.id || inner.port.direction !== p.direction)
          issue(n.id, 'Потеряна внутренняя связь порта «' + p.name + '»')
        else if (!compatible(p, inner.port))
          issue(n.id, 'Несовместимые типы у внешнего и внутреннего порта «' + p.name + '»')
      }
    }
  }
  const pairs = new Set<string>()
  for (const w of g.links) {
    identity(w.id, w.id)
    const from = ix.units.get(w.source)
    const to = ix.units.get(w.target)
    const a = ix.ports.get(w.output)
    const b = ix.ports.get(w.input)
    const pair = JSON.stringify([w.output, w.input])
    if (!w.name.trim()) issue(w.id, 'Нужно имя связи')
    if (pairs.has(pair)) issue(w.id, 'Такая связь уже есть')
    pairs.add(pair)
    if (!from || !to || from.parent !== w.parent || to.parent !== w.parent)
      issue(w.id, 'Связь пересекает границу компонента. Укажите интерфейсы одного уровня')
    else if (!a || !b || a.owner.id !== w.source || b.owner.id !== w.target)
      issue(w.id, 'Потерян порт. Перенаправьте или удалите связь')
    else if (a.port.direction !== 'out' || b.port.direction !== 'in')
      issue(w.id, 'Укажите направление от выхода ко входу')
    else if (!compatible(a.port, b.port))
      issue(w.id, 'Несовместимые типы портов — ' + a.port.type + ' и ' + b.port.type)
  }
  return issues
}

/** Delegation keeps external wires intact when a block is decomposed. */
export function addUnit(g: Graph, item: Unit) {
  const owner = g.nodes.find((n) => n.id === item.parent)
  if (owner?.kind === 'component' && !owner.composite && !g.nodes.some((n) => n.parent === owner.id)) {
    owner.composite = true
    owner.origin = 'user'
    for (const port of owner.ports) {
      const childPort = makePort(port.direction, port.name, port.type)
      item.ports.push(childPort)
      port.delegate = childPort.id
    }
  }
  g.nodes.push(item)
}

/** Never silently sever existing wires or change their direction when moving a subtree. */
export function reparent(g: Graph, id: string, destination: string) {
  const ix = indexGraph(g)
  const node = ix.units.get(id)
  if (!node || (destination && !ix.units.has(destination)))
    throw new Error('Не найден компонент или его новый родитель.')
  if (node.parent === destination) return
  if (descendants(ix, id).has(destination)) throw new Error('Нельзя переместить компонент внутрь себя.')
  node.parent = destination
  node.origin = 'user'
  for (const w of g.links) {
    if (w.source === id || w.target === id) {
      const source = ix.units.get(w.source)
      const target = ix.units.get(w.target)
      if (source && target && source.parent === target.parent) w.parent = source.parent
    }
  }
}

export function splitUnit(
  g: Graph,
  id: string,
  names: string[],
  labels: string[] = [],
  origin: Origin = 'user',
) {
  const owner = g.nodes.find((n) => n.id === id)
  if (!owner || names.length < 2 || g.nodes.some((n) => n.parent === id))
    throw new Error('Выберите компонент без вложенных частей.')
  const children = names.map((s, i) => ({
    ...makeUnit(s, id, origin === 'spec' ? id + '-' + i : uid()),
    origin,
    path: owner.path,
    action: owner.action,
  }))
  for (const p of owner.ports) {
    const target = p.direction === 'in' ? children[0] : children[children.length - 1]
    const inner = makePort(p.direction, p.name, p.type, origin === 'spec' ? p.id + '-inner' : uid())
    target.ports.push(inner)
    p.delegate = inner.id
  }
  owner.composite = true
  owner.origin = origin
  for (let i = 1; i < children.length; i++) {
    g.links.push(
      makeWire(
        children[i - 1],
        children[i],
        labels[i - 1] || 'Данные ' + i,
        origin,
        origin === 'spec' ? 'inside-' + id + '-' + i : uid(),
      ),
    )
  }
  g.nodes.push(...children)
  return children
}

export const latest = (b: Board) => b.versions[b.versions.length - 1]
export const displayedGraph = (b: Board) =>
  b.viewing != null ? b.versions[b.viewing].graph : (b.draft ?? latest(b).graph)
export function createBoard(graph: Graph, picked?: string): Board {
  return {
    versions: [{ graph, summary: 'Исходная модель', at: new Date().toISOString() }],
    undo: [],
    redo: [],
    parent: '',
    places: { '': { picked } },
    positions: {},
  }
}
interface Change<T> {
  before?: T
  after?: T
  id: string
  oldIndex: number
  newIndex: number
}
function changed<T extends { id: string }>(old: T[], next: T[]): Change<T>[] {
  const before = new Map(old.map((item, index) => [item.id, index]))
  const after = new Map(next.map((item, index) => [item.id, index]))
  const result: Change<T>[] = []
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const oldIndex = before.get(id) ?? -1,
      newIndex = after.get(id) ?? -1
    const a = old[oldIndex],
      b = next[newIndex]
    if (JSON.stringify(a) !== JSON.stringify(b)) result.push({ id, before: a, after: b, oldIndex, newIndex })
  }
  return result
}
export function diff(old: Graph, next: Graph) {
  return {
    nodes: changed(old.nodes, next.nodes),
    links: changed(old.links, next.links),
    before: old.analysis,
    after: next.analysis,
  }
}
export type Delta = ReturnType<typeof diff>
export function isEmpty(d: Delta) {
  return !d.nodes.length && !d.links.length && JSON.stringify(d.before) === JSON.stringify(d.after)
}
export function describe(d: Delta) {
  const list = [...d.nodes, ...d.links]
  const added = list.filter((e) => !e.before).length
  const removed = list.filter((e) => !e.after).length
  return 'Добавлено ' + added + ' · Изменено ' + (list.length - added - removed) + ' · Удалено ' + removed
}
/** Compact, readable evidence for the approval dialog, history and planning context. */
export function details(old: Graph, next: Graph, delta = diff(old, next)) {
  const before = indexGraph(old),
    after = indexGraph(next)
  function title(item: Unit | Wire, ix: Index): string {
    if ('source' in item) {
      const end = (unit: string, port: string) =>
        (ix.units.get(unit)?.name || '?') + '.' + (ix.ports.get(port)?.port.name || '?')
      return item.name + ' (' + end(item.source, item.output) + ' → ' + end(item.target, item.input) + ')'
    }
    return ancestors(ix, item.id)
      .map((n) => n.name)
      .join(' / ')
  }
  function fields(item: Unit | Wire, ix: Index) {
    if (!('ports' in item)) return []
    const refs = [item.description, item.path, item.requirement, item.step, item.check].filter(Boolean)
    const signature = item.ports.map((p) => {
      const delegate = p.delegate && ix.ports.get(p.delegate)
      const prefix = p.direction === 'in' ? 'вх. ' : 'вых. '
      return (
        prefix +
        p.name +
        ' (' +
        p.type +
        ')' +
        (delegate ? ' → ' + delegate.owner.name + '.' + delegate.port.name : '')
      )
    })
    return [...new Set([...refs, ...signature])]
  }
  return [...delta.nodes, ...delta.links].map((c) => {
    const a = c.before && title(c.before, before)
    const b = c.after && title(c.after, after)
    const main = !a ? '＋ ' + b : !b ? '− ' + a : a === b ? '↔ ' + b : a + ' → ' + b
    const from = c.before ? fields(c.before, before) : []
    const to = c.after ? fields(c.after, after) : []
    const notes = [
      ...from.filter((x) => !to.includes(x)).map((x) => '− ' + x),
      ...to.filter((x) => !from.includes(x)).map((x) => '＋ ' + x),
    ]
    return { id: c.id, present: !!c.after, main, notes }
  })
}
export function impact(old: Graph, next: Graph, delta = diff(old, next)) {
  const affected = new Set(delta.nodes.map((c) => c.id))
  for (const change of delta.links)
    for (const wire of [change.before, change.after])
      if (wire) {
        affected.add(wire.source)
        affected.add(wire.target)
      }
  const neighbors = new Map<string, Set<string>>()
  function add(a: string, b: string) {
    if (!neighbors.has(a)) neighbors.set(a, new Set())
    neighbors.get(a)!.add(b)
  }
  for (const graph of [old, next]) {
    for (const n of graph.nodes) if (n.parent) add(n.id, n.parent)
    for (const w of graph.links) {
      add(w.source, w.target)
      if (w.origin === 'scan') add(w.target, w.source)
    }
  }
  for (const id of affected) for (const target of neighbors.get(id) || []) affected.add(target)
  return affected
}
function apply<T extends { id: string }>(items: T[], edits: Change<T>[], undo: boolean) {
  const excluded = new Set(edits.map((e) => e.id))
  const original = items.filter((t) => !excluded.has(t.id))
  const entries = new Map<number, T>()
  for (const e of edits) {
    const item = undo ? e.before : e.after
    if (item) entries.set(undo ? e.oldIndex : e.newIndex, item)
  }
  let cursor = 0
  return Array.from(
    { length: original.length + entries.size },
    (_, i) => entries.get(i) ?? original[cursor++],
  )
}
function update(b: Board, next: Graph) {
  const draft = isEmpty(diff(latest(b).graph, next)) ? undefined : next
  return { ...b, draft, parent: next.nodes.some((n) => n.id === b.parent) ? b.parent : '' }
}
export function editBoard(b: Board, mutate: (copy: Graph) => void): Board {
  if (b.viewing != null) throw new Error('Историческая версия доступна для чтения.')
  const old = displayedGraph(b)
  const next = structuredClone(old)
  mutate(next)
  const delta = diff(old, next)
  if (isEmpty(delta)) return b
  return { ...update(b, next), undo: [...b.undo.slice(-59), delta], redo: [] }
}
export function travel(b: Board, back: boolean): Board {
  const stack = back ? b.undo : b.redo
  if (b.viewing != null || !stack.length) return b
  const g = displayedGraph(b)
  const delta = stack[stack.length - 1]
  const next: Graph = {
    nodes: apply(g.nodes, delta.nodes, back),
    links: apply(g.links, delta.links, back),
    analysis: back ? delta.before : delta.after,
  }
  return {
    ...update(b, next),
    undo: back ? stack.slice(0, -1) : [...b.undo, delta],
    redo: back ? [...b.redo, delta] : stack.slice(0, -1),
  }
}
export function approveBoard(b: Board, trace: Trace, summary: string): Board {
  if (b.viewing != null || !b.draft) throw new Error('Нет черновика для согласования.')
  const issues = validate(b.draft)
  if (issues.length) throw new Error(issues[0].message)
  const revision = { graph: b.draft, summary, trace: structuredClone(trace), at: new Date().toISOString() }
  return { ...b, versions: [...b.versions, revision], draft: undefined, undo: [], redo: [] }
}
