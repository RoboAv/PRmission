/** A finite, explicit transition system. No evaluation of arbitrary user expressions. */
export type Model = {
  states: string[]
  start: string
  goals: string[]
  forbidden: string[]
  transitions: { from: string; to: string; action: string; when: Record<string, string> }[]
  variables: Record<string, string[]>
  selection: Record<string, string>
  exclude: Record<string, string>[]
}
export type Verdict = 'passed' | 'failed' | 'unknown'
export type Analysis = {
  status: Verdict
  reasons: string[]
  path: string[]
  seen: number
  solutions: Record<string, string>[]
  complete: boolean
}
export const emptyModel = (): Model => ({
  states: [],
  start: '',
  goals: [],
  forbidden: [],
  transitions: [],
  variables: {},
  selection: {},
  exclude: [],
})
const record = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const matches = (s: Record<string, string>, constraint: Record<string, string>) =>
  Object.entries(constraint).every(([key, val]) => Object.hasOwn(s, key) && s[key] === val)
export function analyse(m: Model, limit = 40000): Analysis {
  const result: Analysis = {
    status: 'unknown',
    reasons: [],
    path: [],
    seen: 0,
    solutions: [],
    complete: false,
  }
  const error = (why: string, status: Verdict = 'failed') => ({ ...result, status, reasons: [why] })
  const list = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim()) && new Set(v).size === v.length
  if (
    !record(m) ||
    !list(m.states) ||
    !list(m.goals) ||
    !list(m.forbidden) ||
    !Array.isArray(m.transitions) ||
    !Array.isArray(m.exclude) ||
    !record(m.variables) ||
    !record(m.selection)
  )
    return error('Проверьте формат конечной модели и повторяющиеся значения.')
  if (!m.states.length) return error('Укажите состояния и переходы модели.', 'unknown')
  const states = new Set(m.states)
  if (
    !states.has(m.start) ||
    !m.goals.every((g) => states.has(g)) ||
    !m.forbidden.every((g) => states.has(g))
  )
    return error('Начало, цель или запрет ссылаются на неизвестное состояние.')
  if (!m.goals.length && !m.forbidden.length)
    return error('Не задано ни цели, ни запрещённого состояния.', 'unknown')
  const vars = Object.keys(m.variables)
  if (vars.some((k) => !k.trim() || !list(m.variables[k]) || !m.variables[k].length))
    return error('Задайте непустые конечные области значений.')
  const valid = (obj: unknown) =>
    record(obj) &&
    Object.entries(obj).every(
      ([k, v]) => Object.hasOwn(m.variables, k) && typeof v === 'string' && m.variables[k].includes(v),
    )
  if (!valid(m.selection) || m.exclude.some((x) => !valid(x)))
    return error('Условие содержит неизвестный параметр или значение.')
  const adj = new Map<string, Model['transitions']>()
  for (const edge of m.transitions) {
    if (
      !edge ||
      !states.has(edge.from) ||
      !states.has(edge.to) ||
      typeof edge.action !== 'string' ||
      !edge.action.trim() ||
      !valid(edge.when)
    )
      return error('Проверьте состояние, действие и условие каждого перехода.')
    if (!adj.has(edge.from)) adj.set(edge.from, [])
    adj.get(edge.from)!.push(edge)
  }
  const goals = new Set(m.goals),
    bad = new Set(m.forbidden)
  let budget = limit
  function explore(v: Record<string, string>) {
    if (m.exclude.some((c) => matches(v, c)))
      return { ok: false, seen: 0, path: [], why: 'Выбор нарушает ограничение совместимости.' }
    const prev = new Map<string, Model['transitions'][number]>()
    const q = [m.start]
    let reached = goals.size === 0
    for (let i = 0; i < q.length; i++) {
      if (--budget < 0) return
      const cur = q[i]
      if (bad.has(cur)) {
        const path: string[] = []
        for (let k = cur; k !== m.start;) {
          const e = prev.get(k)!
          path.push(e.action + ' → ' + k)
          k = e.from
        }
        return {
          ok: false,
          path: [m.start, ...path.reverse()],
          seen: q.length,
          why: 'Достижимо запрещённое состояние «' + cur + '».',
        }
      }
      if (goals.has(cur)) reached = true
      for (const t of adj.get(cur) || []) {
        if (--budget < 0) return
        if (t.to !== m.start && !prev.has(t.to) && matches(v, t.when)) {
          q.push(t.to)
          prev.set(t.to, t)
        }
      }
    }
    return {
      ok: reached,
      path: [],
      seen: q.length,
      why: reached ? 'В модели нет пути к нарушению. Цель достижима.' : 'Ни одна цель не достижима.',
    }
  }
  const selected = vars.every((k) => Object.hasOwn(m.selection, k))
  const current = selected ? explore(m.selection) : undefined
  if (current) {
    result.seen = current.seen
    result.path = current.path
    result.status = current.ok ? 'passed' : 'failed'
    result.reasons.push(current.why)
  } else result.reasons.push(selected ? 'Превышен лимит поиска.' : 'Выберите значения всех параметров плана.')
  const count = vars.reduce((n, k) => n * m.variables[k].length, 1)
  let i = 0
  for (; i < count && budget > 0; i++) {
    budget--
    let n = i
    const v: Record<string, string> = Object.create(null)
    for (const k of vars) {
      const dom = m.variables[k]
      v[k] = dom[n % dom.length]
      n = Math.floor(n / dom.length)
    }
    const a = explore(v)
    if (!a) break
    if (a.ok && result.solutions.length < 100) result.solutions.push({ ...v })
  }
  result.complete = i === count
  if (!result.complete) result.reasons.push('Список альтернатив неполный. Достигнут лимит перебора.')
  else if (!result.solutions.length) {
    result.status = 'failed'
    result.reasons.push('В этой модели допустимых полных вариантов нет.')
  }
  return result
}
export function paymentModel(windowHours: 1 | 24): Model {
  const safe = 'Не более одного списания',
    bad = 'Повторное списание · n = 2',
    start = 'Ответ потерян'
  const read = 'Одно чтение статуса',
    pending = 'pending · ручная сверка'
  return {
    states: [start, 'Уже списано', 'Не списано', read, pending, safe, bad],
    start,
    goals: [safe, pending],
    forbidden: [bad],
    variables: { срок: ['1', '24'], действие: ['key', 'status'] },
    selection: { срок: '24', действие: 'key' },
    exclude: [{ срок: '1', действие: 'status' }],
    transitions: [
      { from: start, to: 'Уже списано', action: 'Первый вызов выполнен', when: {} },
      { from: start, to: 'Не списано', action: 'Первый вызов не выполнен', when: {} },
      { from: read, to: safe, action: 'Получен paid', when: {} },
      { from: read, to: pending, action: 'Получен unknown', when: {} },
      ...['Уже списано', 'Не списано'].flatMap((from) => [
        { from, to: read, action: 'Прочитать статус через 24 ч', when: { действие: 'status' } },
        { from, to: safe, action: 'Повтор с ключом через 0,5 ч', when: { действие: 'key' } },
        ...[1, 24].map((t) => ({
          from,
          to: from === 'Уже списано' && t > windowHours ? bad : safe,
          action: 'Повтор через ' + t + ' ч при гарантии ' + windowHours + ' ч',
          when: { действие: 'key', срок: String(t) },
        })),
      ]),
    ],
  } as Model
}
export function csvModel(): Model {
  return {
    states: ['Таблица', 'Выбрана страница', 'CSV', 'Лишние строки'],
    start: 'Таблица',
    goals: ['CSV'],
    forbidden: ['Лишние строки'],
    variables: { выборка: ['Страница', 'Все строки'] },
    selection: { выборка: 'Страница' },
    exclude: [],
    transitions: [
      {
        from: 'Таблица',
        to: 'Выбрана страница',
        action: 'Выбрать видимые строки',
        when: { выборка: 'Страница' },
      },
      { from: 'Выбрана страница', to: 'CSV', action: 'Записать в CSV', when: {} },
      {
        from: 'Таблица',
        to: 'Лишние строки',
        action: 'Выгрузить весь список',
        when: { выборка: 'Все строки' },
      },
    ],
  }
}
