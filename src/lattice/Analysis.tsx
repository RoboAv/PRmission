import { useMemo, useState } from 'react'
import {
  Check,
  CircleHelp,
  Code2,
  Copy,
  Filter,
  ListFilter,
  Network,
  Plus,
  Table2,
  Trash2,
  X,
} from 'lucide-react'
import {
  closure,
  completeContext,
  concepts,
  covers,
  evidence,
  evidenceLabels,
  type Context,
  type Evidence,
  type Sample,
} from './fca'
import { CodeGraph, type GraphicNode } from './Graph'

const signs: Record<Evidence, string> = { yes: '✓', no: '−', unknown: '?', na: '∅', conflict: '±' }
type Edit =
  | { kind: 'feature'; index: number; title: string; literal: string }
  | { kind: 'sample'; index: number; title: string; code: string; origin: string }

export function Analysis({
  context: ctx,
  update,
  source,
  send,
}: {
  context: Context
  update: (ctx: Context) => void
  source: { title: string; origin: string; code: string } | null
  send: (code: string) => void
}) {
  const [view, setView] = useState<'matrix' | 'map'>('matrix')
  const [filters, setFilters] = useState<number[]>([])
  const [edit, setEdit] = useState<Edit>()
  const binary = useMemo(() => completeContext(ctx), [ctx])
  const query = useMemo(() => closure(binary, filters), [binary, filters])
  const graph = useMemo(() => {
    const result = concepts(binary, 64)
    const nodes: GraphicNode[] = result.nodes.map((n) => ({
      label: 'Примеров: ' + n.extent.length,
      code: n.intent.map((i) => ctx.attributes[i].title).join(' · ') || 'Все объекты',
      hint: n.intent.map((i) => ctx.attributes[i].title).join(', ') || 'Нет общих признаков',
      tone: 'concept',
    }))
    return { ...result, vertices: nodes, edges: covers(result.nodes) }
  }, [binary, ctx.attributes])
  const selected = graph.nodes.findIndex((n) => n.intent.join(',') === query.intent.join(','))
  const canQuery = !!ctx.attributes.length && !!ctx.samples.length
  function mark(row: number, col: number, value: Evidence) {
    const samples = ctx.samples.map((s, i) => {
      if (i !== row) return s
      const values = ctx.attributes.map((_, j) => (j === col ? value : (s.values[j] ?? 'unknown')))
      return { ...s, values }
    })
    update({ ...ctx, samples })
  }
  function save() {
    if (!edit?.title.trim()) return
    if (edit.kind === 'feature') {
      const attributes = [...ctx.attributes]
      const old = attributes[edit.index]
      attributes[edit.index] = { title: edit.title.trim(), literal: edit.literal || undefined }
      const samples =
        old && old.literal !== attributes[edit.index].literal
          ? ctx.samples.map((s) => ({
              ...s,
              values: attributes.map((_, j) =>
                j === edit.index ? ('unknown' as const) : (s.values[j] ?? 'unknown'),
              ),
            }))
          : ctx.samples
      update({ attributes, samples })
    } else {
      if (!edit.code.trim()) return
      const samples = [...ctx.samples],
        old = samples[edit.index]
      const item: Sample = {
        title: edit.title.trim(),
        code: edit.code,
        origin: edit.origin,
        values: old && old.code === edit.code ? old.values : [],
      }
      samples[edit.index] = item
      update({ ...ctx, samples })
    }
    setEdit(undefined)
  }
  function remove() {
    if (!edit) return
    if (edit.kind === 'sample') {
      update({ ...ctx, samples: ctx.samples.filter((_, i) => i !== edit.index) })
    } else {
      setFilters(filters.filter((i) => i !== edit.index).map((i) => (i > edit.index ? i - 1 : i)))
      update({
        attributes: ctx.attributes.filter((_, i) => i !== edit.index),
        samples: ctx.samples.map((s) => ({ ...s, values: s.values.filter((_, i) => i !== edit.index) })),
      })
    }
    setEdit(undefined)
  }
  function appendSample(from?: typeof source) {
    setEdit({
      kind: 'sample',
      index: ctx.samples.length,
      title: from?.title ?? '',
      code: from?.code ?? '',
      origin: from?.origin ?? 'Введено вручную',
    })
  }
  const canDelete =
    edit && (edit.kind === 'sample' ? edit.index < ctx.samples.length : edit.index < ctx.attributes.length)
  return (
    <>
      <div className="lv-row lv-actions">
        <div className="lv-switch">
          <button aria-pressed={view === 'matrix'} onClick={() => setView('matrix')}>
            <Table2 size={15} /> Контекст
          </button>
          <button aria-pressed={view === 'map'} disabled={!canQuery} onClick={() => setView('map')}>
            <Network size={15} /> Понятия
          </button>
        </div>
        <span className="lv-gap" />
        <button
          onClick={() => setEdit({ kind: 'feature', index: ctx.attributes.length, title: '', literal: '' })}
        >
          <Plus size={15} /> Признак
        </button>
        <button onClick={() => appendSample()}>
          <Plus size={15} /> Пример
        </button>
        {source && (
          <button className="lv-primary" onClick={() => appendSample(source)}>
            <Code2 size={15} /> Из узла
          </button>
        )}
      </div>
      <div className="lv-split">
        <section className="lv-panel lv-col">
          {view === 'map' && canQuery ? (
            <>
              <CodeGraph
                nodes={graph.vertices}
                edges={graph.edges}
                selected={selected}
                label={'Понятий: ' + graph.nodes.length + (graph.truncated ? '+' : '')}
                onSelect={(n) => {
                  setFilters(graph.nodes[n].intent)
                  setEdit(undefined)
                }}
              />
              <div className="lv-foot">
                {graph.truncated
                  ? 'Показаны первые 64 понятия. Поиск охватывает все полные строки.'
                  : 'Сверху — более общие понятия. Выберите узел, чтобы увидеть примеры.'}
              </div>
            </>
          ) : (
            <>
              <div className="lv-heading">
                <span>Примеры и признаки</span>
                <small title="Для анализа используются полностью известные строки">
                  Охват {binary.included.length} из {ctx.samples.length}
                </small>
              </div>
              {canQuery ? (
                <div className="lv-scroll">
                  <table className="lv-table">
                    <thead>
                      <tr>
                        <th>Код</th>
                        {ctx.attributes.map((f, col) => (
                          <th key={col}>
                            <button
                              className="lv-link"
                              title={f.literal ? 'Встречается текст: ' + f.literal : 'Настроить признак'}
                              onClick={() =>
                                setEdit({
                                  kind: 'feature',
                                  index: col,
                                  title: f.title,
                                  literal: f.literal ?? '',
                                })
                              }
                            >
                              {f.title}
                              {f.literal && <Code2 size={12} />}
                            </button>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {ctx.samples.map((s, row) => (
                        <tr
                          key={row}
                          className={
                            binary.excluded.includes(row)
                              ? 'lv-excluded'
                              : query.extent.includes(row)
                                ? 'lv-hit'
                                : ''
                          }
                        >
                          <td>
                            <button
                              className="lv-link"
                              title={s.code}
                              onClick={() => setEdit({ kind: 'sample', index: row, ...s })}
                            >
                              {s.title}
                            </button>
                            <code>{s.code}</code>
                          </td>
                          {ctx.attributes.map((f, col) => {
                            const value = evidence(s, f, col)
                            return (
                              <td key={col}>
                                <label
                                  className={'lv-sign is-' + value}
                                  title={
                                    evidenceLabels[value] +
                                    (f.literal ? ' · Поиск текста «' + f.literal + '»' : '')
                                  }
                                >
                                  {signs[value]}
                                  {!f.literal && (
                                    <select
                                      aria-label={s.title + ', ' + f.title}
                                      value={value}
                                      onChange={(e) => mark(row, col, e.target.value as Evidence)}
                                    >
                                      {(Object.keys(evidenceLabels) as Evidence[]).map((v) => (
                                        <option key={v} value={v}>
                                          {signs[v]} {evidenceLabels[v]}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </label>
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="lv-empty">
                  <Table2 size={33} />
                  <strong>Составьте таблицу аналогов</strong>
                  <p>
                    Добавьте фрагменты кода и признаки. Для каждого признака можно указать точную строку
                    поиска или оценить примеры вручную.
                  </p>
                  <div className="lv-row">
                    <button onClick={() => appendSample(source)}>
                      <Plus size={14} /> {source ? 'Код выбранного узла' : 'Добавить код'}
                    </button>
                  </div>
                  {ctx.samples.map((s, i) => (
                    <button
                      className="lv-link"
                      key={i}
                      onClick={() => setEdit({ kind: 'sample', index: i, ...s })}
                    >
                      {s.title}
                    </button>
                  ))}
                  {ctx.attributes.map((f, i) => (
                    <button
                      className="lv-link"
                      key={i}
                      onClick={() =>
                        setEdit({ kind: 'feature', index: i, title: f.title, literal: f.literal ?? '' })
                      }
                    >
                      {f.title}
                    </button>
                  ))}
                </div>
              )}
              <div className="lv-foot lv-col">
                <div className="lv-legend">
                  {(Object.keys(signs) as Evidence[]).map((v) => (
                    <span key={v}>
                      <b className={'lv-sign is-' + v}>{signs[v]}</b>
                      {evidenceLabels[v]}
                    </span>
                  ))}
                </div>
                <span>Выберите ячейку для оценки. Признаки со значком &lt;/&gt; считаются по коду.</span>
                {!!binary.excluded.length && (
                  <span>
                    Пропущены неполные строки: {binary.excluded.map((i) => ctx.samples[i].title).join(', ')}
                  </span>
                )}
              </div>
            </>
          )}
        </section>
        {edit ? (
          <section className="lv-panel lv-pad lv-col lv-scroll">
            <div className="lv-row">
              <h3>{edit.kind === 'sample' ? 'Фрагмент кода' : 'Признак'}</h3>
              <span className="lv-gap" />
              <button aria-label="Закрыть" className="lv-link" onClick={() => setEdit(undefined)}>
                <X size={17} />
              </button>
            </div>
            <label>
              Название
              <input
                value={edit.title}
                placeholder={edit.kind === 'sample' ? 'Например, печать' : 'Например, видимые строки'}
                onChange={(e) => setEdit({ ...edit, title: e.target.value })}
              />
            </label>
            {edit.kind === 'sample' ? (
              <>
                <label>
                  Фрагмент
                  <textarea
                    rows={6}
                    value={edit.code}
                    onChange={(e) => setEdit({ ...edit, code: e.target.value })}
                    spellCheck={false}
                  />
                </label>
                <label>
                  Источник
                  <input value={edit.origin} onChange={(e) => setEdit({ ...edit, origin: e.target.value })} />
                </label>
                {canDelete && <small>При изменении кода ручные оценки сбрасываются.</small>}
              </>
            ) : (
              <>
                <label>
                  Точное вхождение в коде
                  <input
                    value={edit.literal}
                    placeholder=".visibleRows"
                    onChange={(e) => setEdit({ ...edit, literal: e.target.value })}
                  />
                </label>
                <small>
                  Оставьте поле пустым для ручной оценки. Поиск учитывает регистр и комментарии. Наличие
                  строки не доказывает поведение.
                </small>
              </>
            )}
            <div className="lv-row">
              {canDelete && (
                <button title="Удалить" onClick={remove}>
                  <Trash2 size={15} /> Удалить
                </button>
              )}
              <span className="lv-gap" />
              <button
                className="lv-primary"
                onClick={save}
                disabled={!edit.title.trim() || (edit.kind === 'sample' && !edit.code.trim())}
              >
                <Check size={15} /> Сохранить
              </button>
            </div>
          </section>
        ) : (
          <section className="lv-panel lv-col lv-pad lv-scroll">
            <div className="lv-row">
              <ListFilter size={17} />
              <h3>Поиск аналогов</h3>
              <span className="lv-gap" />
              {filters.length > 0 && (
                <button className="lv-link" onClick={() => setFilters([])}>
                  Сбросить
                </button>
              )}
            </div>
            <div className="lv-wrap">
              {ctx.attributes.map((f, i) => (
                <button
                  className="lv-chip"
                  key={i}
                  aria-pressed={filters.includes(i)}
                  onClick={() =>
                    setFilters(filters.includes(i) ? filters.filter((j) => j !== i) : [...filters, i])
                  }
                >
                  {filters.includes(i) ? <Check size={13} /> : <Plus size={13} />}
                  {f.title}
                </button>
              ))}
            </div>
            <div className="lv-note">
              <b>
                <Filter size={14} /> Общие признаки
              </b>
              {query.extent.length && ctx.attributes.length ? (
                <p>
                  {query.intent.map((i) => ctx.attributes[i].title).join(' · ') ||
                    'Совпадений по признакам нет.'}
                </p>
              ) : (
                <p>
                  Нет подходящих полных примеров. Снять часть фильтров или уточнить оценки можно в контексте.
                </p>
              )}
            </div>
            {canQuery && (
              <h3>
                Подходят {query.extent.length} из {binary.included.length}
              </h3>
            )}
            {query.extent.map((i) => {
              const s = ctx.samples[i]
              return (
                <div key={i} className="lv-sample">
                  <div className="lv-row">
                    <strong>{s.title}</strong>
                    <span className="lv-gap" />
                    <button className="lv-link" title="Использовать в черновике" onClick={() => send(s.code)}>
                      <Copy size={14} /> В код
                    </button>
                  </div>
                  <pre>{s.code}</pre>
                  <small>{s.origin}</small>
                </div>
              )
            })}
            <small>
              <CircleHelp size={13} /> Совпадение у аналогов — повод проверить решение с разработчиком.
            </small>
          </section>
        )}
      </div>
    </>
  )
}
