import { useState, type ReactNode } from 'react'
import { Check, CircleHelp, CircleX, X } from 'lucide-react'
import type { Project, Route } from './domain'
import type { Verdict } from './model'
export type Screen = {
  p: Project
  act: (action: string, data?: unknown, route?: Route) => Promise<boolean>
  go: (page: string, file?: string) => void
  notify: (s: string) => void
}
export const stamp = (s: string) =>
  new Date(s).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const errorText = (e: unknown) =>
  String(e).replace(/^Error: (?:Error invoking remote method '[^']+': )?(?:Error: )?/, '')
export const short = (s: string, n = 100) => (s.length > n ? s.slice(0, n) + '…' : s)
export function Flag({ value, children }: { value: Verdict | 'neutral'; children?: ReactNode }) {
  const Icon = value === 'passed' ? Check : value === 'failed' ? CircleX : CircleHelp
  return (
    <span className={'flag ' + value}>
      <Icon size={14} />
      {children ||
        { passed: 'Пройдено', unknown: 'Не установлено', failed: 'Нарушение', neutral: 'Черновик' }[value]}
    </span>
  )
}
export function Heading({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children?: ReactNode
}) {
  return (
    <div className="row spread">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="row">{children}</div>
    </div>
  )
}
export function Notices({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <div className="notice warn">
      {items.map((msg, i) => (
        <div key={i}>{msg}</div>
      ))}
    </div>
  )
}
export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="modal stack" role="dialog" aria-label={title}>
        <div className="row spread">
          <h2>{title}</h2>
          <button title="Закрыть" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
export function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  const [open, set] = useState(false)
  return (
    <details onToggle={(e) => set(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && children}
    </details>
  )
}
export function Json({ value }: { value: unknown }) {
  return <pre className="source">{JSON.stringify(value, null, 2)}</pre>
}
export function Input({
  label,
  value,
  on,
  area = false,
  hint = '',
  placeholder = '',
  code = false,
}: {
  label: string
  value: string
  on: (s: string) => void
  area?: boolean
  hint?: string
  placeholder?: string
  code?: boolean
}) {
  return (
    <label className="field">
      {label}
      {area ? (
        <textarea
          className={code ? 'mono' : ''}
          value={value}
          onChange={(e) => on(e.target.value)}
          placeholder={placeholder}
        />
      ) : (
        <input value={value} onChange={(e) => on(e.target.value)} placeholder={placeholder} />
      )}
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function Toggle({ label, value, on }: { label: ReactNode; value: boolean; on: (b: boolean) => void }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={value} onChange={(e) => on(e.target.checked)} />
      {label}
    </label>
  )
}
