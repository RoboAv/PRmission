import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  CircleDashed,
  CornerDownRight,
  Diamond,
  GitMerge,
  Maximize2,
  Minus,
  Plus,
  TriangleAlert,
} from 'lucide-react'
import { holes, refines } from './engine'
import { type Draft, sourceOf } from './workspace'

export interface GraphicNode {
  label: string
  code: string
  hint: string
  tone: 'root' | 'partial' | 'full' | 'top' | 'concept'
  count?: number
}
export type Edge = [number, number]
export function sketchNodes(draft: Draft): GraphicNode[] {
  const totals = draft.nodes.map(() => 0)
  for (const event of draft.events) totals[event.node]++
  return draft.nodes.map((n, i) => {
    const count = totals[i]
    const text = sourceOf(draft, i)
    if (text === null)
      return {
        label: '⊤   Конфликт',
        code: 'Несовместимые фрагменты',
        hint: 'Выберите версии для сравнения',
        tone: 'top',
        count,
      }
    const remaining = holes(text).length
    const short = n.fields?.map((v) => v.trim()).join(' · ') || 'Пустой фрагмент'
    return {
      label: i === 0 ? 'Основание' : remaining ? 'Открыто мест: ' + remaining : 'Код заполнен',
      code: short,
      hint: text,
      tone: i === 0 ? 'root' : remaining ? 'partial' : 'full',
      count,
    }
  })
}

export function sketchEdges(draft: Draft): { edges: Edge[]; history: boolean } {
  const nodes = draft.nodes
  const edges: Edge[] = []
  // Only compute the induced order where affordable. Otherwise show histories,
  // explicitly labelled as such. Revising a fragment is never a refinement.
  if (nodes.length > 50 || nodes.reduce((sum, n) => sum + (n.fields?.join('').length ?? 0), 0) > 70_000) {
    const seen = new Set<string>()
    for (const e of draft.events) {
      for (const a of e.parents) {
        const from = draft.events[a].node
        if (from >= e.node || e.action === 'revise' || e.action === 'meet') continue
        const key = from + '-' + e.node
        if (!seen.has(key)) edges.push([from, e.node])
        seen.add(key)
      }
    }
    return { edges, history: true }
  }
  const order = nodes.map((a, i) =>
    nodes.map((b, j) => {
      if (i === j || !a.fields) return false
      if (!b.fields) return true
      if (i === 0) return true
      return a.fields.every((v, k) => refines(v, b.fields![k]))
    }),
  )
  order.forEach((row, i) =>
    row.forEach((yes, j) => {
      if (yes && !row.some((middle, k) => middle && order[k][j])) edges.push([i, j])
    }),
  )
  return { edges, history: false }
}

const W = 168,
  H = 68,
  X = 18,
  Y = 47,
  P = 22
const icons = {
  root: Diamond,
  partial: CircleDashed,
  full: CheckCircle2,
  top: TriangleAlert,
  concept: CornerDownRight,
}

function arrange(n: number, edges: Edge[]) {
  const levels = Array<number>(n).fill(0)
  const outgoing = Array.from({ length: n }, () => [] as number[])
  const indegree = Array<number>(n).fill(0)
  for (const [a, b] of edges) {
    outgoing[a].push(b)
    indegree[b]++
  }
  const queue = indegree.flatMap((degree, i) => (degree === 0 ? [i] : []))
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k]
    for (const j of outgoing[i]) {
      levels[j] = Math.max(levels[j], levels[i] + 1)
      if (--indegree[j] === 0) queue.push(j)
    }
  }
  const rows: number[][] = []
  levels.forEach((level, i) => {
    ;(rows[level] ??= []).push(i)
  })
  const columns = rows.reduce((acc, r) => Math.max(acc, r.length), 1)
  const coords: Array<{ x: number; y: number }> = []
  rows.forEach((row, l) =>
    row.forEach((i, k) => {
      coords[i] = { x: P + ((columns - row.length) / 2 + k) * (W + X), y: P + l * (H + Y) }
    }),
  )
  return { coords, width: 2 * P + columns * (W + X) - X, height: 2 * P + rows.length * (H + Y) - Y }
}

export function CodeGraph({
  nodes,
  edges,
  selected,
  onSelect,
  label,
}: {
  nodes: GraphicNode[]
  edges: Edge[]
  selected: number
  onSelect: (index: number) => void
  label: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 550, height: 400 })
  const [zoom, setZoom] = useState(1)
  const [mode, setMode] = useState<'fit' | 'custom'>('fit')
  useEffect(() => {
    const el = host.current
    if (!el) return
    const resize = new ResizeObserver(([e]) =>
      setSize({ width: e.contentRect.width, height: e.contentRect.height }),
    )
    resize.observe(el)
    return () => resize.disconnect()
  }, [])
  const g = useMemo(() => arrange(nodes.length, edges), [nodes.length, edges])
  const scale =
    mode === 'custom' ? zoom : Math.max(0.73, Math.min(1.12, size.width / g.width, size.height / g.height))
  const adjust = (n: number) => {
    setZoom(Math.min(1.65, Math.max(0.45, scale + n)))
    setMode('custom')
  }
  useEffect(() => {
    const container = host.current
    if (!container || !g.coords[selected]) return
    const { x, y } = g.coords[selected]
    if (x * scale < container.scrollLeft || (x + W) * scale > container.scrollLeft + size.width)
      container.scrollLeft = (x + W / 2) * scale - size.width / 2
    if (y * scale < container.scrollTop || (y + H) * scale > container.scrollTop + size.height)
      container.scrollTop = (y + H / 2) * scale - size.height / 2
  }, [selected, g, scale, size])
  return (
    <div className="lv-map">
      <div className="lv-graph-bar">
        <span>{label}</span>
        <div className="lv-controls">
          <button type="button" aria-label="Уменьшить" onClick={() => adjust(-0.15)}>
            <Minus size={14} />
          </button>
          <span>{Math.round(scale * 100)}%</span>
          <button type="button" aria-label="Увеличить" onClick={() => adjust(0.15)}>
            <Plus size={14} />
          </button>
          <button
            type="button"
            title="Вписать схему"
            aria-label="Вписать схему"
            onClick={() => setMode('fit')}
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>
      <div className="lv-map-body" ref={host}>
        <div
          style={{
            position: 'relative',
            width: Math.ceil(g.width * scale),
            height: Math.ceil(g.height * scale),
            margin: 'auto',
          }}
        >
          <div
            style={{
              position: 'absolute',
              width: g.width,
              height: g.height,
              transform: 'scale(' + scale + ')',
              transformOrigin: 'top left',
            }}
          >
            <svg width={g.width} height={g.height} aria-hidden="true" className="lv-lines">
              {edges.map(([a, b]) => {
                const from = g.coords[a],
                  to = g.coords[b]
                const x = from.x + W / 2,
                  y = from.y + H,
                  dx = to.x + W / 2,
                  dy = to.y,
                  mid = (y + dy) / 2
                const highlighted = a === selected || b === selected
                return (
                  <g
                    key={a + '-' + b}
                    stroke={highlighted ? '#6669e3' : '#b6c2d5'}
                    strokeWidth={highlighted ? 2 : 1.4}
                    fill="none"
                  >
                    <path
                      d={
                        'M' +
                        x +
                        ' ' +
                        y +
                        ' C' +
                        x +
                        ' ' +
                        mid +
                        ' ' +
                        dx +
                        ' ' +
                        mid +
                        ' ' +
                        dx +
                        ' ' +
                        (dy - 2)
                      }
                    />
                    <path d={'M' + (dx - 4) + ' ' + (dy - 7) + ' l4 5 4 -5'} />
                  </g>
                )
              })}
            </svg>
            {nodes.map((n, i) => {
              const Icon = icons[n.tone]
              return (
                <button
                  key={i}
                  type="button"
                  title={n.hint}
                  style={{ left: g.coords[i].x, top: g.coords[i].y, width: W, height: H }}
                  aria-pressed={i === selected}
                  className={'lv-vertex is-' + n.tone}
                  onClick={() => onSelect(i)}
                >
                  <span>
                    <Icon size={14} />
                    {n.label}
                    <small>#{i + 1}</small>
                  </span>
                  <div>{n.code}</div>
                  {!!n.count && n.count > 1 && (
                    <em title={'Событий в этом узле: ' + n.count}>
                      <GitMerge size={11} />
                      {n.count}
                    </em>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
