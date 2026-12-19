import { useEffect, useRef } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Values } from './format.ts'

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close()
      }}
    >
      <div className="sheet">
        <header>
          <h2>{title}</h2>
          <button type="button" className="quiet" onClick={() => ref.current?.close()} aria-label="Close">
            ✕
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

/** A form that hands over its fields as text. Field names match the record they fill. */
export function Form({
  onSave,
  save = 'Save',
  onDelete,
  children,
}: {
  onSave: (values: Values) => void
  save?: string
  onDelete?: () => void
  children: ReactNode
}) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    onSave(Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v).trim()])))
  }
  return (
    <form onSubmit={submit}>
      <div className="fields">{children}</div>
      <footer>
        <button className="main">{save}</button>
        {onDelete && (
          <button type="button" className="danger" onClick={onDelete}>
            Delete
          </button>
        )}
      </footer>
    </form>
  )
}

type Input = { label: string; name: string; value?: string | number | null; required?: boolean; hint?: string; wide?: boolean }

export function Text({ label, hint, wide, value, list, ...rest }: Input & { list?: string[] }) {
  const id = `list-${rest.name}`
  return (
    <label className={wide ? 'wide' : ''}>
      <span>{label}</span>
      <input type="text" autoComplete="off" defaultValue={value ?? ''} list={list ? id : undefined} {...rest} />
      {list && (
        <datalist id={id}>
          {list.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function Day({
  label,
  hint,
  wide,
  value,
  max,
  onChange,
  ...rest
}: Input & { max?: string; onChange?: (v: string) => void }) {
  return (
    <label className={wide ? 'wide' : ''}>
      <span>{label}</span>
      <input type="date" defaultValue={value ?? ''} max={max} onChange={(e) => onChange?.(e.target.value)} {...rest} />
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function Num({
  label,
  hint,
  wide,
  value,
  step = 1,
  min = 0,
  max,
  ...rest
}: Input & { step?: number | 'any'; min?: number; max?: number }) {
  return (
    <label className={wide ? 'wide' : ''}>
      <span>{label}</span>
      <input type="number" inputMode="decimal" defaultValue={value ?? ''} step={step} min={min} max={max} {...rest} />
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function Pick({
  label,
  hint,
  wide,
  value,
  options,
  onChange,
  ...rest
}: Input & { options: readonly (string | { value: string; label: string })[]; onChange?: (v: string) => void }) {
  return (
    <label className={wide ? 'wide' : ''}>
      <span>{label}</span>
      <select defaultValue={value ?? undefined} onChange={(e) => onChange?.(e.target.value)} {...rest}>
        {options.map((o) =>
          typeof o === 'string' ? (
            <option key={o}>{o}</option>
          ) : (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ),
        )}
      </select>
      {hint && <small>{hint}</small>}
    </label>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>
export const Stat = ({ value, label, tone = '' }: { value: ReactNode; label: string; tone?: string }) => (
  <div className={`stat ${tone}`}>
    <b>{value}</b>
    <span>{label}</span>
  </div>
)
export function Panel({
  title,
  note,
  action,
  children,
}: {
  title: string
  note?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="panel">
      <header>
        <div>
          <h2>{title}</h2>
          {note && <p>{note}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}
/** On a phone each row becomes a card, with the column name beside each value. */
export function Table({
  head,
  rows,
  empty,
}: {
  head: string[]
  rows: { key: string; cells: ReactNode[]; onOpen?: () => void }[]
  empty: string
}) {
  if (!rows.length) return <Empty>{empty}</Empty>
  return (
    <table>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.key}
            className={r.onOpen ? 'open' : ''}
            onClick={(e) => {
              if (!(e.target as HTMLElement).closest('button')) r.onOpen?.()
            }}
          >
            {r.cells.map((c, i) => (
              <td key={head[i]} data-label={head[i]}>
                {i === 0 && r.onOpen ? (
                  <button className="link" onClick={r.onOpen}>
                    {c}
                  </button>
                ) : (
                  c
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
