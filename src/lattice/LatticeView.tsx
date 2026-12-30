import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronRight,
  Code2,
  FileCode2,
  Files,
  GitBranch,
  GitCompare,
  History,
  Layers3,
  Network,
  Plus,
  RotateCcw,
  Scan,
  SquareDashed,
  X,
} from 'lucide-react'
import { Analysis } from './Analysis'
import { CodeGraph, sketchEdges, sketchNodes } from './Graph'
import { completedSource, escapeSource, holes } from './engine'
import {
  activeNode,
  combineDraft,
  createDraft,
  emptyState,
  fill,
  latestEvent,
  openPlaces,
  readySource,
  revise,
  sourceOf,
  type Draft,
  type Editor,
  type LatticeState,
} from './workspace'
import './lattice.css'

export { createDemoLattice } from './workspace'
export interface LatticeViewProps {
  value: LatticeState | null
  onChange: (value: LatticeState) => void
  files: string[]
  readFile: (path: string) => Promise<string>
  onReady: (path: string, code: string, original: string) => void
  initialFile?: string
  notify: (msg: string) => void
}

type Mode = 'code' | 'fca'
type Panel = 'edit' | 'compare' | 'history'
const blank = (): Editor => ({ title: '', template: '', path: '', original: '' })
const toLF = (t: string) => t.replace(/\r\n?/g, '\n')
const useNewlines = (t: string, base: string) =>
  base.includes('\r\n') ? toLF(t).replaceAll('\n', '\r\n') : t
const formatNode = (i: number) => '#' + (i + 1)
function shortName(name: string) {
  return name.split('/').at(-1) ?? name
}

function SourcePreview({
  code,
  focus,
  onSelect,
}: {
  code: string
  focus?: number
  onSelect?: (index: number) => void
}) {
  const spots = holes(code)
  const chunks = spots.map((hole, i) => {
    const prefix = code.slice(i === 0 ? 0 : spots[i - 1].end, hole.start).replaceAll('□□', '□')
    return (
      <span key={hole.start}>
        {prefix}
        <button type="button" aria-pressed={focus === i} onClick={() => onSelect?.(i)}>
          {code.slice(hole.start, hole.end)}
        </button>
      </span>
    )
  })
  return (
    <pre className="lv-preview">
      {chunks}
      {code.slice(spots.at(-1)?.end ?? 0).replaceAll('□□', '□')}
    </pre>
  )
}

function DraftForm({
  editor,
  files,
  initialFile,
  readFile,
  save,
  commit,
  cancel,
  notify,
}: {
  editor: Editor
  files: string[]
  initialFile?: string
  save: (e: Editor) => void
  commit: (d: Draft) => void
  cancel?: () => void
  readFile: LatticeViewProps['readFile']
  notify: LatticeViewProps['notify']
}) {
  const area = useRef<HTMLTextAreaElement>(null)
  const [chosen, setChosen] = useState(editor.path || initialFile || files[0] || '')
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const matches = files.filter((f) => f.toLowerCase().includes(query.trim().toLowerCase()))
  const file = matches.includes(chosen) ? chosen : matches[0]
  const count = holes(editor.template).length
  async function load(bindOnly: boolean) {
    if (!file) return
    setLoading(true)
    try {
      const original = await readFile(file)
      save({
        title: bindOnly && editor.title ? editor.title : shortName(file),
        path: file,
        original,
        template: bindOnly ? useNewlines(editor.template, original) : escapeSource(original),
      })
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }
  function addSlot() {
    const el = area.current
    if (!el) return
    const start = el.selectionStart,
      end = el.selectionEnd
    const text = el.value,
      label = '□{место' + (count + 1) + '}'
    let next = text.slice(0, start) + label + text.slice(end)
    next = useNewlines(next, editor.original)
    save({ ...editor, template: next })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + 2, start + label.length - 1)
    })
  }
  return (
    <div className="lv-panel lv-col lv-draftform">
      <div className="lv-heading">
        <span>
          <FileCode2 size={16} /> Новый черновик
        </span>
        {cancel && (
          <button className="lv-link" disabled={loading} onClick={cancel}>
            <X size={15} /> Отмена
          </button>
        )}
      </div>
      <div className="lv-grid-edit">
        <div className="lv-col lv-pad lv-scroll">
          <label>
            Название
            <input
              value={editor.title}
              placeholder="Например, выбор строк"
              onChange={(e) => save({ ...editor, title: e.target.value })}
            />
          </label>
          <div className="lv-note">
            <b>
              <Files size={15} /> {editor.path || 'Без файла'}
            </b>
            <p>
              {editor.path
                ? 'Привязка сохранена. Перед проверкой PRmission сверит версию файла.'
                : 'Пишите код прямо в редакторе или загрузите файл. Исходники останутся без изменений.'}
            </p>
          </div>
          {!!files.length && (
            <>
              <label>
                Файл проекта
                {files.length > 8 && (
                  <input
                    type="search"
                    placeholder="Фильтр по пути"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                )}
                <select title={file} value={file ?? ''} onChange={(e) => setChosen(e.target.value)}>
                  {matches.length ? (
                    matches.map((f) => <option key={f}>{f}</option>)
                  ) : (
                    <option value="">Нет совпадений</option>
                  )}
                </select>
              </label>
              <button disabled={loading || !file} onClick={() => void load(false)}>
                <FileCode2 size={15} /> {editor.template ? 'Заменить текст файлом' : 'Загрузить код'}
              </button>
              {editor.template && (
                <button
                  title="Использовать текст редактора как новую версию файла"
                  onClick={() => void load(true)}
                  disabled={!file || loading}
                >
                  Привязать без замены текста
                </button>
              )}
            </>
          )}
          {editor.path && (
            <button className="lv-link" onClick={() => save({ ...editor, path: '', original: '' })}>
              Отвязать от файла
            </button>
          )}
        </div>
        <div className="lv-pad lv-col">
          <div className="lv-row">
            <h3>Исходный шаблон</h3>
            <span className="lv-gap" />
            <button onClick={addSlot} disabled={loading}>
              <SquareDashed size={15} /> Вставить место
            </button>
          </div>
          <textarea
            ref={area}
            aria-label="Шаблон кода"
            className="lv-area"
            spellCheck={false}
            value={editor.template}
            disabled={loading}
            placeholder={'writeCsv(□строки, □столбцы)'}
            onChange={(e) => save({ ...editor, template: useNewlines(e.target.value, editor.original) })}
          />
          <small>
            Выделите фрагмент и замените его на □имя. Для буквального квадрата введите □□. Выбор двух
            одинаковых имён допускает независимые подстановки.
          </small>
          <div className="lv-row">
            <small>Открыто мест: {count}</small>
            <span className="lv-gap" />
            <button
              className="lv-primary"
              disabled={loading || !editor.template}
              onClick={() =>
                commit(
                  createDraft({
                    ...editor,
                    title: editor.title.trim() || shortName(editor.path) || 'Фрагмент кода',
                  }),
                )
              }
            >
              <Check size={15} /> Создать черновик
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Trace({ draft, navigate }: { draft: Draft; navigate: (i: number) => void }) {
  const seen = new Set<number>()
  const queue = [draft.active]
  while (queue.length) {
    const i = queue.pop()!
    if (seen.has(i)) continue
    seen.add(i)
    queue.push(...draft.events[i].parents)
  }
  return (
    <>
      <small>Подсвечены события выбранного пути. У одного узла может быть несколько историй.</small>
      <div className="lv-trace">
        {draft.events
          .map((e, i) => (
            <button
              key={i}
              className={(seen.has(i) ? 'is-path ' : '') + (i === draft.active ? 'is-active' : '')}
              onClick={() => navigate(i)}
            >
              <div>
                <b>
                  {formatNode(e.node)} · {e.note}
                </b>
                <small>№{i + 1}</small>
              </div>
              <small>
                {e.parents.length ? 'Из ' + e.parents.map((k) => '№' + (k + 1)).join(', ') + ' · ' : ''}
                {new Date(e.at).toLocaleString('ru-RU')}
              </small>
              {e.fragment !== undefined && <code>{e.fragment || '∅'}</code>}
            </button>
          ))
          .reverse()}
      </div>
    </>
  )
}

function Comparison({ draft, apply }: { draft: Draft; apply: (next: Draft) => void }) {
  const node = activeNode(draft)
  const [alt, setAlt] = useState<number>()
  const other = alt !== undefined && alt !== node ? alt : draft.nodes.findIndex((_, i) => i !== node)
  if (other < 0)
    return <small>Подставьте фрагмент в открытое место, чтобы появились варианты для сравнения.</small>
  const second = sourceOf(draft, other)
  const target = latestEvent(draft, other)
  const joined = combineDraft(draft, target, 'join'),
    common = combineDraft(draft, target, 'meet')
  const details = joined.events.at(-1)?.conflicts ?? []
  return (
    <>
      <label>
        Второй узел
        <select value={other} onChange={(e) => setAlt(Number(e.target.value))}>
          {draft.nodes.map(
            (n, i) =>
              i !== node && (
                <option value={i} key={i}>
                  {formatNode(i)} · {n.fields?.join(' · ').slice(0, 80) ?? 'Конфликт'}
                </option>
              ),
          )}
        </select>
      </label>
      <pre>{second ?? '⊤ Конфликт'}</pre>
      <div className={'lv-note ' + (details.length ? 'lv-warning' : '')}>
        <b>
          {formatNode(node)} ⊔ {formatNode(other)} · Объединение
        </b>
        {details.length ? (
          details.map((c, i) => (
            <div key={i}>
              <small>
                Место {c.slot + 1} · смещения {c.offset} и {c.otherOffset}
              </small>
              <pre>
                {c.left || '∅'} ≠ {c.right || '∅'}
              </pre>
            </div>
          ))
        ) : (
          <pre>{sourceOf(joined) ?? '⊤ Конфликт'}</pre>
        )}
        <button onClick={() => apply(joined)}>
          {details.length ? 'Сохранить конфликт' : 'Сохранить объединение'}
        </button>
      </div>
      <div className="lv-note">
        <b>
          {formatNode(node)} ⊓ {formatNode(other)} · Общее приближение
        </b>
        <pre>{sourceOf(common) ?? '⊤ Конфликт'}</pre>
        <button onClick={() => apply(common)}>Сохранить приближение</button>
      </div>
    </>
  )
}

function DraftView({
  draft,
  update,
  open,
  readFile,
  onReady,
  notify,
  variant,
  consume,
}: {
  draft: Draft
  update: (d: Draft) => void
  open: (e: Editor) => void
  readFile: LatticeViewProps['readFile']
  onReady: LatticeViewProps['onReady']
  notify: LatticeViewProps['notify']
  variant?: string
  consume: () => void
}) {
  const [panel, setPanel] = useState<Panel>('edit')
  const [focus, setFocus] = useState(0)
  const [revising, setRevising] = useState(false)
  const [typed, setTyped] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState<string>()
  const active = activeNode(draft)
  const fields = draft.nodes[active].fields
  const code = sourceOf(draft)
  const spots = openPlaces(draft)
  const editSlot = revising || !spots.length
  const options = editSlot ? holes(draft.template) : spots
  const current = Math.min(focus, Math.max(0, options.length - 1))
  const fragment = typed ?? variant ?? (editSlot ? (fields?.[current] ?? '') : '')
  const nodes = useMemo(() => sketchNodes(draft), [draft.nodes, draft.events])
  const graph = useMemo(() => sketchEdges(draft), [draft.nodes])
  const result = draft.events[draft.active]
  const checked = code !== null && !spots.length ? completedSource(code) : null
  function select(i: number) {
    setFocus(i)
    setTyped(undefined)
    setRevising(false)
    setPanel('edit')
  }
  function navigate(event: number) {
    update({ ...draft, active: event })
    consume()
    setFocus(0)
    setTyped(undefined)
    setRevising(false)
  }
  function apply(next: Draft) {
    update(next)
    consume()
    select(0)
  }
  function submit() {
    const replacement = useNewlines(fragment, draft.original)
    if (editSlot) apply(revise(draft, current, replacement))
    else apply(fill(draft, spots[current].slot, spots[current].local, replacement))
  }
  async function stage() {
    setBusy(true)
    try {
      const base = await readFile(draft.path)
      if (draft.original !== base) setStale(base)
      else setStale(undefined)
      const prepared = readySource(draft, base)
      await onReady(draft.path, prepared, base)
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="lv-split">
      <section className="lv-panel lv-col">
        <CodeGraph
          nodes={nodes}
          edges={graph.edges}
          selected={active}
          label={(graph.history ? 'Связи истории' : 'Уточнения') + ' · ' + nodes.length}
          onSelect={(i) => {
            navigate(latestEvent(draft, i))
            setPanel('edit')
          }}
        />
        <div className="lv-foot lv-legend">
          <span>
            <i className="is-partial" /> Открытые места
          </span>
          <span>
            <i className="is-full" /> Заполнено
          </span>
          <span>
            <i className="is-top" /> Конфликт
          </span>
          <span className="lv-gap" />
          <span>
            <GitBranch size={13} /> {draft.events.length} событий
          </span>
        </div>
      </section>
      <section className="lv-panel lv-col">
        <div className="lv-tabs lv-subtabs">
          <button aria-pressed={panel === 'edit'} onClick={() => setPanel('edit')}>
            <Code2 size={15} /> Код
          </button>
          <button aria-pressed={panel === 'compare'} onClick={() => setPanel('compare')}>
            <GitCompare size={15} /> Сравнить
          </button>
          <button aria-pressed={panel === 'history'} onClick={() => setPanel('history')}>
            <History size={15} /> История
          </button>
        </div>
        <div className="lv-col lv-pad lv-scroll">
          <div className="lv-row">
            <h3>Узел {formatNode(active)}</h3>
            <small>{result.note}</small>
            <span className="lv-gap" />
            {draft.events[draft.active].parents.length > 0 && (
              <button
                className="lv-link"
                title="К предыдущему событию"
                onClick={() => navigate(result.parents[0])}
              >
                <RotateCcw size={14} /> Назад
              </button>
            )}
          </div>
          {panel === 'history' ? (
            <Trace draft={draft} navigate={navigate} />
          ) : (
            <>
              {code === null ? (
                <div className="lv-note lv-warning">
                  <b>
                    <AlertTriangle size={16} /> Конфликт подстановок
                  </b>
                  {result.conflicts?.map((d, i) => (
                    <pre key={i}>
                      {d.left || '∅'} ≠ {d.right || '∅'}
                    </pre>
                  ))}
                  {result.parents.map((k) => (
                    <button key={k} onClick={() => navigate(k)}>
                      К узлу {formatNode(draft.events[k].node)} <ChevronRight size={13} />
                    </button>
                  ))}
                </div>
              ) : (
                <SourcePreview code={code} focus={!editSlot ? focus : undefined} onSelect={select} />
              )}
              {panel === 'compare' ? (
                <Comparison draft={draft} apply={apply} />
              ) : (
                fields && (
                  <>
                    {checked !== null && (
                      <div className="lv-note lv-ready">
                        <b>
                          <Check size={16} /> Все места заполнены
                        </b>
                        <p>
                          {draft.path
                            ? checked === draft.original
                              ? 'Содержимое совпадает с исходным файлом.'
                              : 'Готово к проверке в изолированной копии.'
                            : 'Для проверки привяжите этот код к файлу в новом черновике.'}
                        </p>
                        {draft.path && checked !== draft.original && (
                          <button className="lv-primary" disabled={busy} onClick={() => void stage()}>
                            {busy ? 'Сверка файла…' : 'Передать на проверку'} <ArrowRight size={14} />
                          </button>
                        )}
                      </div>
                    )}
                    {stale !== undefined && (
                      <div className="lv-note lv-warning">
                        <b>Файл изменился. Перенос остановлен.</b>
                        <small>Исходная версия</small>
                        <pre>{draft.original}</pre>
                        <small>Текущий файл</small>
                        <pre>{stale}</pre>
                        <button
                          onClick={() =>
                            open({
                              path: draft.path,
                              original: stale,
                              template: escapeSource(stale),
                              title: draft.title + ' · новая основа',
                            })
                          }
                        >
                          Открыть новую основу
                        </button>
                      </div>
                    )}
                    <div className="lv-row">
                      <strong>{editSlot ? 'Пересмотр фрагмента' : 'Подстановка'}</strong>
                      <span className="lv-gap" />
                      {spots.length > 0 && (
                        <button
                          className="lv-link"
                          onClick={() => {
                            setRevising(!revising)
                            setTyped(undefined)
                            setFocus(0)
                            consume()
                          }}
                        >
                          {revising ? 'К подстановке' : 'Пересмотреть'}
                        </button>
                      )}
                    </div>
                    <select
                      aria-label="Место в программе"
                      value={current}
                      onChange={(e) => {
                        setFocus(Number(e.target.value))
                        setTyped(undefined)
                        consume()
                      }}
                    >
                      {options.map((s, i) => (
                        <option key={i} value={i}>
                          □{s.label || 'место'} · {i + 1} из {options.length}
                        </option>
                      ))}
                    </select>
                    <textarea
                      aria-label="Код подстановки"
                      value={fragment}
                      placeholder="Например, rows.filter(□условие)"
                      spellCheck={false}
                      rows={3}
                      onChange={(e) => setTyped(e.target.value)}
                    />
                    <small>
                      {editSlot
                        ? 'Сохранится отдельная версия. Согласованное поведение потребует повторной проверки.'
                        : 'Введите код. Внутри можно оставить новые места вида □имя.'}
                    </small>
                    <div className="lv-row lv-wrap">
                      <button
                        onClick={() =>
                          open({
                            template: code ?? '',
                            path: draft.path,
                            original: draft.original,
                            title: draft.title + ' · копия',
                          })
                        }
                      >
                        <Files size={14} /> {draft.path ? 'Новая основа' : 'Привязать файл'}
                      </button>
                      <span className="lv-gap" />
                      <button
                        className={editSlot ? '' : 'lv-primary'}
                        disabled={
                          (editSlot && fragment === fields[current]) || (!fragment && typed === undefined)
                        }
                        onClick={submit}
                      >
                        {editSlot
                          ? 'Сохранить версию'
                          : fragment
                            ? 'Подставить код'
                            : 'Вставить пустую строку'}
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </>
                )
              )}
            </>
          )}
        </div>
      </section>
    </div>
  )
}

export default function LatticeView({
  value,
  onChange,
  files,
  readFile,
  onReady,
  initialFile,
  notify,
}: LatticeViewProps) {
  const state = value ?? emptyState()
  const draft = state.drafts[state.current]
  const [tab, setTab] = useState<Mode>('code')
  const [variant, setVariant] = useState<string>()
  const [opening, setOpening] = useState(() =>
    Boolean(
      initialFile &&
      files.includes(initialFile) &&
      !state.editor?.template &&
      !state.drafts.some((d) => d.path === initialFile),
    ),
  )
  // A jump from a file diff should open the corresponding draft. An editor
  // being typed into takes priority and is never silently discarded.
  useEffect(() => {
    if (!initialFile || !files.includes(initialFile)) return
    if (state.editor?.template) {
      if (state.editor.path !== initialFile)
        notify('Открыт незавершённый черновик. Сохраните его перед загрузкой другого файла.')
      return
    }
    if (draft?.path === initialFile) {
      if (state.editor) onChange({ ...state, editor: undefined })
      return
    }
    const index = state.drafts.findLastIndex((d) => d.path === initialFile)
    if (index !== -1) {
      onChange({ ...state, current: index, editor: undefined })
      return
    }
    let relevant = true
    setOpening(true)
    readFile(initialFile)
      .then((original) => {
        if (relevant)
          onChange({
            ...state,
            editor: {
              title: shortName(initialFile),
              path: initialFile,
              original,
              template: escapeSource(original),
            },
          })
      })
      .catch((err) => {
        if (relevant) notify(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (relevant) setOpening(false)
      })
    return () => {
      relevant = false
    }
  }, [initialFile])
  function update(next: Draft) {
    const drafts = state.drafts.slice()
    drafts[state.current] = next
    onChange({ ...state, drafts })
  }
  const setEditor = (editor?: Editor) => onChange({ ...state, editor })
  const source = draft ? sourceOf(draft) : null
  const origin = draft ? (draft.path || draft.title) + ' · ' + formatNode(activeNode(draft)) : ''
  if (opening)
    return (
      <div className="lv">
        <div className="lv-empty">Загрузка файла…</div>
      </div>
    )
  return (
    <div className="lv">
      <div className="lv-tabs">
        <button aria-pressed={tab === 'code'} onClick={() => setTab('code')}>
          <Layers3 size={16} /> Код и подстановки
        </button>
        <button aria-pressed={tab === 'fca'} onClick={() => setTab('fca')}>
          <Network size={16} /> Формальные понятия <small>FCA</small>
        </button>
      </div>
      {tab === 'fca' ? (
        <Analysis
          context={state.context}
          update={(context) => onChange({ ...state, context })}
          source={
            source === null
              ? null
              : { title: draft.title + ' · ' + formatNode(activeNode(draft)), origin, code: source }
          }
          send={(code) => {
            if (state.editor) {
              const e = state.editor
              setEditor({
                ...e,
                template: e.template + useNewlines((e.template ? '\n' : '') + code, e.original),
              })
            } else if (!draft || source === null)
              setEditor({ ...blank(), title: 'Из анализа', template: code })
            else setVariant(code)
            setTab('code')
          }}
        />
      ) : state.editor || !draft ? (
        <DraftForm
          editor={state.editor ?? blank()}
          files={files}
          save={setEditor}
          readFile={readFile}
          initialFile={initialFile}
          notify={notify}
          cancel={draft ? () => setEditor() : undefined}
          commit={(d) => {
            setVariant(undefined)
            onChange({
              ...state,
              current: state.drafts.length,
              drafts: [...state.drafts, d],
              editor: undefined,
            })
          }}
        />
      ) : (
        <>
          <div className="lv-row lv-actions">
            <select
              aria-label="Черновик"
              value={state.current}
              onChange={(e) => {
                setVariant(undefined)
                onChange({ ...state, current: Number(e.target.value) })
              }}
            >
              {state.drafts.map((d, i) => (
                <option key={i} value={i}>
                  {d.title}
                </option>
              ))}
            </select>
            <span className="lv-path" title={draft.path}>
              <Scan size={14} />
              {draft.path || 'Без файла'}
            </span>
            <span className="lv-gap" />
            <button onClick={() => setEditor(blank())}>
              <Plus size={15} /> Новый черновик
            </button>
          </div>
          <DraftView
            key={state.current}
            draft={draft}
            update={update}
            open={setEditor}
            onReady={onReady}
            readFile={readFile}
            notify={notify}
            variant={variant}
            consume={() => setVariant(undefined)}
          />
        </>
      )}
    </div>
  )
}
