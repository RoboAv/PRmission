import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addUnit,
  ancestors,
  approveBoard,
  collapseUnit,
  createBoard,
  descendants,
  details,
  diff,
  displayedGraph,
  editBoard,
  impact,
  indexGraph,
  isEmpty,
  latest,
  makeUnit,
  makeWire,
  removeUnit,
  reparent,
  splitUnit,
  travel,
  validate,
  type Graph,
  type Trace,
} from '../src/diagram/model'
import {
  analyze,
  coreGraph,
  createDemoDiagram,
  fileGraph,
  inspect,
  mergeAnalysis,
  traceFor,
} from '../src/diagram/graphs'

const trace: Trace = {
  task: 'Экспорт текущей страницы',
  agent: 'Codex',
  step: 'Реализация',
  phase: 'Приёмка',
  issue: 'Ошибка',
  requirements: ['R1'],
  checks: ['csv'],
  files: ['src/export.ts'],
}
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value))

test('PRmission и проект имеют независимые полные модели и не содержат битых ссылок', () => {
  const { project, core } = createDemoDiagram()
  const graph = displayedGraph(core)
  const ix = indexGraph(graph)
  assert.equal(ix.children.get('')?.length, 9)
  assert.equal(graph.links.filter((w) => !w.parent).length, 12)
  for (const n of ix.children.get('')!) assert.equal(ix.children.get(n.id)?.length, 3)
  assert.deepEqual(validate(graph), [])
  assert.deepEqual(validate(displayedGraph(project)), [])
  assert.equal(traceFor(ix.units.get('run')!, trace), 'Codex')
  assert.equal(ix.children.get('run-1')?.length, 4)
  assert.equal(ix.units.get('adapter-2')?.name, 'Внешний агент')
  assert.equal(traceFor(ix.units.get('plan')!, trace), 'Реализация')
  assert.notEqual(graph, displayedGraph(project))
})

test('добавление и сворачивание сохраняют внешний интерфейс и отражаются в сводке', () => {
  const start = makeUnit('Вход'),
    end = makeUnit('Потребитель')
  const g: Graph = { nodes: [start, end], links: [makeWire(start, end, 'Договор')] }
  const original = structuredClone(g)
  const middle = makeUnit('Проверка', end.id)
  middle.requirement = 'R1'
  addUnit(g, middle)
  assert.equal(end.ports[0].delegate, middle.ports[0].id)
  assert.deepEqual(validate(g), [])
  const delta = details(original, g)
  assert.ok(delta.some((d) => d.main.includes('Потребитель / Проверка') && d.notes.includes('＋ R1')))
  collapseUnit(g, end.id)
  assert.deepEqual(validate(g), [])
  assert.deepEqual(g.links, original.links)
  assert.equal(g.nodes.length, 2)
  assert.equal(end.ports[0].delegate, undefined)
})

test('вложенная декомпозиция сохраняет внешний контракт и маршруты через делегирование', () => {
  const source = makeUnit('A'),
    target = makeUnit('B'),
    end = makeUnit('C')
  const graph: Graph = {
    nodes: [source, target, end],
    links: [makeWire(source, target, 'Вход'), makeWire(target, end, 'Выход')],
  }
  const original = json(graph.links)
  const [head, tail] = splitUnit(graph, target.id, ['Чтение', 'Запись'])
  splitUnit(graph, head.id, ['Поток', 'Разбор', 'Буфер'])
  const ix = indexGraph(graph)
  assert.deepEqual(graph.links.slice(0, 2), original)
  assert.equal(ix.ports.get(target.ports[0].delegate!)?.owner.id, head.id)
  assert.equal(ix.ports.get(target.ports[1].delegate!)?.owner.id, tail.id)
  assert.deepEqual(validate(graph), [])
  assert.equal(descendants(ix, target.id).size, 6)
  const inner = ix.children.get(head.id)![0]
  assert.deepEqual(
    ancestors(ix, inner.id).map((x) => x.name),
    ['B', 'Чтение', 'Поток'],
  )
  removeUnit(graph, inner.id)
  assert.ok(validate(graph).some((p) => p.object === head.id && p.message.includes('внутренняя')))
})

test('ошибочная правка остаётся в черновике и блокирует одобрение до исправления', () => {
  const base = createBoard(coreGraph())
  const invalid = editBoard(base, (g) => removeUnit(g, 'plan-0'))
  assert.ok(validate(displayedGraph(invalid)).length)
  assert.throws(() => approveBoard(invalid, trace, 'нет согласия'))
  assert.equal(base.versions.length, 1)
  assert.ok(latest(base).graph.nodes.some((n) => n.id === 'plan-0'))
  const fixed = travel(json(invalid), true)
  assert.ok(!fixed.draft)
  assert.deepEqual(validate(displayedGraph(fixed)), [])
  assert.deepEqual(json(travel(json(fixed), false).draft), json(invalid.draft))
})

test('отмена и повтор переживают JSON, сохраняют порядок элементов и историю после ветвления', () => {
  const base = createBoard(coreGraph())
  const modified = editBoard(base, (g) => {
    removeUnit(g, 'verify')
    g.nodes.splice(2, 0, makeUnit('Второй'))
    g.nodes[0].name = 'Текст задачи'
    g.nodes.push(makeUnit('Последний'))
  })
  const renamed = editBoard(modified, (g) => {
    g.nodes[1].name = 'Проверка'
  })
  const back = travel(json(renamed), true)
  assert.deepEqual(json(back.draft), json(modified.draft))
  assert.equal(travel(back, true).draft, undefined)
  assert.deepEqual(json(travel(back, false).draft), json(renamed.draft))
  const fork = editBoard(back, (g) => {
    g.nodes[1].name = 'Другой'
  })
  assert.equal(fork.redo.length, 0)
  assert.deepEqual(validate(displayedGraph(fork)), [])
  const approved = approveBoard(fork, trace, 'Одобрено')
  assert.equal(approved.versions.length, 2)
  assert.equal(approved.undo.length, 0)
  assert.deepEqual(latest(approved).trace, trace)
  assert.equal(displayedGraph({ ...approved, viewing: 0 }).nodes[1].name, 'Валидатор')
  assert.throws(() => editBoard({ ...approved, viewing: 0 }, () => {}))
})

test('проверяются направление, тип, дубликаты связей, целостность уровней и иерархии', () => {
  const a = makeUnit('Один'),
    b = makeUnit('Два')
  const link = makeWire(a, b, 'Числа')
  const g: Graph = { nodes: [a, b], links: [link] }
  a.ports[0].type = 'number'
  b.ports[0].type = 'string'
  assert.match(validate(g)[0].message, /Несовместимые типы/)
  b.ports[0].type = '*'
  assert.deepEqual(validate(g), [])
  a.ports[0].direction = 'in'
  assert.match(validate(g)[0].message, /направление/)
  a.ports[0].direction = 'out'
  g.links.push({ ...link, id: 'copy' })
  assert.match(validate(g)[0].message, /уже есть/)
  b.parent = a.id
  assert.ok(validate(g).some((i) => i.message.includes('границу')))
  a.parent = b.id
  assert.ok(validate(g).some((i) => i.message.includes('Цикл')))
  assert.equal(ancestors(indexGraph(g), a.id).length, 2)
})

test('перемещение поддерева предотвращает циклы и выявляет связи через границу', () => {
  const a = makeUnit('Источник'),
    b = makeUnit('Цель'),
    parent = makeUnit('Контейнер')
  const graph: Graph = { nodes: [a, b, parent], links: [makeWire(a, b, 'Данные')] }
  const [nested] = splitUnit(graph, a.id, ['Один', 'Два'])
  assert.throws(() => reparent(graph, a.id, nested.id), /внутрь себя/)
  reparent(graph, a.id, parent.id)
  assert.match(validate(graph)[0].message, /границу/)
  reparent(graph, b.id, parent.id)
  assert.equal(graph.links[0].parent, parent.id)
  assert.deepEqual(validate(graph), [])
})

test('анализ различает локальные и неизвестные зависимости, поддерживает связи через каталоги', () => {
  const files = {
    'lib/view/index.ts':
      "import { format } from '../util/format'\nimport x from 'external'\nexport const render = () => 42",
    'lib/util/format.ts': 'export function format() {}\nexport class Formats {}',
    'docs/readme.md': '',
  }
  const g = analyze(Object.keys(files), files)
  assert.deepEqual(g.analysis, { read: 2, total: 3, unresolved: 1, skipped: ['docs/readme.md'] })
  assert.equal(g.links.length, 1)
  assert.equal(g.links[0].parent, 'path:lib')
  assert.equal(g.links[0].evidence, 'lib/view/index.ts → lib/util/format.ts')
  const ix = indexGraph(g)
  assert.equal(ix.ports.get(g.links[0].output)?.owner.name, 'view')
  assert.equal(ix.ports.get(g.links[0].input)?.owner.name, 'util')
  assert.equal(g.nodes.find((n) => n.name === 'render')?.line, 3)
  assert.equal(g.nodes.find((n) => n.name === 'Formats')?.line, 2)
  assert.deepEqual(validate(g), [])
  const again = analyze(Object.keys(files).reverse(), files)
  assert.ok(isEmpty(diff(g, again)))
})

test('повторный анализ обновляет факты без потери ручных правок и оценка влияния проходит по связям', () => {
  const paths = ['one.ts', 'two.ts']
  const contents = { 'one.ts': 'export function one(){}', 'two.ts': 'export function two(){}' }
  const initial = analyze(paths, contents)
  const a = initial.nodes[0],
    b = initial.nodes[1]
  a.origin = 'user'
  a.name = 'Подсистема'
  initial.links.push(makeWire(a, b, 'Контракт'))
  const next = structuredClone(initial)
  mergeAnalysis(next, analyze(paths, { ...contents, 'one.ts': 'export function changed(){}' }))
  assert.equal(next.nodes[0].name, 'Подсистема')
  assert.ok(!next.nodes.some((n) => n.name === 'one'))
  assert.ok(next.nodes.some((n) => n.name === 'changed'))
  assert.deepEqual(validate(next), [])
  assert.ok(impact(initial, next).has(b.id))
  mergeAnalysis(next, analyze(paths, contents))
  assert.equal(next.links.length, 1)
  assert.equal(next.links[0].name, 'Контракт')
})

test('анализатор не читает посторонние пути, пропускает недоступные и слишком большие файлы', async () => {
  const requests: string[] = []
  const paths = [
    '../secret.ts',
    'C:/outside.ts',
    'node.cfg',
    'src/live.ts',
    'src/huge.js',
    'src/gone.ts',
    'src/binary.py',
  ]
  const g = await inspect(paths, async (path) => {
    requests.push(path)
    if (path === 'src/gone.ts') throw Error('gone')
    return path === 'src/huge.js'
      ? '_'.repeat(200001)
      : path === 'src/binary.py'
        ? '\0'
        : 'export function live(){}'
  })
  assert.deepEqual(requests.sort(), paths.slice(3).sort())
  assert.equal(g.analysis?.read, 1)
  assert.equal(g.analysis?.skipped.length, 4)
  assert.equal(fileGraph(paths).nodes.filter((n) => n.kind === 'file').length, 5)
})
