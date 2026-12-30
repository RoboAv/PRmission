/** Text in a sketch is literal, except for □identifier and □□ (an escaped square).
 * Offsets are UTF-16, the same unit used by textarea.selectionStart.
 */
export interface Hole {
  start: number
  end: number
  label: string
}

export function holes(source: string): Hole[] {
  const all: Hole[] = []
  for (const match of source.matchAll(/□□|□(?:\{[\p{L}\p{N}_]*\}|[\p{L}\p{N}_]*)/gu)) {
    if (match[0] === '□□') continue
    all.push({
      start: match.index,
      end: match.index + match[0].length,
      label: match[0][1] === '{' ? match[0].slice(2, -1) : match[0].slice(1),
    })
  }
  return all
}

export const escapeSource = (text: string): string => text.replaceAll('□', '□□')

export function completedSource(sketch: string): string {
  if (holes(sketch).length) throw new Error('В коде остались открытые места.')
  return sketch.replaceAll('□□', '□')
}

/** Keep a trailing slot label separate from text introduced at its right. */
export function assemble(parts: string[]) {
  const values = parts.filter(Boolean)
  for (let i = 0; i + 1 < values.length; i++) {
    const part = values[i]
    if (!part.includes('□') || !/^[□\p{L}\p{N}_]/u.test(values[i + 1])) continue
    const h = holes(part).at(-1)
    if (!h || h.end !== part.length || part.endsWith('}')) continue
    values[i] = part.slice(0, h.start) + '□{' + h.label + '}'
  }
  return values.join('')
}

export function substitute(sketch: string, position: number, fragment: string): string {
  const slot = holes(sketch)[position]
  if (!slot) throw new Error('Место подстановки отсутствует в этой версии.')
  return assemble([sketch.slice(0, slot.start), fragment, sketch.slice(slot.end)])
}

/** Hole names are labels. A literal square and a hole must never share a key. */
export function shapeKey(source: string) {
  const chunks: string[] = []
  let at = 0
  for (const h of holes(source)) {
    chunks.push(source.slice(at, h.start))
    at = h.end
  }
  chunks.push(source.slice(at))
  return JSON.stringify(chunks)
}

// A finite, ordered tree stored in a flat arena. Nodes refer to source ranges,
// so rendering a 10,000-level subtree never copies all its ancestors.
interface Term {
  start: number
  end: number
  children: number[]
  slot: boolean
}

interface Parsed {
  text: string
  terms: Term[]
  root: number
}

type Piece = { kind: 'expr' | 'slot' | 'separator'; start: number; end: number; id: number }
interface Frame {
  start: number
  close: string
  parts: Piece[]
}

// Lossless, limited syntax for code fragments. Strings and comments are opaque.
// This is a structural comparison, never a language's semantic equivalence.
function parse(text: string): Parsed {
  const terms: Term[] = []
  const stack: Frame[] = [{ start: 0, close: '', parts: [] }]
  const add = (start: number, end: number, children: number[] = [], slot = false) =>
    terms.push({ start, end, children, slot }) - 1
  const segment = (lo: number, hi: number, pieces: Piece[]) => {
    const start = lo + (text.slice(lo, hi).match(/^[ \t]*/)?.[0].length ?? 0)
    let end = hi
    while (end > start && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--
    if (
      pieces.length === 1 &&
      pieces[0].kind === 'slot' &&
      start === pieces[0].start &&
      end === pieces[0].end
    )
      return pieces[0].id
    return add(
      start,
      end,
      pieces.map((p) => p.id),
    )
  }
  const finish = ({ start, parts }: Frame, end: number) => {
    let pos = start
    let items: Piece[] = []
    const children: number[] = []
    for (const p of parts) {
      if (p.kind === 'separator') {
        children.push(segment(pos, p.start, items))
        pos = p.end
        items = []
      } else items.push(p)
    }
    children.push(segment(pos, end, items))
    const only = terms[children[0]]
    if (children.length === 1 && start === only.start && end === only.end) return children[0]
    return add(start, end, children)
  }
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
  const token =
    /□□|□(?:\{[\p{L}\p{N}_]*\}|[\p{L}\p{N}_]*)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|[()[\]{}]|[,;]|\r\n?|\n|=>|(?<![=!<>])=(?!=)/gu
  for (const m of text.matchAll(token)) {
    const part = m[0]
    const top = stack[stack.length - 1]
    const start = m.index,
      end = start + part.length
    if (part === '□□') continue
    if (part[0] === '□') {
      top.parts.push({ kind: 'slot', start, end, id: add(start, end, [], true) })
    } else if (pairs[part]) {
      stack.push({ start: end, close: pairs[part], parts: [] })
    } else if (part === top.close) {
      const id = finish(top, start)
      stack.pop()
      stack[stack.length - 1].parts.push({ kind: 'expr', start: top.start - 1, end, id })
    } else if (/^(?:[,;]|\r\n?|\n|=>|=)$/.test(part)) {
      top.parts.push({ kind: 'separator', start, end, id: -1 })
    } else if (part.length > 1 && part.includes('□')) {
      for (const h of holes(part)) {
        const lo = start + h.start,
          hi = start + h.end
        top.parts.push({ kind: 'slot', start: lo, end: hi, id: add(lo, hi, [], true) })
      }
    }
  }
  while (stack.length > 1) {
    const part = stack.pop()!
    const id = finish(part, text.length)
    stack[stack.length - 1].parts.push({ kind: 'expr', start: part.start - 1, end: text.length, id })
  }
  const root = finish(stack[0], text.length)
  return { text, terms, root }
}

export interface Conflict {
  offset: number
  otherOffset: number
  left: string
  right: string
}

/** null denotes the one conflict element ⊤. The diagnostics belong to the
 * operation, not to ⊤. Empty text is a valid fragment, distinct from □. */
export type Element = string | null
export interface Combination {
  value: Element
  conflicts: Conflict[]
}

function combine(left: Element, right: Element, join: boolean): Combination {
  if (left === null || right === null) return { value: join ? null : (left ?? right), conflicts: [] }
  if (left === right) return { value: left, conflicts: [] }
  const a = parse(left),
    b = parse(right)
  const pending: Array<[number, number]> = [[a.root, b.root]]
  const conflicts: Conflict[] = []
  const changes: Array<[number, number, string]> = []
  while (pending.length) {
    const [ia, ib] = pending.pop()!
    const x = a.terms[ia],
      y = b.terms[ib]
    if (x.slot || y.slot) {
      if (x.slot !== y.slot && join === x.slot) changes.push([x.start, x.end, right.slice(y.start, y.end)])
      continue
    }
    let compatible = x.children.length === y.children.length
    let px = x.start,
      py = y.start
    for (let i = 0; compatible && i < x.children.length; i++) {
      const cx = a.terms[x.children[i]],
        cy = b.terms[y.children[i]]
      compatible = left.slice(px, cx.start) === right.slice(py, cy.start)
      px = cx.end
      py = cy.end
    }
    if (!compatible || left.slice(px, x.end) !== right.slice(py, y.end)) {
      if (join)
        conflicts.push({
          offset: x.start,
          otherOffset: y.start,
          left: left.slice(x.start, x.end),
          right: right.slice(y.start, y.end),
        })
      else changes.push([x.start, x.end, '□'])
      continue
    }
    for (let i = x.children.length - 1; i >= 0; i--) pending.push([x.children[i], y.children[i]])
  }
  if (conflicts.length) return { value: null, conflicts }
  const output: string[] = []
  let at = 0
  for (const [lo, hi, value] of changes) {
    output.push(left.slice(at, lo), value)
    at = hi
  }
  output.push(left.slice(at))
  return { value: assemble(output), conflicts }
}

export const join = (a: Element, b: Element): Combination => combine(a, b, true)
export const meet = (a: Element, b: Element): Element => combine(a, b, false).value
export const equivalent = (a: Element, b: Element) =>
  a === b || (a !== null && b !== null && shapeKey(a) === shapeKey(b))
export const refines = (base: Element, next: Element) => equivalent(join(base, next).value, next)
