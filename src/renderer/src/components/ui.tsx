import { useEffect, useState, type ReactNode } from 'react'
import { Icon, LogoMark } from './Icons'

/** Logo mark + "ClipNShip" word. */
export function Wordmark({ size = 22 }: { size?: number }) {
  return (
    <div className="flex items-center gap-2">
      <LogoMark size={size} />
      <span className="text-[14px] font-semibold tracking-[-0.02em] text-fg-100">
        Clip<span className="text-fg-500">N</span>Ship
      </span>
    </div>
  )
}

/**
 * Viewfinder corner brackets, the app's recurring motif (empty preview, drop zones, selection).
 * Fills its positioned parent.
 */
export function Corners({ inset = 0, len = 14, weight = 1.5, className = 'text-acid' }: { inset?: number; len?: number; weight?: number; className?: string }) {
  const s = { width: len, height: len, borderColor: 'currentColor' } as const
  const b = `${weight}px`
  return (
    <div className={`pointer-events-none absolute ${className}`} style={{ inset }} aria-hidden>
      <span className="absolute left-0 top-0" style={{ ...s, borderLeftWidth: b, borderTopWidth: b, borderTopLeftRadius: 3 }} />
      <span className="absolute right-0 top-0" style={{ ...s, borderRightWidth: b, borderTopWidth: b, borderTopRightRadius: 3 }} />
      <span className="absolute bottom-0 left-0" style={{ ...s, borderLeftWidth: b, borderBottomWidth: b, borderBottomLeftRadius: 3 }} />
      <span className="absolute bottom-0 right-0" style={{ ...s, borderRightWidth: b, borderBottomWidth: b, borderBottomRightRadius: 3 }} />
    </div>
  )
}

export function Modal(props: { title: string; subtitle?: ReactNode; onClose?: () => void; width?: number; children: ReactNode; footer?: ReactNode }) {
  const { onClose } = props
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-base-975/75"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose?.()}
    >
      <div role="dialog"
        aria-modal="true"
        className="flex max-h-[88vh] animate-pop-in flex-col overflow-hidden rounded-xl border border-base-700 bg-base-900 shadow-pop" style={{ width: props.width ?? 540 }}>
        <div className="flex items-start gap-3 px-5 pb-3 pt-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-fg-100">{props.title}</h2>
            {props.subtitle && <div className="mt-0.5 truncate text-xs text-fg-500">{props.subtitle}</div>}
          </div>
          {props.onClose && (
            <button className="btn-icon btn-sm -mr-1.5 -mt-0.5" onClick={props.onClose} title="Close (Esc)">
              <Icon name="close" />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div>
        {props.footer && <div className="flex items-center justify-end gap-2 border-t border-base-line bg-base-950/60 px-5 py-3">{props.footer}</div>}
      </div>
    </div>
  )
}

export function Toggle({ checked, onChange, label, title }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; title?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} title={title} className="group inline-flex items-center gap-2 text-sm text-fg-300 hover:text-fg-100" onClick={() => onChange(!checked)}>
      <span className={`relative h-4 w-7 flex-none rounded-full transition-colors ${checked ? 'bg-acid' : 'bg-base-700 group-hover:bg-base-600'}`}>
        <span className={`absolute top-0.5 h-3 w-3 rounded-full transition-all ${checked ? 'left-[14px] bg-acid-ink' : 'left-0.5 bg-fg-300'}`} />
      </span>
      {label}
    </button>
  )
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="relative h-1 overflow-hidden rounded-full bg-base-750">
      <div className="absolute inset-y-0 left-0 rounded-full bg-acid transition-[width] duration-300" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

const TONES = {
  ok: { box: 'border-acid/25 bg-acid/[0.06] text-fg-200', icon: 'text-acid', name: 'check' },
  info: { box: 'border-base-700 bg-base-850 text-fg-300', icon: 'text-fg-500', name: 'info' },
  warn: { box: 'border-warn/25 bg-warn/[0.06] text-fg-200', icon: 'text-warn', name: 'warn' },
  error: { box: 'border-danger/30 bg-danger/[0.07] text-fg-200', icon: 'text-danger', name: 'warn' }
} as const

export function Callout({ tone, children, icon }: { tone: keyof typeof TONES; children: ReactNode; icon?: string }) {
  const t = TONES[tone]
  return (
    <div className={`flex gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-[18px] ${t.box}`}>
      <span className={`mt-px ${t.icon}`}>
        <Icon name={icon ?? t.name} className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Big mono percentage + stage label + bar, used by export and share. */
export function JobProgress({ label, percent, left, right }: { label: string; percent: number; left?: ReactNode; right?: ReactNode }) {
  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="meta mb-1">Status</div>
          <div className="text-sm text-fg-100">{label}</div>
        </div>
        <div className="font-mono text-[32px] font-medium leading-none tracking-[-0.03em] text-fg-100 tabular-nums">
          {percent.toFixed(percent < 100 && percent % 1 ? 1 : 0)}
          <span className="text-fg-600">%</span>
        </div>
      </div>
      <Progress value={percent} />
      <div className="flex justify-between font-mono text-2xs uppercase tracking-[0.04em] text-fg-500">
        <span>{left}</span>
        <span>{right}</span>
      </div>
    </div>
  )
}

/**
 * The window's top bar. The OS draws min / max / close over its right 140px
 * (titleBarOverlay in src/main/index.ts), so content stops short of that.
 */
export function TitleBar({ children }: { children: ReactNode }) {
  return <header className="drag flex h-10 flex-none items-center gap-1 bg-base-950 pl-2 pr-[148px]">{children}</header>
}

// ---------- confirm dialog ----------

type ConfirmRequest = { title: string; message?: ReactNode; confirmLabel?: string; danger?: boolean; resolve: (ok: boolean) => void }
let pushConfirm: ((r: ConfirmRequest) => void) | null = null

/** In-app replacement for window.confirm(). Needs <ConfirmHost /> mounted once (App does). */
export function ask(opts: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    if (!pushConfirm) return resolve(window.confirm(opts.title))
    pushConfirm({ ...opts, resolve })
  })
}

export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmRequest | null>(null)
  useEffect(() => {
    pushConfirm = (r) =>
      setReq((old) => {
        old?.resolve(false)
        return r
      })
    return () => {
      pushConfirm = null
    }
  }, [])
  if (!req) return null
  const done = (ok: boolean) => {
    req.resolve(ok)
    setReq(null)
  }
  return (
    <Modal
      title={req.title}
      width={420}
      onClose={() => done(false)}
      footer={
        <>
          <button className="btn-ghost" onClick={() => done(false)}>
            Cancel
          </button>
          <button
            autoFocus
            className={req.danger ? 'btn border border-danger/40 bg-danger/90 text-black hover:bg-danger' : 'btn-primary'}
            onClick={() => done(true)}
          >
            {req.confirmLabel ?? 'OK'}
          </button>
        </>
      }
    >
      {req.message && <div className="px-5 pb-5 text-sm text-fg-300">{req.message}</div>}
    </Modal>
  )
}
