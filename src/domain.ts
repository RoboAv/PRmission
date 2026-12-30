import { analyse, csvModel, emptyModel, type Model, type Verdict } from './model'
import type { DiagramState } from './diagram/model'
import type { LatticeState } from './lattice/workspace'
import type { Agent, Workspace, Change } from './execution/types'
export type Route =
  'home' | 'architecture' | 'requirements' | 'plan' | 'run' | 'review' | 'settings' | 'history' | 'lattice'
export type Req = {
  id: string
  title: string
  source: string
  criterion: string
  kind: 'rule' | 'fact' | 'assumption' | 'question'
  choice: string
  options: string[]
  proof: 'scenario' | 'universal'
}
export type Step = {
  id: string
  title: string
  requires: string[]
  depends: string[]
  files: string[]
  checks: string[]
  before: string
  after: string
  release: string
}
export type Check = { name: string; status: Verdict; output: string; at: string }
export type Entry = { at: string; title: string; detail: string; ref: string; data?: unknown }
export type Settings = {
  agents: Agent[]
  current: string
  mode: 'manual' | 'auto' | 'branch'
  branch: string
  base: 'head' | 'working'
  timeout: number
  context: string[]
  maxCalls: number
  cost: number
  budget: number
}
export type Project = {
  id: string
  name: string
  repo: string
  branch: string
  head: string
  dirty: boolean
  files: string[]
  task: string
  settings: Settings
  reqs: Req[]
  revision: number
  reqOK: boolean
  steps: Step[]
  version: number
  approved: boolean
  model: Model
  architectureNo: number
  architectureChange: string
  diagram: DiagramState | null
  lattice: LatticeState | null
  history: Entry[]
  done: string[]
  selected: string
  calls: number
  spent: number
  changes: Change[]
  accepted: Change[]
  retained?: Change[]
  checks: Check[]
  started: boolean
  report: string
  issues: string[]
  decisions: string[]
  risks: string[]
  ws?: Workspace
  delivered: string
  busy: string
  updated: string
  research: string
  releaseNote: string
}
export type Summary = Pick<Project, 'id' | 'name' | 'repo' | 'branch' | 'updated'>
export const now = () => new Date().toISOString()
export const lines = (s: string) => [
  ...new Set(
    s
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean),
  ),
]
export const demoFiles: Record<string, string> = {
  'src/export.ts': 'export function exportTable(table) {\n  return toCsv(table.rows)\n}\n',
  'src/table.ts':
    "import { page } from './page'\nexport const table = rows => ({rows, visibleRows: page(rows)})\n",
  'src/page.ts': 'export const page = rows => rows.slice(0, 20)\n',
  'tests/export.test.ts':
    "import { exportTable } from '../src/export'\n// Сравнить CSV с текущей страницей\n",
}
export const agentOf = (p: Project) => p.settings.agents.find((x) => x.id === p.settings.current)!
export const stepOf = (p: Project) =>
  p.steps.find((s) => s.id === p.selected && !p.done.includes(s.id)) ||
  p.steps.find((s) => !p.done.includes(s.id) && s.depends.every((d) => p.done.includes(d))) ||
  p.steps.find((s) => !p.done.includes(s.id))
export const doneAll = (p: Project) => p.steps.length > 0 && p.steps.every((s) => p.done.includes(s.id))
export function recordEvent(p: Project, title: string, detail = '', data?: unknown) {
  p.updated = now()
  p.history.unshift({
    at: p.updated,
    title,
    detail,
    ref: `Т${p.revision} · П${p.version} · А${p.architectureNo}`,
    data: data === undefined ? undefined : structuredClone(data),
  })
}
export function newProject(id: string, name: string, repo: string, task: string): Project {
  const settings: Settings = {
    agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [] }],
    current: 'codex',
    mode: 'manual',
    branch: 'prmission/' + id.slice(0, 8),
    base: 'head',
    timeout: 300,
    context: [],
    maxCalls: 50,
    cost: 0,
    budget: 0,
  }
  const p: Project = {
    id,
    name,
    repo,
    branch: '',
    head: '',
    dirty: false,
    task,
    files: [],
    settings,
    reqs: [],
    revision: 1,
    reqOK: false,
    steps: [],
    version: 1,
    approved: false,
    model: emptyModel(),
    architectureNo: 1,
    architectureChange: '',
    diagram: null,
    lattice: null,
    history: [],
    done: [],
    selected: '',
    changes: [],
    calls: 0,
    spent: 0,
    accepted: [],
    checks: [],
    started: false,
    report: '',
    issues: [],
    decisions: [],
    risks: [],
    delivered: '',
    busy: '',
    updated: now(),
    research: '',
    releaseNote: '',
  }
  recordEvent(p, 'Проект создан', task)
  return p
}
export function demo() {
  const p = newProject(
    'demo',
    'Экспорт CSV',
    '',
    'Экспортировать видимые строки таблицы в CSV, сохраняя порядок и заголовки столбцов.',
  )
  p.branch = 'demo/csv'
  p.files = Object.keys(demoFiles)
  p.reqs = [
    {
      id: 'R1',
      title: 'Сохранять порядок столбцов',
      source: 'Исходная задача',
      kind: 'rule',
      criterion: 'Заголовки совпадают с порядком в таблице',
      proof: 'scenario',
      options: [],
      choice: '',
    },
    {
      id: 'R2',
      title: 'Включать заголовок в первую строку CSV',
      source: 'Исходная задача',
      kind: 'rule',
      criterion: 'Заголовки присутствуют даже для пустой таблицы',
      proof: 'scenario',
      options: [],
      choice: '',
    },
    {
      id: 'R3',
      title: 'Какие строки попадут в файл?',
      source: 'В таблице 125 строк, на странице видно 20',
      kind: 'question',
      criterion: 'Набор идентификаторов в CSV совпадает с видимыми строками',
      proof: 'scenario',
      options: ['Только текущая страница', 'Все строки'],
      choice: 'Только текущая страница',
    },
  ]
  p.revision = 3
  p.reqOK = true
  p.version = 2
  recordEvent(p, 'Требования одобрены', 'Выгружаем текущую страницу', p.reqs)
  p.model = csvModel()
  p.steps = [
    {
      id: 'S1',
      title: 'Подготовить данные таблицы',
      files: ['src/table.ts', 'src/page.ts'],
      requires: ['R1', 'R2'],
      depends: [],
      before: 'Известен состав столбцов',
      after: 'Данные страницы доступны',
      release: 'Сохранён порядок столбцов',
      checks: ['table.headers'],
    },
    {
      id: 'S2',
      title: 'Экспортировать видимые строки',
      files: ['src/export.ts'],
      requires: ['R3'],
      depends: ['S1'],
      before: 'Таблица сформирована',
      after: 'В CSV только текущая страница',
      release: 'Пройдены сценарии выгрузки',
      checks: ['export.test.ts'],
    },
  ]
  p.done = ['S1']
  p.approved = true
  p.started = true
  recordEvent(p, 'План одобрен', 'Два шага реализации', { model: p.model, steps: p.steps })
  recordEvent(p, 'Данные таблицы подготовлены', 'S1 · Состав столбцов подтверждён')
  exampleChange(p, demoFiles['src/export.ts'])
  return p
}
export function exampleChange(p: Project, code: string) {
  const before = 'export function exportTable(table) {\n  // TODO\n}\n'
  p.changes = [
    {
      path: 'src/export.ts',
      kind: 'modified',
      before,
      after: code,
      oldMode: 100644,
      newMode: 100644,
      diff: `--- a/src/export.ts\n+++ b/src/export.ts\n@@ -1,3 +1,${code.trimEnd().split('\n').length} @@\n-${before.trimEnd().split('\n').join('\n-')}\n+${code.trimEnd().split('\n').join('\n+')}`,
    },
  ]
  p.started = true
  p.report = 'Учебный пример с фиксированным набором входных данных.'
  const m =
    /^export function exportTable\(table\)\s*\{\s*return toCsv\(table\.(rows|visibleRows)\)\s*;?\s*\}$/.exec(
      code.trim(),
    )
  const expected = p.reqs.find((r) => r.id === 'R3')?.choice === 'Все строки' ? 'rows' : 'visibleRows'
  const samples = [0, 20, 125].map((n) => {
    const table = {
      rows: Array.from({ length: n }, (_, i) => i),
      visibleRows: Array.from({ length: Math.min(n, 20) }, (_, i) => i),
    }
    return [table[expected].length, m ? table[m[1] as keyof typeof table].length : -1]
  })
  const failed = samples.some(([a, b]) => a !== b)
  p.checks = [
    {
      name: 'export.test.ts · модель CSV',
      status: !m ? 'unknown' : failed ? 'failed' : 'passed',
      output: !m
        ? 'Для этого фрагмента нет учебной модели.'
        : samples.map(([a, b]) => `Ожидалось ${a} строк, получено ${b}`).join('\n'),
      at: now(),
    },
  ]
  recordEvent(
    p,
    m ? (failed ? 'Проверка нашла расхождение' : 'Сценарии пройдены') : 'Свойство не установлено',
    p.checks[0].output,
    p.checks,
  )
}
export function ensure(v: unknown, msg: string): asserts v {
  if (!v) throw new Error(msg)
}
export const phase = (p: Project) =>
  p.busy
    ? 'В работе'
    : p.delivered
      ? 'Передано'
      : doneAll(p)
        ? 'Принято'
        : !p.reqOK
          ? 'Требования'
          : !p.approved
            ? 'Планирование'
            : p.checks.some((x) => x.status === 'failed')
              ? 'Расхождение'
              : p.started
                ? 'Приёмка'
                : 'К выполнению'
export function reqErrors(p: Project) {
  const err: string[] = []
  if (!p.task.trim()) err.push('Заполните задачу.')
  if (!p.reqs.length) err.push('Добавьте требование.')
  if (!p.reqs.some((r) => ['rule', 'question'].includes(r.kind)))
    err.push('Нужно хотя бы одно требование к поведению.')
  for (const r of p.reqs) {
    if (!r.title.trim() || !r.source.trim() || !r.criterion.trim())
      err.push(r.id + ' · Нужны формулировка, основание и критерий.')
    if (r.kind === 'question' && !r.choice.trim()) err.push(r.id + ' · Ответьте на открытый вопрос.')
  }
  if (new Set(p.reqs.map((r) => r.id)).size !== p.reqs.length) err.push('Повторяются номера требований.')
  return err
}
export function planErrors(p: Project) {
  const errors: string[] = []
  if (!p.reqOK) errors.push('Требования не одобрены.')
  if (!p.steps.length) errors.push('Добавьте шаг реализации.')
  const ids = new Set(p.steps.map((s) => s.id))
  if (ids.size !== p.steps.length) errors.push('Номера шагов должны быть уникальны.')
  const paths = new Set<string>()
  for (const s of p.steps) {
    if (
      !s.title.trim() ||
      !s.requires.length ||
      !s.files.length ||
      !s.before.trim() ||
      !s.after.trim() ||
      !s.release.trim()
    )
      errors.push(s.id + ' · Укажите цель, требования, файлы и условия трёх этапов.')
    if (s.requires.some((id) => !p.reqs.some((r) => r.id === id)))
      errors.push(s.id + ' · Неизвестное требование.')
    if (s.depends.some((id) => !ids.has(id))) errors.push(s.id + ' · Отсутствует зависимый шаг.')
    if (
      s.files.some(
        (f) =>
          !f ||
          /^([\\/]|[a-z]:)/i.test(f) ||
          f.split(/[\\/]/).some((part) => ['', '.', '..', '.git'].includes(part)),
      )
    )
      errors.push(s.id + ' · Нужны пути файлов относительно проекта.')
    s.requires.forEach((id) => paths.add(id))
  }
  for (const r of p.reqs)
    if (['rule', 'question'].includes(r.kind) && !paths.has(r.id))
      errors.push(r.id + ' · Нет связанного шага.')
  for (const c of p.changes)
    if (!p.steps.some((s) => s.files.includes(c.path)))
      errors.push(c.path + ' · Существующая правка не включена ни в один шаг.')
  const finished = new Set<string>()
  for (let i = 0; i < p.steps.length; i++)
    for (const s of p.steps) if (s.depends.every((x) => finished.has(x))) finished.add(s.id)
  if (finished.size !== ids.size) errors.push('Не удалось упорядочить шаги. Проверьте зависимости и циклы.')
  const a = analyse(p.model)
  if (a.status !== 'passed') errors.push(...a.reasons)
  return errors
}
export function checkReady(p: Project) {
  ensure(p.approved && p.reqOK && !p.delivered, 'Нужен действующий одобренный план.')
  const s = stepOf(p)
  ensure(s, 'Шаг не выбран.')
  ensure(
    s.depends.every((id) => p.done.includes(id)),
    'Не выполнены зависимости шага.',
  )
  return s
}
export function acceptanceErrors(p: Project) {
  const errors: string[] = []
  if (!p.approved || !p.reqOK || !p.started) errors.push('Сначала выполните одобренный шаг.')
  if (!p.checks.length) errors.push('Запустите проверки результата.')
  if (p.checks.some((c) => c.status === 'failed'))
    errors.push('Обнаружено нарушение. Исправьте код или пересмотрите план.')
  if (p.issues.some((i) => !p.decisions.includes(i))) errors.push('Остались несогласованные решения.')
  if (p.checks.some((c) => c.status === 'unknown' && !p.risks.includes(c.name)))
    errors.push('Для неподтверждённых свойств нужно решение человека.')
  return errors
}
export function clearAssessment(p: Project) {
  p.checks = []
  p.risks = []
  p.decisions = []
  p.issues = []
}
export function invalidate(p: Project, reason: string, req = false) {
  recordEvent(p, 'Пересмотр · ' + reason, p.steps.map((s) => s.title).join(' · '), {
    reqs: p.reqs,
    task: p.task,
    steps: p.steps,
    model: p.model,
    done: p.done,
    checks: p.checks,
    risks: p.risks,
  })
  if (req) {
    p.reqOK = false
    p.revision++
  }
  p.retained = undefined
  p.accepted = []
  p.approved = false
  p.version++
  p.done = []
  p.selected = ''
  p.started = false
  p.report = ''
  p.delivered = ''
  p.releaseNote = ''
  clearAssessment(p)
}
export function acceptStep(p: Project) {
  const s = checkReady(p),
    errors = acceptanceErrors(p)
  ensure(!errors.length, errors.join(' '))
  recordEvent(p, p.risks.length ? 'Принято с риском' : 'Шаг принят', s.id + ' · ' + s.title, {
    agent: agentOf(p).name,
    checks: p.checks,
    risks: p.risks,
    decisions: p.decisions,
    changes: p.changes,
  })
  p.done.push(s.id)
  p.accepted = structuredClone(p.changes)
  p.selected = ''
  p.started = false
  if (!doneAll(p)) {
    clearAssessment(p)
    p.report = ''
  }
}
