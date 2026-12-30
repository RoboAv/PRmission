import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, Check, X } from 'lucide-react'
import {
  addUnit,
  ancestors,
  collapseUnit,
  descendants,
  describe,
  details,
  diff,
  impact,
  latest,
  makePort,
  makeUnit,
  removeUnit,
  reparent,
  splitUnit,
  uid,
  type Board,
  type Direction,
  type Graph,
  type Index,
  type Issue,
  type Port,
  type Trace,
  type Unit,
  type Wire,
} from './model'

export type EditorMode =
  | { type: 'unit'; unit?: Unit }
  | { type: 'split'; unit: Unit }
  | { type: 'collapse'; unit: Unit }
  | { type: 'wire'; wire?: Wire }
  | { type: 'port'; owner: Unit; port?: Port }
  | { type: 'remove'; item: Wire | Unit | Port; owner?: Unit }

export function Dialog({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('input:not([type=checkbox]),textarea,select')?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog ref={ref} className="dm-dialog" aria-label={title} onCancel={close}>
      <header>
        <strong>{title}</strong>
        <button onClick={close} title="Закрыть">
          <X size={16} />
        </button>
      </header>
      {children}
    </dialog>
  )
}

interface Props {
  editor: EditorMode
  parent: string
  graph: Graph
  ix: Index
  picked?: string
  files: string[]
  trace: Trace
  submit: (mutate: (graph: Graph) => void, select?: string, enter?: string) => void
  close: () => void
}
function choices(items: string[], stored?: string) {
  return [...new Set([...(stored ? [stored] : []), ...items])].map((s) => (
    <option key={s} value={s}>
      {s}
    </option>
  ))
}

export function Editor({ editor: e, graph, parent, ix, picked, files, trace, submit, close }: Props) {
  const group = ix.children.get(parent) || []
  const wire = e.type === 'wire' ? e.wire : undefined
  const unit = e.type === 'unit' ? e.unit : undefined
  const port = e.type === 'port' ? e.port : undefined
  const [direction, setDirection] = useState<Direction>(port?.direction ?? 'in')
  const [from, setFrom] = useState(
    wire?.source ?? group.find((n) => n.id === picked)?.id ?? group[0]?.id ?? '',
  )
  const [to, setTo] = useState(wire?.target ?? group.find((n) => n.id !== from)?.id ?? '')
  const [error, setError] = useState('')
  const [destination, setDestination] = useState(parent)
  const excluded = unit ? descendants(ix, unit.id) : new Set<string>()
  const title = {
    unit: unit ? 'Свойства компонента' : 'Новый компонент',
    wire: wire ? 'Изменить связь' : 'Новая связь',
    split: 'Декомпозиция компонента',
    collapse: 'Свернуть структуру',
    port: port ? 'Изменить порт' : 'Новый порт',
    remove: 'Удаление из модели',
  }[e.type]
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const get = (name: string) => String(form.get(name) ?? '').trim()
    const name = get('name')
    if (!name && e.type !== 'remove' && e.type !== 'split' && e.type !== 'collapse')
      return setError('Заполните название.')
    if (e.type === 'unit') {
      const target: Unit = {
        ...(unit ?? makeUnit(name, parent)),
        name,
        description: get('description'),
        path: get('path') || undefined,
        origin: 'user',
        requirement: get('requirement') || undefined,
        step: get('step') || undefined,
        check: get('check') || undefined,
      }
      if (unit && target.path !== unit.path) target.line = undefined
      submit(
        (g) => {
          if (unit) {
            Object.assign(
              g.nodes.find((n) => n.id === unit.id)!,
              target,
            )
            reparent(g, unit.id, destination)
          } else addUnit(g, target)
        },
        target.id,
        destination === parent ? undefined : destination,
      )
    } else if (e.type === 'split') {
      const parts = get('parts')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
      if (parts.length < 2 || new Set(parts).size !== parts.length)
        return setError('Задайте не меньше двух разных имён.')
      submit((g) => splitUnit(g, e.unit.id, parts), undefined, e.unit.id)
    } else if (e.type === 'collapse') {
      submit((g) => collapseUnit(g, e.unit.id), e.unit.id)
    } else if (e.type === 'port') {
      const type = get('contract')
      if (!type) return setError('Укажите тип или * для любого типа.')
      const next = {
        ...(port ?? makePort(direction, name)),
        name,
        type,
        direction,
        delegate: get('delegate') || undefined,
      }
      submit((g) => {
        const owner = g.nodes.find((n) => n.id === e.owner.id)!
        owner.origin = 'user'
        if (port)
          Object.assign(
            owner.ports.find((p) => p.id === port.id)!,
            next,
          )
        else owner.ports.push(next)
      }, e.owner.id)
    } else if (e.type === 'wire') {
      if (!group.some((n) => n.id === from) || !group.some((n) => n.id === to) || from === to)
        return setError('Выберите разные компоненты на этом уровне.')
      const id = wire?.id ?? uid()
      submit((g) => {
        function endpoint(owner: string, key: string, direction: Direction) {
          if (get(key)) return get(key)
          const node = g.nodes.find((n) => n.id === owner)!
          const p = makePort(direction, name, get('contract') || '*')
          node.origin = 'user'
          node.ports.push(p)
          return p.id
        }
        const link: Wire = {
          id,
          parent,
          name,
          source: from,
          target: to,
          origin: 'user',
          output: endpoint(from, 'output', 'out'),
          input: endpoint(to, 'input', 'in'),
        }
        if (wire) g.links[g.links.findIndex((w) => w.id === wire.id)] = link
        else g.links.push(link)
      }, id)
    } else {
      const id = e.item.id
      submit((g) => {
        if (e.owner) {
          const target = g.nodes.find((n) => n.id === e.owner!.id)!
          target.origin = 'user'
          target.ports = target.ports.filter((p) => p.id !== id)
        } else if ('source' in e.item) g.links = g.links.filter((w) => w.id !== id)
        else removeUnit(g, id)
      }, e.owner?.id)
    }
  }
  function side(input: boolean) {
    const id = input ? to : from
    const key = input ? 'input' : 'output'
    const ports = ix.units.get(id)?.ports.filter((p) => p.direction === (input ? 'in' : 'out')) || []
    return (
      <div className="dm-form-side">
        <label>
          {input ? 'Получатель' : 'Отправитель'}
          <select value={id} onChange={(ev) => (input ? setTo : setFrom)(ev.target.value)}>
            {!group.some((n) => n.id === id) && <option value={id}>Нужен компонент</option>}
            {group.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {input ? 'Вход' : 'Выход'}
          <select key={id} name={key} defaultValue={wire?.[key] || ''}>
            <option value="">Создать порт</option>
            {ports.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.type}
              </option>
            ))}
          </select>
        </label>
      </div>
    )
  }
  return (
    <Dialog title={title} close={close}>
      <form onSubmit={save}>
        <div className="dm-form-body">
          {e.type === 'unit' && (
            <>
              <label>
                Название
                <input
                  required
                  name="name"
                  defaultValue={unit?.name}
                  placeholder="Например, источник данных"
                />
              </label>
              <label>
                Назначение
                <textarea name="description" rows={3} defaultValue={unit?.description} />
              </label>
              {unit && (
                <label>
                  Родительский компонент
                  <select value={destination} onChange={(ev) => setDestination(ev.target.value)}>
                    <option value="">Верхний уровень</option>
                    {graph.nodes
                      .filter(
                        (n) =>
                          !excluded.has(n.id) &&
                          (n.kind === 'component' || n.kind === 'folder' || n.id === parent),
                      )
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {ancestors(ix, n.id)
                            .map((p) => p.name)
                            .join(' / ')}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {destination !== parent && (
                <p className="dm-alert">
                  Переместится всё поддерево. Связи, пересекающие новую границу, потребуется перенаправить до
                  одобрения.
                </p>
              )}
              <label>
                Файл проекта
                <select name="path" defaultValue={unit?.path}>
                  <option value="">Без привязки</option>
                  {choices(files, unit?.path)}
                </select>
              </label>
              <label>
                Требование
                <select name="requirement" defaultValue={unit?.requirement}>
                  <option value="">Не выбрано</option>
                  {choices(trace.requirements, unit?.requirement)}
                </select>
              </label>
              <label>
                Шаг плана
                <select name="step" defaultValue={unit?.step}>
                  <option value="">Не выбран</option>
                  {choices(trace.step ? [trace.step] : [], unit?.step)}
                </select>
              </label>
              <label>
                Проверка
                <select name="check" defaultValue={unit?.check}>
                  <option value="">Не выбрана</option>
                  {choices(trace.checks, unit?.check)}
                </select>
              </label>
            </>
          )}
          {e.type === 'wire' && (
            <>
              <label>
                Название связи
                <input name="name" required defaultValue={wire?.name} placeholder="Например, запрос" />
              </label>
              <div className="dm-form-row">
                {side(false)}
                <ArrowRight size={16} />
                {side(true)}
              </div>
              <label>
                Тип новых портов
                <input name="contract" defaultValue="*" />
              </label>
              <p>Для новых портов используется название связи. Символ * допускает любой тип данных.</p>
            </>
          )}
          {e.type === 'port' && (
            <>
              <label>
                Название порта
                <input required name="name" defaultValue={port?.name} />
              </label>
              <label>
                Направление
                <select value={direction} onChange={(ev) => setDirection(ev.target.value as Direction)}>
                  <option value="in">Вход</option>
                  <option value="out">Выход</option>
                </select>
              </label>
              <label>
                Тип данных
                <input required name="contract" defaultValue={port?.type || '*'} />
              </label>
              {(e.owner.composite || ix.children.has(e.owner.id)) && (
                <label>
                  Связать с внутренним портом
                  <select name="delegate" key={direction} defaultValue={port?.delegate}>
                    <option value="">Без внутренней связи</option>
                    {ix.children.get(e.owner.id)?.flatMap((n) =>
                      n.ports
                        .filter((p) => p.direction === direction)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {n.name} / {p.name} · {p.type}
                          </option>
                        )),
                    )}
                  </select>
                </label>
              )}
              <p>Типы на концах связи должны совпадать. Символ * допускает любой тип данных.</p>
            </>
          )}
          {e.type === 'split' && (
            <>
              <p>
                «{e.unit.name}» станет составным компонентом. Входы перейдут к первой части, выходы к
                последней. Между ними появятся последовательные связи.
              </p>
              <label>
                Названия частей, по одному на строке
                <textarea name="parts" rows={5} required placeholder={'Чтение данных\nОбработка\nЗапись'} />
              </label>
            </>
          )}
          {e.type === 'collapse' && (
            <p>
              Удалить внутреннюю структуру «{e.unit.name}»? Вложенных компонентов —{' '}
              {descendants(ix, e.unit.id).size - 1}. Внешние порты и связи сохранятся, внутренние связи будут
              удалены. Файлы проекта останутся на месте.
            </p>
          )}
          {e.type === 'remove' && <Removal graph={graph} ix={ix} item={e.item} />}
          {error && (
            <p role="alert" className="dm-alert">
              {error}
            </p>
          )}
        </div>
        <footer>
          <button type="button" onClick={close}>
            Отмена
          </button>
          <button
            className={e.type === 'remove' || e.type === 'collapse' ? 'dm-danger' : 'dm-main'}
            type="submit"
          >
            {e.type === 'remove'
              ? 'Удалить'
              : e.type === 'collapse'
                ? 'Свернуть'
                : e.type === 'split'
                  ? 'Разложить'
                  : 'Сохранить'}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}

function Removal({ graph, ix, item }: { graph: Graph; ix: Index; item: Unit | Wire | Port }) {
  const removed = 'ports' in item ? descendants(ix, item.id) : new Set<string>()
  const ports =
    'direction' in item
      ? new Set([item.id])
      : new Set([...removed].flatMap((id) => ix.units.get(id)!.ports.map((p) => p.id)))
  const links = graph.links.filter((w) => removed.has(w.source) || removed.has(w.target) || w.id === item.id)
  const indirect = graph.links.filter(
    (w) => !removed.has(w.source) && !removed.has(w.target) && (ports.has(w.output) || ports.has(w.input)),
  )
  const delegates = graph.nodes.filter(
    (n) => !removed.has(n.id) && n.ports.some((p) => p.delegate && ports.has(p.delegate)),
  )
  return (
    <>
      <p>Удалить «{item.name}» из диаграммы? Файлы проекта останутся на месте.</p>
      {removed.size > 1 && <p>Вложенных компонентов к удалению — {removed.size - 1}.</p>}
      {!!links.length && <p>Также будут удалены связи — {links.map((w) => w.name).join(', ')}.</p>}
      {indirect.length + delegates.length > 0 && (
        <p className="dm-alert">
          Перед одобрением потребуется восстановить связи у следующих объектов —{' '}
          {[...indirect, ...delegates].map((x) => x.name).join(', ')}.
        </p>
      )}
    </>
  )
}

interface ReviewProps {
  board: Board
  issues: Issue[]
  trace: Trace
  graph: Graph
  jump: (id: string) => void
  close: () => void
  approve: (reason: string) => void
  discard: () => void
  restore: () => void
}
export function Review({ board, issues, trace, graph, jump, close, approve, discard, restore }: ReviewProps) {
  const [disarm, setDisarm] = useState(false)
  const [reason, setReason] = useState('')
  const previous = latest(board).graph
  const delta = diff(previous, graph)
  const affected = impact(previous, graph, delta)
  const changes = details(previous, graph, delta)
  const names = new Map([...previous.nodes, ...graph.nodes].map((n) => [n.id, n.name]))
  const files = new Set(
    [...previous.nodes, ...graph.nodes].flatMap((n) => (affected.has(n.id) && n.path ? [n.path] : [])),
  )
  const historical = board.viewing != null
  const revision = board.versions[board.viewing ?? board.versions.length - 1]
  return (
    <Dialog title={historical ? 'Просмотр версии' : 'Согласование архитектуры'} close={close}>
      <div className="dm-form-body">
        <p>
          {revision.summary} · {new Date(revision.at).toLocaleString('ru')}
        </p>
        {historical && (
          <p>
            Сравнение с актуальной версией. Восстановление создаст черновик, текущую правку можно будет
            вернуть через отмену.
          </p>
        )}
        {!!issues.length ? (
          <div className="dm-alert">
            <strong>Проблемы модели · {issues.length}</strong>
            {issues.map((i, k) => (
              <button className="dm-text" key={k} onClick={() => jump(i.object)}>
                {names.get(i.object) || 'Связь'} · {i.message}
              </button>
            ))}
          </div>
        ) : (
          <strong className="dm-success">
            <Check size={15} /> Структура проверена
          </strong>
        )}
        {(historical || board.draft) && (
          <>
            <details open>
              <summary>{describe(delta)}</summary>
              <div className="dm-scroll">
                {changes.map((c) => (
                  <div key={c.id}>
                    <button className="dm-text" disabled={!c.present} onClick={() => jump(c.id)}>
                      {c.main}
                    </button>
                    {!!c.notes.length && <small>{c.notes.join(' · ')}</small>}
                  </div>
                ))}
              </div>
            </details>
            <details>
              <summary>Затронуто компонентов · {affected.size}</summary>
              <p>{[...affected].map((id) => names.get(id)).join(', ')}</p>
              {!!files.size && <p>Файлы — {[...files].join(', ')}</p>}
            </details>
            {!historical && (
              <>
                <p>
                  Одобрение сохранит новую версию модели и отправит план на пересмотр. Файлы проекта не
                  изменятся.
                </p>
                {trace.step && <p>Текущий шаг — {trace.step}</p>}
                <label>
                  Основание решения
                  <textarea
                    rows={2}
                    value={reason}
                    onChange={(ev) => setReason(ev.target.value)}
                    placeholder="Что изменилось и почему"
                  />
                </label>
              </>
            )}
          </>
        )}
        {!historical && !board.draft && <p>Изменений для согласования пока нет.</p>}
      </div>
      <footer>
        {historical ? (
          <button className="dm-main" onClick={restore}>
            Восстановить в черновик
          </button>
        ) : board.draft ? (
          <>
            <button className="dm-warning" onClick={() => (disarm ? discard() : setDisarm(true))}>
              {disarm ? 'Подтвердить сброс' : 'Сбросить черновик'}
            </button>
            <button
              className="dm-main"
              disabled={!!issues.length}
              onClick={() => approve(reason.trim() || describe(delta))}
            >
              Одобрить версию
            </button>
          </>
        ) : (
          <button onClick={close}>Закрыть</button>
        )}
      </footer>
    </Dialog>
  )
}
