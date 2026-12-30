import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowLeft,
  Boxes,
  CheckCheck,
  ChevronRight,
  CircleCheck,
  FolderOpen,
  GitBranch,
  Link2,
  PanelRight,
  Plus,
  Redo2,
  ScanSearch,
  Search,
  TriangleAlert,
  Undo2,
} from 'lucide-react'
import Canvas from './Canvas'
import { Dialog, Editor, Review, type EditorMode } from './Editor'
import { Inspector } from './Inspector'
import { initialize, inspect, mergeAnalysis } from './graphs'
import {
  ancestors,
  displayedGraph,
  editBoard,
  indexGraph,
  travel,
  validate,
  type Board,
  type DiagramState,
  type Graph,
  type Mode,
  type Place,
  type Trace,
} from './model'
import './diagram.css'
export { createDemoDiagram } from './graphs'

interface Props {
  value?: DiagramState | null
  onChange: (value: DiagramState) => void
  files: string[]
  readFile: (path: string) => Promise<string>
  onApprove: (changeSummary: string, trace: Trace) => void
  onNavigate: (page: string, file?: string) => void
  status: Trace
  notify: (msg: string) => void
}

const titles: Record<Mode, string> = { core: 'PRmission', project: 'Проект' }
function level(board: Board, parent: string, change?: Partial<Place>): Board {
  return {
    ...board,
    parent,
    places: change ? { ...board.places, [parent]: { ...board.places[parent], ...change } } : board.places,
  }
}

export default function DiagramView({
  value,
  onChange,
  files,
  readFile,
  onApprove,
  onNavigate,
  status,
  notify,
}: Props) {
  const state = useMemo(() => (value?.format === 'components-1' ? value : initialize(files)), [value, files])
  const { mode } = state
  const board = state[mode]
  const graph = displayedGraph(board)
  const ix = useMemo(() => indexGraph(graph), [graph])
  const issues = useMemo(() => validate(graph, ix), [graph, ix])
  const problemIds = useMemo(() => new Set(issues.map((i) => i.object)), [issues])
  const readonly = board.viewing != null
  const trace = readonly ? board.versions[board.viewing!].trace : status
  const parent = ix.units.has(board.parent) ? board.parent : ''
  const trail = ancestors(ix, parent)
  const current = board.places[parent] || {}
  const nodes = ix.children.get(parent) || []
  const links = useMemo(() => graph.links.filter((w) => w.parent === parent), [graph, parent])
  const picked =
    current.picked &&
    (ix.units.get(current.picked)?.parent === parent || ix.wires.get(current.picked)?.parent === parent)
      ? current.picked
      : undefined
  const [show, setShow] = useState(true)
  const [editor, setEditor] = useState<EditorMode>()
  const [review, setReview] = useState(false)
  const [pending, setPending] = useState(false)
  const [report, setReport] = useState(false)
  const [source, setSource] = useState<{ path: string; line?: number }>()
  const active = useRef(true)
  const recent = useRef(state)
  recent.current = state
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  function save(next: DiagramState) {
    recent.current = next
    onChange(next)
  }
  function update(b: Board) {
    save({ ...recent.current, [mode]: b })
  }
  function place(p: Partial<Place>) {
    update(level(recent.current[mode], parent, p))
  }
  function pick(id?: string) {
    place({ picked: id })
    if (id) setShow(true)
  }
  function open(id: string) {
    const base = recent.current[mode]
    const next = id && ix.units.get(id)?.parent === parent ? level(base, parent, { picked: id }) : base
    update(level(next, id))
  }
  function jump(id: string) {
    const target = ix.units.get(id) || ix.wires.get(id)
    if (!target) return
    setReview(false)
    setShow(true)
    update(level(board, target.parent, { picked: id, camera: undefined }))
  }
  function goFile(path: string) {
    const b = { ...state.project, viewing: undefined }
    const file = displayedGraph(b).nodes.find((n) => n.kind === 'file' && n.path === path)
    if (!file) {
      notify('Путь отсутствует в модели. Обновите анализ проекта.')
      return
    }
    setShow(true)
    save({
      ...state,
      mode: 'project',
      project: level(b, file.parent, { picked: file.id, camera: undefined }),
    })
  }
  function submit(mutate: (g: Graph) => void, select?: string, enter?: string) {
    try {
      const next = editBoard(board, mutate)
      const added = select && !ix.units.has(select) && !ix.wires.has(select)
      if (enter != null && select) {
        next.positions = { ...next.positions }
        delete next.positions[select]
      }
      update(
        level(next, enter ?? parent, {
          picked: select,
          camera: enter != null || added ? undefined : current.camera,
        }),
      )
      setEditor(undefined)
      setShow(true)
    } catch (err) {
      notify((err as Error).message)
    }
  }
  function approval(reason: string) {
    const summary = titles[mode] + ' · v' + (board.versions.length + 1) + ' · ' + reason
    onApprove(summary, status)
    setReview(false)
  }
  async function scan() {
    setPending(true)
    try {
      const found = await inspect(files, readFile)
      if (!active.current) return
      const previous = recent.current.project
      const next = editBoard(previous, (g) => mergeAnalysis(g, found))
      const delta = next !== previous && next.undo.at(-1)
      // Running discovery alone does not change a plan when the model stays identical.
      const changed = delta && (delta.nodes.length || delta.links.length)
      save({ ...recent.current, project: { ...(changed ? next : previous), lastReport: found.analysis } })
      setReport(true)
    } catch (err) {
      if (active.current) notify((err as Error).message)
    } finally {
      if (active.current) setPending(false)
    }
  }
  function shortcut(e: KeyboardEvent) {
    if (editor || review || source || report || (e.target as HTMLElement).closest('input,textarea,select'))
      return
    if (!readonly && (e.ctrlKey || e.metaKey) && (e.code === 'KeyZ' || e.code === 'KeyY')) {
      e.preventDefault()
      update(travel(board, e.code === 'KeyZ' && !e.shiftKey))
    } else if (e.key === 'Escape' && parent) open(trail.at(-1)?.parent || '')
    else if (e.key === 'Delete' && picked && !readonly) {
      const item = ix.units.get(picked) || ix.wires.get(picked)
      if (item) setEditor({ type: 'remove', item })
    }
  }
  const stats = readonly ? graph.analysis : (board.lastReport ?? graph.analysis)
  const add = () => setEditor({ type: 'unit' })
  return (
    <div className="prmd" onKeyDown={shortcut} tabIndex={-1}>
      <div className="dm-toolbar">
        <div className="dm-switch">
          {(['core', 'project'] as const).map((m) => (
            <button
              key={m}
              aria-pressed={mode === m}
              disabled={pending}
              onClick={() => save({ ...state, mode: m })}
            >
              {m === 'core' ? <Boxes size={16} /> : <FolderOpen size={16} />}
              {titles[m]}
              {state[m].draft && <span className="dm-dot" />}
            </button>
          ))}
        </div>
        {mode === 'project' && (
          <button disabled={readonly || pending} onClick={scan} title="Обновить файлы, объявления и импорты">
            <ScanSearch size={16} />
            {pending ? 'Анализ…' : 'Анализ'}
          </button>
        )}
        <span className="dm-grow" />
        <button
          title="Отменить правку (Ctrl+Z)"
          disabled={readonly || !board.undo.length}
          onClick={() => update(travel(board, true))}
        >
          <Undo2 size={16} />
        </button>
        <button
          title="Повторить правку (Ctrl+Y)"
          disabled={readonly || !board.redo.length}
          onClick={() => update(travel(board, false))}
        >
          <Redo2 size={16} />
        </button>
        <div className="dm-divider" />
        <button disabled={readonly} onClick={add} title="Добавить компонент">
          <Plus size={16} />
          Компонент
        </button>
        <button
          disabled={readonly || nodes.length < 2}
          title="Создать связь"
          onClick={() => setEditor({ type: 'wire' })}
        >
          <Link2 size={16} />
          Связь
        </button>
        <button
          className={board.draft && !readonly ? 'dm-main' : 'dm-bordered'}
          onClick={() => setReview(true)}
          disabled={pending}
        >
          {issues.length ? <TriangleAlert size={15} /> : <CheckCheck size={16} />}
          {readonly ? 'Сравнить' : board.draft ? 'Согласовать' : 'Проверить'}
          {issues.length ? ' · ' + issues.length : ''}
        </button>
      </div>
      <div className="dm-crumbs">
        <button title="На уровень выше" disabled={!parent} onClick={() => open(trail.at(-1)?.parent || '')}>
          <ArrowLeft size={16} />
        </button>
        <div className="dm-path">
          <button onClick={() => open('')}>{titles[mode]}</button>
          {trail.map((n) => (
            <span key={n.id}>
              <ChevronRight size={13} />
              <button onClick={() => open(n.id)} title={n.name}>
                {n.name}
              </button>
            </span>
          ))}
        </div>
        <button
          title="Поиск по всем уровням"
          onClick={() => {
            pick()
            setShow(true)
          }}
        >
          <Search size={16} />
        </button>
        <select
          aria-label="Версия архитектуры"
          value={board.viewing ?? 'current'}
          disabled={pending}
          onChange={(ev) =>
            update({ ...board, viewing: ev.target.value === 'current' ? undefined : Number(ev.target.value) })
          }
        >
          <option value="current">
            {board.draft ? 'Черновик' : 'Актуальная'} · v{board.versions.length}
          </option>
          {board.versions
            .map((v, i) => (
              <option key={i} value={i}>
                v{i + 1} · {new Date(v.at).toLocaleDateString('ru')}
              </option>
            ))
            .reverse()}
        </select>
        <button aria-pressed={show} title="Свойства компонента" onClick={() => setShow(!show)}>
          <PanelRight size={16} />
        </button>
      </div>
      <div className="dm-work">
        <div className="dm-board">
          <Canvas
            key={mode + '|' + parent}
            nodes={nodes}
            links={links}
            ix={ix}
            trace={trace}
            issues={problemIds}
            picked={picked}
            positions={board.positions}
            camera={current.camera}
            readonly={readonly}
            pick={pick}
            open={open}
            pan={(camera) => place({ camera })}
            add={add}
            move={(id, p, camera) =>
              update({
                ...level(board, parent, { camera, picked: id }),
                positions: { ...board.positions, [id]: p },
              })
            }
          />
          <div className="dm-bar">
            <GitBranch size={14} />
            {nodes.length} комп. · {links.length} связ.
            <span className="dm-grow" />
            {readonly ? (
              <span>Архив · только чтение</span>
            ) : mode === 'project' ? (
              <button onClick={() => (stats ? setReport(true) : scan())} disabled={pending}>
                {stats ? 'Изучено ' + stats.read + ' из ' + stats.total : 'Анализ не выполнен'}
              </button>
            ) : (
              trace?.phase && <span className="dm-ellipsis">{trace.phase}</span>
            )}
            <button title="Проверить модель" onClick={() => setReview(true)}>
              {issues.length ? (
                <>
                  <TriangleAlert size={14} color="var(--dm-problem)" />
                  {issues.length}
                </>
              ) : (
                <CircleCheck size={14} color="#31876b" />
              )}
            </button>
          </div>
        </div>
        {show && (
          <Inspector
            key={mode + '|' + parent + '|' + picked}
            graph={graph}
            ix={ix}
            picked={picked}
            parent={parent}
            issues={issues}
            trace={trace}
            mode={mode}
            readonly={readonly}
            edit={setEditor}
            jump={jump}
            open={open}
            navigate={onNavigate}
            goFile={goFile}
            code={(path, line) => setSource({ path, line })}
          />
        )}
      </div>
      {editor && (
        <Editor
          editor={editor}
          parent={parent}
          graph={graph}
          ix={ix}
          picked={picked}
          files={files}
          trace={status}
          submit={submit}
          close={() => setEditor(undefined)}
        />
      )}
      {review && (
        <Review
          board={board}
          issues={issues}
          trace={status}
          graph={graph}
          jump={jump}
          close={() => setReview(false)}
          approve={approval}
          restore={() => {
            update(
              editBoard({ ...board, viewing: undefined }, (g) =>
                Object.assign(g, structuredClone(graph), { analysis: graph.analysis }),
              ),
            )
            setReview(false)
          }}
          discard={() => {
            update({ ...board, draft: undefined, undo: [], redo: [] })
            setReview(false)
          }}
        />
      )}
      {report && stats && (
        <Dialog title="Анализ проекта" close={() => setReport(false)}>
          <div className="dm-form-body">
            <p>
              Прочитано файлов — {stats.read} из {stats.total}. Объявления и импорты найдены по тексту.
              Полнота зависимостей неизвестна.
            </p>
            <p>Импортов без локальной цели — {stats.unresolved}.</p>
            {!!stats.skipped.length && (
              <details>
                <summary>Не изучено · {stats.skipped.length}</summary>
                <p>
                  Формат не поддержан, файл недоступен или превышен лимит в 200 файлов по 200 тысяч символов.
                </p>
                <div className="dm-scroll">
                  {stats.skipped.map((path) => (
                    <p key={path}>{path}</p>
                  ))}
                </div>
              </details>
            )}
            <p>
              {board.draft
                ? 'Результат в черновике. Проверьте его перед одобрением.'
                : 'Новых изменений нет.'}
            </p>
          </div>
          <footer>
            <button onClick={() => setReport(false)}>К диаграмме</button>
          </footer>
        </Dialog>
      )}
      {source && <CodePreview {...source} readFile={readFile} close={() => setSource(undefined)} />}
    </div>
  )
}

function CodePreview({
  path,
  line,
  readFile,
  close,
}: {
  path: string
  line?: number
  readFile: Props['readFile']
  close: () => void
}) {
  const [text, setText] = useState('Чтение…')
  useEffect(() => {
    let live = true
    readFile(path)
      .then((code) => {
        if (!live) return
        const start = Math.max(0, (line || 1) - 4)
        const preview = code
          .split('\n')
          .slice(start, start + 80)
          .map(
            (s, i) =>
              (start + i + 1 === line ? '› ' : '  ') +
              String(start + i + 1).padStart(4) +
              '  ' +
              s.slice(0, 1000),
          )
          .join('\n')
        setText(preview || 'Нет строк для показа')
      })
      .catch((err) => {
        if (live) setText(String(err))
      })
    return () => {
      live = false
    }
  }, [path, line, readFile])
  return (
    <Dialog title={'Текущий код · ' + path} close={close}>
      <pre>{text}</pre>
    </Dialog>
  )
}
