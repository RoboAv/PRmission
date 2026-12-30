import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as Pointer,
  type CSSProperties,
} from 'react'
import {
  Blocks,
  Bot,
  Boxes,
  Braces,
  ChevronRight,
  CircleCheckBig,
  ClipboardCheck,
  FileCode2,
  FileText,
  FolderOpen,
  GitFork,
  History,
  Layers,
  ListTree,
  Maximize,
  Minus,
  Plus,
  ScanSearch,
  TriangleAlert,
} from 'lucide-react'
import type { Camera, Point, Index, Trace, Unit, Wire } from './model'
import { traceFor } from './graphs'

const icons = {
  rq: FileText,
  approve: CircleCheckBig,
  validate: ClipboardCheck,
  run: Bot,
  lattice: Layers,
  register: History,
  choice: GitFork,
  plan: ListTree,
  verify: ScanSearch,
  component: Blocks,
  file: FileCode2,
  folder: FolderOpen,
  symbol: Braces,
}
export function SymbolIcon({ unit, size = 17 }: { unit: Unit; size?: number }) {
  const key = unit.id.split('-')[0]
  const Icon = icons[key as keyof typeof icons] ?? icons[unit.kind]
  return <Icon size={size} strokeWidth={1.8} aria-hidden />
}
const W = 194,
  H = 89,
  DX = 277,
  DY = 160
export function layout(nodes: Unit[], saved: Record<string, Point>) {
  const columns =
    nodes[0]?.id === 'rq' ? 3 : nodes.length === 4 ? 2 : Math.max(3, Math.ceil(Math.sqrt(nodes.length)))
  return new Map(
    nodes.map(({ id }, i) => [id, saved[id] ?? { x: (i % columns) * DX, y: Math.floor(i / columns) * DY }]),
  )
}
const zoomed = (z: number) => Math.max(0.18, Math.min(2, z))
function fit(coords: Map<string, Point>, size: Point): Camera {
  if (!coords.size) return { x: 0, y: 0, zoom: 1 }
  let x1 = Infinity,
    x2 = -Infinity,
    y1 = Infinity,
    y2 = -Infinity
  for (const p of coords.values()) {
    x1 = Math.min(x1, p.x)
    y1 = Math.min(y1, p.y)
    x2 = Math.max(x2, p.x + W)
    y2 = Math.max(y2, p.y + H)
  }
  const zoom = zoomed(Math.min(1.13, (size.x - 42) / (x2 - x1), (size.y - 92) / (y2 - y1)))
  return { zoom, x: (size.x - (x1 + x2) * zoom) / 2, y: (size.y - 28 - (y1 + y2) * zoom) / 2 }
}

function connection(a: Point, b: Point, offset: number) {
  const vertical = Math.abs(a.x - b.x) / W < Math.abs(a.y - b.y) / H
  const sign = (vertical ? a.y < b.y : a.x < b.x) ? 1 : -1
  const x1 = a.x + W / 2 + (vertical ? 0 : (sign * W) / 2)
  const y1 = a.y + H / 2 + (vertical ? (sign * H) / 2 : 0)
  const x2 = b.x + W / 2 - (vertical ? 0 : (sign * W) / 2)
  const y2 = b.y + H / 2 - (vertical ? (sign * H) / 2 : 0)
  const x = (x1 + x2) / 2 + (vertical ? offset : 0)
  const y = (y1 + y2) / 2 + (vertical ? 0 : offset)
  const path = vertical
    ? 'M' + x1 + ' ' + y1 + ' V' + y + ' H' + x + ' H' + x2 + ' V' + y2
    : 'M' + x1 + ' ' + y1 + ' H' + x + ' V' + y + ' V' + y2 + ' H' + x2
  return { x, y, x1, y1, path }
}

interface Props {
  nodes: Unit[]
  links: Wire[]
  ix: Index
  trace?: Trace
  issues: Set<string>
  picked?: string
  positions: Record<string, Point>
  camera?: Camera
  readonly: boolean
  pick: (id?: string) => void
  open: (id: string) => void
  move: (id: string, p: Point, camera: Camera) => void
  pan: (c?: Camera) => void
  add: () => void
}
interface Drag {
  id?: string
  initial: Point
  start: Point
  moved?: boolean
}

export default function Canvas({
  nodes,
  links,
  ix,
  trace,
  issues,
  picked,
  positions,
  camera,
  readonly,
  pick,
  open,
  move,
  pan,
  add,
}: Props) {
  const surface = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ x: 800, y: 600 })
  const [ghost, setGhost] = useState<{ id: string; point: Point }>()
  const [float, setFloat] = useState<Camera>()
  const drag = useRef<Drag | null>(null)
  const coords = useMemo(() => layout(nodes, positions), [nodes, positions])
  const frame = useMemo(() => fit(coords, size), [coords, size])
  const cam = float ?? camera ?? frame
  useLayoutEffect(() => {
    const root = surface.current!
    const watch = new ResizeObserver(() => setSize({ x: root.clientWidth, y: root.clientHeight }))
    watch.observe(root)
    return () => watch.disconnect()
  }, [])
  const center = { x: size.x / 2, y: size.y / 2 }
  function zoom(by: number, focus: Point = center) {
    const z = zoomed(cam.zoom * by)
    pan({
      zoom: z,
      x: focus.x - ((focus.x - cam.x) * z) / cam.zoom,
      y: focus.y - ((focus.y - cam.y) * z) / cam.zoom,
    })
  }
  const wheel = useRef<(e: WheelEvent) => void>(() => {})
  wheel.current = (e) => {
    e.preventDefault()
    const r = surface.current!.getBoundingClientRect()
    zoom(Math.exp(-Math.sign(e.deltaY) * 0.14), { x: e.clientX - r.left, y: e.clientY - r.top })
  }
  useEffect(() => {
    const root = surface.current!
    function handler(e: WheelEvent) {
      wheel.current(e)
    }
    root.addEventListener('wheel', handler, { passive: false })
    return () => root.removeEventListener('wheel', handler)
  }, [])
  const point = (id: string) => (ghost?.id === id ? ghost.point : coords.get(id))
  function begin(e: Pointer, id?: string) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,.dm-connector')) return
    if (id && readonly) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id, initial: id ? coords.get(id)! : cam, start: { x: e.clientX, y: e.clientY } }
  }
  function motion(e: Pointer) {
    const d = drag.current
    if (!d) return
    const x = e.clientX - d.start.x,
      y = e.clientY - d.start.y
    if (!d.moved && Math.abs(x) + Math.abs(y) < 4) return
    d.moved = true
    if (d.id) {
      setGhost({ id: d.id, point: { x: d.initial.x + x / cam.zoom, y: d.initial.y + y / cam.zoom } })
    } else setFloat({ x: d.initial.x + x, y: d.initial.y + y, zoom: cam.zoom })
  }
  function end(cancel = false) {
    const d = drag.current
    if (!cancel && d?.moved) {
      if (ghost) move(ghost.id, ghost.point, cam)
      else if (float) pan(float)
    } else if (!cancel && d && !d.id) pick()
    drag.current = null
    setGhost(undefined)
    setFloat(undefined)
  }
  const adjacent = new Set<string>()
  const count = new Map<string, number>()
  const pairs = links.map((w) => {
    const key = JSON.stringify([w.source, w.target].sort())
    const rank = count.get(key) ?? 0
    count.set(key, rank + 1)
    const hot = w.id === picked || w.source === picked || w.target === picked
    if (hot) {
      adjacent.add(w.source)
      adjacent.add(w.target)
    }
    return { w, hot, rank, key }
  })
  const visible = (p: Point) =>
    (p.x + W) * cam.zoom + cam.x > -50 &&
    p.x * cam.zoom + cam.x < size.x + 50 &&
    (p.y + H) * cam.zoom + cam.y > -50 &&
    p.y * cam.zoom + cam.y < size.y + 50
  const style: CSSProperties = {
    backgroundSize: 18 * cam.zoom + 'px ' + 18 * cam.zoom + 'px',
    backgroundPosition: cam.x + 'px ' + cam.y + 'px',
  }
  return (
    <div
      className="dm-canvas"
      ref={surface}
      style={style}
      onPointerDown={(e) => begin(e)}
      onPointerMove={motion}
      onPointerUp={() => end()}
      onPointerCancel={() => end(true)}
    >
      <div
        className="dm-world"
        style={{ transform: 'translate(' + cam.x + 'px,' + cam.y + 'px) scale(' + cam.zoom + ')' }}
      >
        <svg width="1" height="1" overflow="visible" aria-label="Связи компонентов">
          <defs>
            {['normal', 'active', 'problem'].map((t) => (
              <marker
                id={'dm-' + t}
                key={t}
                orient="auto"
                markerWidth="11"
                markerHeight="10"
                refX="9"
                refY="5"
                markerUnits="userSpaceOnUse"
              >
                <path d="M0 1 L9 5 L0 9Z" fill={'var(--dm-' + t + ')'} />
              </marker>
            ))}
          </defs>
          {pairs.map(({ w, hot, rank, key }) => {
            const a = point(w.source),
              b = point(w.target)
            if (!a || !b) return null
            const { path, x, y, x1, y1 } = connection(a, b, (rank - (count.get(key)! - 1) / 2) * 23)
            const tone = issues.has(w.id) ? 'problem' : hot ? 'active' : 'normal'
            const color = 'var(--dm-' + tone + ')'
            const max = Math.abs(a.x - b.x) < 70 ? 20 : 11
            const text = w.name.length > max ? w.name.slice(0, max - 1) + '…' : w.name
            const width = Math.max(32, text.length * 6.1 + 12)
            return (
              <g
                key={w.id}
                className="dm-connector"
                onClick={() => pick(w.id)}
                role="button"
                aria-label={'Связь ' + w.name}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') pick(w.id)
                }}
              >
                <title>{w.name}</title>
                <path d={path} fill="none" stroke="transparent" strokeWidth="14" />
                <path
                  d={path}
                  fill="none"
                  stroke={color}
                  strokeWidth={hot ? 2 : 1.55}
                  markerEnd={'url(#dm-' + tone + ')'}
                />
                <rect
                  x={x1 - 3}
                  y={y1 - 3}
                  width="6"
                  height="6"
                  rx="1.5"
                  fill="white"
                  stroke={color}
                  strokeWidth="1.5"
                />
                <rect
                  x={x - width / 2}
                  y={y - 10}
                  width={width}
                  height="20"
                  rx="6"
                  fill={w.id === picked ? color : '#f7f9fc'}
                />
                <text
                  x={x}
                  y={y + 4}
                  textAnchor="middle"
                  fontSize="11.4"
                  fontWeight={hot ? 600 : 500}
                  fill={w.id === picked ? 'white' : tone === 'normal' ? '#586681' : color}
                >
                  {text}
                </text>
              </g>
            )
          })}
        </svg>
        {nodes.map((n) => {
          const p = point(n.id)!
          if (!visible(p) && n.id !== ghost?.id) return null
          const nested = ix.children.get(n.id)?.length ?? 0
          const annotation = trace ? traceFor(n, trace) : ''
          const bad = issues.has(n.id)
          const cls =
            'dm-block' +
            (bad ? ' problem' : '') +
            (picked === n.id ? ' selected' : adjacent.has(n.id) ? ' adjacent' : '')
          const incoming = n.ports.filter((p) => p.direction === 'in').length
          return (
            <div
              key={n.id}
              role="button"
              tabIndex={0}
              aria-label={n.name}
              className={cls}
              title={n.name}
              style={{ left: p.x, top: p.y, width: W, height: H }}
              onClick={() => pick(n.id)}
              onPointerDown={(e) => begin(e, n.id)}
              onDoubleClick={() => open(n.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') open(n.id)
                else if (e.key === ' ') pick(n.id)
              }}
            >
              <div className="dm-block-main">
                <span className={'dm-glyph dm-' + (n.kind === 'component' ? n.id.split('-')[0] : 'entry')}>
                  <SymbolIcon unit={n} />
                </span>
                <strong>{n.name}</strong>
                {bad && <TriangleAlert color="var(--dm-problem)" size={15} />}
              </div>
              <div className="dm-block-foot">
                <span className="dm-ellipsis" title={annotation}>
                  {annotation ||
                    (n.line
                      ? 'Строка ' + n.line
                      : incoming + ' вх. · ' + (n.ports.length - incoming) + ' вых.')}
                </span>
                <button
                  title="Открыть уровень"
                  aria-label={'Внутрь ' + n.name}
                  onClick={(e) => {
                    e.stopPropagation()
                    open(n.id)
                  }}
                >
                  <Boxes size={13} />
                  {nested}
                  <ChevronRight size={13} />
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {!nodes.length && (
        <div className="dm-nodes-empty">
          <Blocks size={30} />
          <strong>На этом уровне нет компонентов</strong>
          {!readonly && (
            <button onClick={add}>
              <Plus size={15} />
              Добавить компонент
            </button>
          )}
        </div>
      )}
      <div className="dm-zoom">
        <button title="Отдалить" onClick={() => zoom(1 / 1.2)}>
          <Minus size={15} />
        </button>
        <button title="Сбросить масштаб" onClick={() => zoom(1 / cam.zoom)}>
          {Math.round(cam.zoom * 100)}%
        </button>
        <button title="Приблизить" onClick={() => zoom(1.2)}>
          <Plus size={15} />
        </button>
        <button title="Уместить все компоненты" onClick={() => pan()}>
          <Maximize size={15} />
        </button>
      </div>
    </div>
  )
}
