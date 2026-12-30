import './style.css'
import { createRoot } from 'react-dom/client'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  ArrowRight,
  Boxes,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CircleAlert,
  CircleCheck,
  Clock3,
  CodeXml,
  FileCheck2,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  History as Clock,
  Layers3,
  LayoutDashboard,
  ListChecks,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Settings,
  ShieldCheck,
  Square,
  Workflow,
  X,
} from 'lucide-react'
import DiagramView, { createDemoDiagram } from './diagram/DiagramView'
import LatticeView, { createDemoLattice } from './lattice/LatticeView'
import { agentOf, demoFiles, doneAll, phase, stepOf, type Project, type Route, type Summary } from './domain'
import { errorText, Flag, Modal, short, stamp, Toggle, type Screen } from './ui'
import { Planning, Requirements } from './planning'
import { Run, Review, History } from './workflow'
import { Config, Create } from './config'

const routes = {
  home: ['Обзор', LayoutDashboard],
  architecture: ['Архитектура', Boxes],
  requirements: ['Требования', FileCheck2],
  plan: ['План', Workflow],
  lattice: ['Решётки кода', Network],
  run: ['Выполнение', Play],
  review: ['Проверки', ShieldCheck],
  history: ['История', Clock],
  settings: ['Настройки', Settings],
} as const
const sidebar: Route[] = [
  'home',
  'architecture',
  'requirements',
  'plan',
  'lattice',
  'run',
  'review',
  'history',
]
const pipeline: Route[] = ['requirements', 'plan', 'run', 'review']
const titles: Record<string, string> = {
  create: 'Снимок проекта',
  research: 'Исследование контекста',
  requirements: 'Уточнение требований',
  plan: 'Подготовка модели',
  implement: 'Реализация шага',
  checks: 'Проверка изменений',
  deliver: 'Передача результата',
  snapshot: 'Обновление снимка',
  accept: 'Приёмка',
  stage: 'Подстановка в файл',
}
function Logo() {
  return (
    <div className="brand">
      <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
        <rect width="32" height="32" rx="9" fill="#5453d9" />
        <path d="M10 23V9h9a4 4 0 0 1 0 8h-4" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="10" cy="23" r="2.7" fill="white" />
        <circle cx="16" cy="17" r="2.6" fill="#a1fae0" />
      </svg>
      <strong>PRmission</strong>
    </div>
  )
}
function Home({ p, go }: Screen) {
  const s = stepOf(p),
    failed = p.checks.find((x) => x.status === 'failed')
  const finished = doneAll(p),
    stage = !p.reqOK ? 0 : !p.approved ? 1 : !p.started && !finished ? 2 : 3
  const dest: Route = finished ? 'run' : pipeline[stage]
  const metrics = [
    p.reqs.length + ' записей',
    p.steps.length + ' шагов',
    p.done.length + ' из ' + p.steps.length + ' принято',
    failed ? 'Есть расхождение' : p.checks.length + ' результатов',
  ]
  const csv = !p.ws && failed
  const highlight = csv
    ? 'В CSV попали лишние строки'
    : failed
      ? 'Проверка обнаружила ошибку'
      : p.delivered
        ? 'Результат передан'
        : finished
          ? 'Все шаги приняты'
          : !p.reqOK
            ? 'Уточните требования'
            : !p.approved
              ? 'Согласуйте план'
              : s?.title
  return (
    <>
      <div className="intro">
        <div className="row eyebrow">
          {!p.ws ? 'Учебный проект' : 'Локальный проект'} <span> / </span>
          <GitBranch size={14} />
          {p.branch}
          {p.ws && ' · ' + p.head.slice(0, 8)}
        </div>
        <h1>{p.name}</h1>
        <p>{p.task}</p>
      </div>
      <div className="pipeline">
        {pipeline.map((r, i) => {
          const [label, Icon] = routes[r],
            complete = i < stage || finished
          return (
            <button
              key={r}
              onClick={() => go(r)}
              className={complete ? 'complete' : i === stage ? (failed ? 'blocked' : 'current') : ''}
            >
              <span className="mark">{complete ? <Check /> : <Icon />}</span>
              <div>
                <b>{label}</b>
                <small>{metrics[i]}</small>
              </div>
              {i < 3 && <ChevronRight className="sep" />}
            </button>
          )
        })}
      </div>
      <div className="dashboard">
        <div className="stack">
          <div className="panel stack focusPanel">
            <div className="row spread">
              <div className="row">
                <Activity size={18} />
                <h3>{s ? (p.started ? 'Результат шага' : 'Следующее действие') : 'Состояние задачи'}</h3>
              </div>
              <Flag value={failed ? 'failed' : finished ? 'passed' : 'neutral'}>{phase(p)}</Flag>
            </div>
            <div className="line">
              {s && p.approved && (
                <small>
                  {s.id} · {s.title}
                </small>
              )}
              <h2>{highlight}</h2>
              <p>
                {csv
                  ? 'Выгружены все отфильтрованные строки. По решению R3 нужны только строки текущей страницы.'
                  : failed
                    ? failed.name
                    : p.delivered ||
                      p.releaseNote ||
                      (!p.reqOK
                        ? 'Выберите файлы для агента и подготовьте проверяемые критерии.'
                        : !p.approved
                          ? 'Свяжите шаги, допустимые файлы и условия выпуска.'
                          : s?.after)}
              </p>
            </div>
            {csv ? (
              <div className="samples">
                {(
                  [
                    ['Ожидается', 20, '#4e55d9'],
                    ['В файле', 125, '#e37645'],
                  ] as const
                ).map(([label, value, color]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <div className="bar">
                      <i style={{ width: (value / 125) * 100 + '%', background: color }} />
                    </div>
                    <strong>{value}</strong>
                  </div>
                ))}
                <div className="axis">
                  <span></span>
                  <div>
                    <span>0</span>
                    <span>25</span>
                    <span>50</span>
                    <span>75</span>
                    <span>100</span>
                    <span>125</span>
                  </div>
                  <span>строк</span>
                </div>
              </div>
            ) : (
              p.checks.length > 0 && (
                <div>
                  {p.checks.map((c) => (
                    <div className="row spread line" key={c.name}>
                      <span>{short(c.name, 60)}</span>
                      <Flag value={c.status} />
                    </div>
                  ))}
                </div>
              )
            )}
            <div className="row">
              <button className="primary" onClick={() => go(dest)}>
                {finished ? 'Открыть результат' : failed ? 'Разобрать расхождение' : 'Открыть этап'}
                <ArrowRight />
              </button>
              <button onClick={() => go('architecture')}>
                <Boxes />
                На диаграмме
              </button>
            </div>
          </div>
          <div className="panel stack">
            <div className="row spread">
              <h3>Изменения кода</h3>
              <button className="link" onClick={() => go('lattice')}>
                Открыть решётки
                <ChevronRight />
              </button>
            </div>
            {!p.changes.length && <p>Код снимка пока не изменён.</p>}
            {p.changes.map((c) => (
              <button className="change" key={c.path} onClick={() => go('lattice', c.path)}>
                <CodeXml />
                {c.path}
                <span className="counts">
                  +{c.diff.split('\n').filter((l) => /^\+[^+]/.test(l)).length}
                  <em>−{c.diff.split('\n').filter((l) => /^-[^-]/.test(l)).length}</em>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </div>
        <div className="panel stack timeline">
          <div className="row spread">
            <h3>Последние события</h3>
            <Clock3 size={17} />
          </div>
          <div>
            {p.history.slice(0, 5).map((h, i) => (
              <div key={i} className={'event ' + (!i && failed ? 'alert' : '')}>
                <span className="dot">{!i && failed ? <CircleAlert /> : <CircleCheck />}</span>
                <div>
                  <b>{h.title}</b>
                  <p>{short(h.detail, 78)}</p>
                  <small>{stamp(h.at)}</small>
                </div>
              </div>
            ))}
          </div>
          <button className="link" onClick={() => go('history')}>
            Вся история
            <ArrowRight />
          </button>
        </div>
      </div>
    </>
  )
}

const api = window.prm
function App() {
  const [p, set] = useState<Project>(),
    [projects, list] = useState<Summary[]>([]),
    [page, show] = useState<Route>('home')
  const [filename, file] = useState<string>(),
    [switcher, toggle] = useState(false),
    [create, creating] = useState(false)
  const [busy, wait] = useState(''),
    [events, log] = useState<string[]>([]),
    [toast, notice] = useState('')
  const [mini, fold] = useState(false),
    [pending, stage] = useState<{ path: string; code: string; original: string }>()
  const [ready, agree] = useState(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve()),
    timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const active = useRef('')
  function notify(s: string) {
    notice(s)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => notice(''), 8400)
  }
  function go(r: string, f?: string) {
    if (Object.hasOwn(routes, r)) {
      show(r as Route)
      file(f)
      toggle(false)
    }
  }
  const sample = useMemo(() => ({ diagram: createDemoDiagram(demoFiles), lattice: createDemoLattice() }), [])
  function open(x: Project) {
    active.current = x.id
    localStorage.setItem('project', x.id)
    set(x)
    go('home')
    void api.list().then(list)
  }
  useEffect(() => {
    api
      .list()
      .then((xs) => api.open(xs.find((x) => x.id === localStorage.getItem('project'))?.id || 'demo'))
      .then(open)
      .catch((e) => notice(errorText(e)))
    return api.subscribe((e) => log((xs) => [...xs.slice(-16), e.message]))
  }, [])
  if (!p)
    return (
      <div className="loading">
        <Logo />
        {toast || 'Открываем проекты…'}
      </div>
    )
  const id = p.id
  function saveDraft(kind: 'diagram' | 'lattice', value: unknown) {
    set((old) => (old?.id === id ? { ...old, [kind]: value } : old))
    queue.current = queue.current
      .then(async () => {
        const saved = await api.act(id, kind, value)
        if (kind === 'lattice')
          set((old) =>
            old?.id === id
              ? {
                  ...old,
                  checks: saved.checks,
                  history: saved.history,
                  issues: saved.issues,
                  risks: saved.risks,
                  decisions: saved.decisions,
                }
              : old,
          )
      })
      .catch((e) => notify('Ошибка сохранения. ' + errorText(e)))
  }
  async function act(action: string, data: unknown = {}, target?: Route) {
    wait(action)
    log([])
    try {
      await queue.current
      const x = await api.act(id, action, data)
      if (active.current === id) {
        set(x)
        if (target) go(target)
      }
      return true
    } catch (e) {
      notify(errorText(e))
      if (active.current === id) set(await api.open(id))
      return false
    } finally {
      wait('')
    }
  }
  const props: Screen = { p, act, go, notify }
  const s = stepOf(p),
    failed = p.checks.find((c) => c.status === 'failed')
  const a = agentOf(p)
  const files = [
    ...new Set([...p.files, ...p.steps.flatMap((t) => t.files), ...p.changes.map((c) => c.path)]),
  ]
  const readFile = (path: string) => api.read(id, path)
  const graph = page === 'architecture' || page === 'lattice'
  function nav(r: Route) {
    const [label, Icon] = routes[r]
    return (
      <button
        key={r}
        data-page={r}
        className={'nav ' + (r === page ? 'active' : '')}
        title={label}
        onClick={() => go(r)}
      >
        <Icon />
        <span>{label}</span>
        {r === 'review' && failed && <i />}
      </button>
    )
  }
  function body(): ReactNode {
    const k = p!.id + '-' + p!.revision + '-' + p!.version
    switch (page) {
      case 'home':
        return <Home {...props} />
      case 'requirements':
        return <Requirements key={k} {...props} />
      case 'plan':
        return <Planning key={k} {...props} />
      case 'settings':
        return <Config key={id} {...props} />
      case 'run':
        return <Run key={k + s?.id} {...props} />
      case 'review':
        return <Review key={k + s?.id + p!.checks[0]?.at} {...props} />
      case 'history':
        return <History {...props} />
    }
  }
  return (
    <div className={'app ' + (mini ? 'mini' : '')}>
      <aside className="side">
        <Logo />
        <button className="project" title="Выбрать проект" onClick={() => toggle(!switcher)}>
          <span className="cube">
            <FolderGit2 />
          </span>
          <span className="projectName">
            <b>{p.name}</b>
            <small>{p.ws ? 'Git · ' + p.branch : 'Учебный пример'}</small>
          </span>
          <ChevronsUpDown />
        </button>
        <button className="new" onClick={() => creating(true)} title="Новый проект">
          <Plus />
          <span>Новый проект</span>
        </button>
        <nav>
          {sidebar.map((r, i) => (
            <div key={r}>
              {[0, 2, 7].includes(i) && (
                <div className="group">{i === 0 ? 'Проект' : i === 2 ? 'Разработка' : 'Журнал'}</div>
              )}
              {nav(r)}
            </div>
          ))}
        </nav>
        <div className="sideBottom">
          {nav('settings')}
          <div className="row">
            <span>PRmission 0.1.0</span>
            <button
              className="icon"
              title={mini ? 'Развернуть панель' : 'Свернуть панель'}
              onClick={() => fold(!mini)}
            >
              {mini ? <PanelLeftOpen /> : <PanelLeftClose />}
            </button>
          </div>
        </div>
      </aside>
      <main>
        <header className="top">
          <div className="row">
            <FolderGit2 />
            <span>{short(p.name, 32)}</span>
            <ChevronRight />
            <b>{routes[page][0]}</b>
          </div>
          <div className="row">
            {p.ws && <span className="muted">Снимок · {p.files.length}</span>}
            <button className="soft" onClick={() => go('settings')}>
              <GitPullRequest />
              {p.ws ? a.name : 'Учебный режим'}
            </button>
            <button className="icon" title="История" onClick={() => go('history')}>
              <Clock />
            </button>
          </div>
        </header>
        {graph ? (
          <div className="canvas">
            {page === 'architecture' ? (
              <DiagramView
                key={id}
                files={files.filter((f) => !p.changes.some((c) => c.path === f && c.kind === 'deleted'))}
                readFile={readFile}
                value={p.diagram ?? (!p.ws ? sample.diagram : null)}
                onChange={(v) => saveDraft('diagram', v)}
                onApprove={(summary, trace) => void act('approveDiagram', { summary, trace })}
                onNavigate={go}
                notify={notify}
                status={{
                  task: p.task,
                  agent: a.name,
                  step: s ? s.id + ' · ' + s.title : '',
                  phase: phase(p),
                  issue: failed?.output || p.issues.find((x) => !p.decisions.includes(x)) || '',
                  files: s?.files || p.changes.map((c) => c.path),
                  requirements: p.reqs.map((r) => r.id + ' · ' + r.title),
                  checks: p.checks.map((c) => c.name + ' · ' + c.status),
                }}
              />
            ) : (
              <LatticeView
                key={id}
                initialFile={filename}
                files={files}
                readFile={readFile}
                value={p.lattice ?? (!p.ws ? sample.lattice : null)}
                onChange={(v) => saveDraft('lattice', v)}
                notify={notify}
                onReady={(path, code, original) => {
                  agree(false)
                  stage({ path, code, original })
                }}
              />
            )}
          </div>
        ) : (
          <div className="scroll" key={page + id}>
            <section className="content stack">{body()}</section>
          </div>
        )}
      </main>
      {switcher && (
        <Modal title="Проекты" close={() => toggle(false)}>
          {projects.map((x) => (
            <button
              key={x.id}
              className={'item ' + (x.id === id ? 'selected' : '')}
              onClick={async () => {
                await queue.current
                open(await api.open(x.id))
              }}
            >
              {x.name}
              <small>{x.repo || 'Учебный пример'}</small>
            </button>
          ))}
          <button
            className="primary"
            onClick={() => {
              toggle(false)
              creating(true)
            }}
          >
            <Plus />
            Новый проект
          </button>
        </Modal>
      )}
      {create && <Create close={() => creating(false)} open={open} notify={notify} />}
      {pending && (
        <Modal title="Перенести подстановку в копию" close={() => stage(undefined)}>
          <b>{pending.path}</b>
          <pre className="source">{pending.code}</pre>
          {p.approved && s && s.files.includes(pending.path) ? (
            <>
              <Toggle value={ready} on={agree} label={'Подтверждаю условие старта · ' + s.before} />
              <button
                className="primary"
                disabled={!ready}
                onClick={() =>
                  act('stage', { ...pending, ready }, 'review').then((ok) => {
                    if (ok) stage(undefined)
                  })
                }
              >
                Применить в копии
              </button>
            </>
          ) : (
            <>
              <p>Включите файл в согласованный шаг. Черновик сохранён в решётке.</p>
              <button
                onClick={() => {
                  stage(undefined)
                  go('plan')
                }}
              >
                К плану
              </button>
            </>
          )}
        </Modal>
      )}
      {busy && (
        <div className="shade progress">
          <section className="modal stack">
            <div className="row">
              <i className="spinner" />
              <h3>{titles[busy] || 'Сохранение'}</h3>
            </div>
            {!!events.length && <pre className="source">{events.slice(-7).join('\n')}</pre>}
            {['requirements', 'research', 'plan', 'implement', 'checks', 'deliver'].includes(busy) && (
              <button onClick={() => api.stop()}>
                <Square />
                Остановить
              </button>
            )}
          </section>
        </div>
      )}
      {toast && (
        <button className="toast" onClick={() => notice('')}>
          {toast}
          <X />
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
