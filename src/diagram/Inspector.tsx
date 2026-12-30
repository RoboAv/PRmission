import { useState } from 'react'
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Code2,
  FileCode2,
  FolderInput,
  GitBranch,
  Link2,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { SymbolIcon } from './Canvas'
import { kinds, origins, type Graph, type Index, type Issue, type Mode, type Trace } from './model'
import type { EditorMode } from './Editor'

const pages: Record<string, string> = {
  requirements: 'Требования',
  plan: 'План',
  lattice: 'Решётки',
  review: 'Приёмка',
  run: 'Выполнение',
  history: 'История',
}
interface Props {
  graph: Graph
  ix: Index
  picked?: string
  parent: string
  issues: Issue[]
  trace?: Trace
  mode: Mode
  readonly: boolean
  edit: (e: EditorMode) => void
  jump: (id: string) => void
  open: (id: string) => void
  navigate: (page: string, file?: string) => void
  goFile: (path: string) => void
  code: (path: string, line?: number) => void
}
export function Inspector({
  graph,
  ix,
  picked,
  parent,
  issues,
  trace,
  mode,
  readonly,
  edit,
  jump,
  open,
  navigate,
  goFile,
  code,
}: Props) {
  const n = ix.units.get(picked || '')
  const w = ix.wires.get(picked || '')
  const [filter, setFilter] = useState('')
  const needle = filter.trim().toLowerCase()
  const bad = issues.filter((i) => i.object === picked)
  const children = ix.children.get(n?.id ?? parent) || []
  const dependencies = n ? graph.links.filter((w) => w.source === n.id || w.target === n.id) : []
  const isCore = mode === 'core'
  const icon = n ? <SymbolIcon unit={n} size={19} /> : w ? <Link2 size={19} /> : <Search size={18} />
  const action = n?.action
  const files = trace?.files || []
  return (
    <aside className="dm-inspector">
      <div className="dm-inspector-title">
        <span className="dm-glyph">{icon}</span>
        <span className="dm-grow">{n ? kinds[n.kind] : w ? 'Связь' : 'Все уровни'}</span>
        {!readonly && (n || w) && (
          <>
            <button
              title="Изменить"
              onClick={() => edit(n ? { type: 'unit', unit: n } : { type: 'wire', wire: w })}
            >
              <Pencil size={15} />
            </button>
            <button
              title="Удалить"
              className="dm-warning"
              onClick={() => edit({ type: 'remove', item: (n || w)! })}
            >
              <Trash2 size={15} />
            </button>
          </>
        )}
      </div>
      {(n || w) && (
        <section className="dm-intro">
          <h3>{(n || w)!.name}</h3>
          <small>{origins[(n || w)!.origin]}</small>
          {n?.description && <p>{n.description}</p>}
          {w?.evidence && <p>{w.evidence}</p>}
          {bad.map((b, i) => (
            <p className="dm-alert" key={i}>
              {b.message}
            </p>
          ))}
          {n && (
            <div className="dm-actions">
              <button onClick={() => open(n.id)}>
                <FolderInput size={14} />
                Внутрь · {children.length}
              </button>
              {!readonly &&
                (children.length || n.composite ? (
                  <button onClick={() => edit({ type: 'collapse', unit: n })}>
                    <GitBranch size={14} />
                    Свернуть
                  </button>
                ) : (
                  <button onClick={() => edit({ type: 'split', unit: n })}>
                    <GitBranch size={14} />
                    Разложить
                  </button>
                ))}
            </div>
          )}
          {n?.path && (
            <>
              {n.path !== n.description && (
                <p className="dm-file">
                  {n.path}
                  {n.line && ' · ' + n.line}
                </p>
              )}
              <div className="dm-actions">
                <button onClick={() => code(n.path!, n.line)}>
                  <Code2 size={14} />
                  Код
                </button>
                <button onClick={() => navigate('lattice', n.path)}>
                  <ArrowUpRight size={14} />
                  Решётка
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {w &&
        [ix.ports.get(w.output), ix.ports.get(w.input)].map((endpoint, i) => (
          <section key={i}>
            <div className="dm-caption">{i ? 'Вход' : 'Выход'}</div>
            {endpoint ? (
              <>
                <button className="dm-text" onClick={() => jump(endpoint.owner.id)}>
                  <SymbolIcon unit={endpoint.owner} />
                  {endpoint.owner.name}
                  <ChevronRight size={14} />
                </button>
                <p>
                  {endpoint.port.name} · {endpoint.port.type}
                </p>
              </>
            ) : (
              <p className="dm-alert">Нет порта</p>
            )}
          </section>
        ))}
      {n && (
        <>
          {trace && (action || n.path || n.requirement || n.step || n.check) && (
            <section>
              <div className="dm-caption">Связано с задачей</div>
              {action && (
                <button className="dm-text" onClick={() => navigate(action)}>
                  {pages[action]}
                  <ArrowUpRight size={14} />
                </button>
              )}
              {action === 'plan' && trace.step && <p>{trace.step}</p>}
              {action === 'requirements' && trace.requirements.map((r, i) => <p key={i}>{r}</p>)}
              {action === 'run' && (
                <button className="dm-text" onClick={() => navigate('settings')}>
                  Агент · {trace.agent}
                  <ArrowUpRight size={14} />
                </button>
              )}
              {(action === 'review' || action === 'run' || action === 'plan') && (
                <>
                  {trace.issue && <p className="dm-alert">{trace.issue}</p>}
                  {trace.checks.map((s, i) => (
                    <p key={i}>{s}</p>
                  ))}
                </>
              )}
              {n.requirement && (
                <button className="dm-text" onClick={() => navigate('requirements')}>
                  {n.requirement}
                </button>
              )}
              {n.step && (
                <button className="dm-text" onClick={() => navigate('plan')}>
                  {n.step}
                </button>
              )}
              {n.check && (
                <button className="dm-text" onClick={() => navigate('review')}>
                  {n.check}
                </button>
              )}
              {isCore &&
                files.map((f) => (
                  <button key={f} className="dm-text" onClick={() => goFile(f)}>
                    <FileCode2 size={15} />
                    {f}
                  </button>
                ))}
              {!isCore && n.path && (
                <p>{files.includes(n.path) ? 'Файл текущего шага' : 'Вне текущего шага'}</p>
              )}
            </section>
          )}
          <section>
            <div className="dm-caption">
              Порты · {n.ports.length}
              {!readonly && (
                <button title="Добавить порт" onClick={() => edit({ type: 'port', owner: n })}>
                  <Plus size={15} />
                </button>
              )}
            </div>
            {n.ports.map((p) => {
              const delegated = p.delegate ? ix.ports.get(p.delegate) : undefined
              const external = ix.units
                .get(n.parent)
                ?.ports.filter((parentPort) => parentPort.delegate === p.id)
              return (
                <div className="dm-port" key={p.id}>
                  <div className="dm-port-line">
                    {p.direction === 'in' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
                    <span className="dm-grow" title={p.direction === 'in' ? 'Вход' : 'Выход'}>
                      {p.name} <small>{p.type}</small>
                    </span>
                    {!readonly && (
                      <>
                        <button
                          title="Изменить порт"
                          onClick={() => edit({ type: 'port', owner: n, port: p })}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          title="Удалить порт"
                          onClick={() => edit({ type: 'remove', owner: n, item: p })}
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                  {delegated && (
                    <button className="dm-text" onClick={() => jump(delegated.owner.id)}>
                      <ChevronRight size={14} />
                      {delegated.owner.name} / {delegated.port.name}
                    </button>
                  )}
                  {external?.map((endpoint) => (
                    <button className="dm-text" key={endpoint.id} onClick={() => jump(n.parent)}>
                      <ArrowUpRight size={14} />
                      Внешний / {endpoint.name}
                    </button>
                  ))}
                </div>
              )
            })}
          </section>
          {!!dependencies.length && (
            <section>
              <div className="dm-caption">Связи · {dependencies.length}</div>
              {dependencies.map((w) => (
                <button className="dm-text" key={w.id} onClick={() => jump(w.id)}>
                  {w.source === n.id ? <ArrowUpRight size={15} /> : <ArrowDownLeft size={15} />}
                  {w.name} · {ix.units.get(w.source === n.id ? w.target : w.source)?.name}
                </button>
              ))}
            </section>
          )}
          {!!children.length && (
            <section>
              <div className="dm-caption">Внутри · {children.length}</div>
              {children.map((c) => (
                <button className="dm-text" onClick={() => jump(c.id)} key={c.id}>
                  <SymbolIcon unit={c} size={14} />
                  {c.name}
                </button>
              ))}
            </section>
          )}
        </>
      )}
      {!n && !w && (
        <section>
          <label className="dm-search">
            <Search size={15} />
            <input
              autoFocus
              placeholder="Найти компонент"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
          {(needle
            ? graph.nodes.filter((x) => (x.name + ' ' + (x.path || '')).toLowerCase().includes(needle))
            : children
          )
            .slice(0, 120)
            .map((c) => (
              <button
                className="dm-text"
                key={c.id}
                title={c.path || c.description}
                onClick={() => jump(c.id)}
              >
                <SymbolIcon unit={c} size={15} />
                {c.name}
                <ArrowRight size={13} />
              </button>
            ))}
        </section>
      )}
    </aside>
  )
}
