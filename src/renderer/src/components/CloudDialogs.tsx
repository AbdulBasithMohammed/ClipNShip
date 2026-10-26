import { useEffect, useState, type ReactNode } from 'react'
import type { CloudSettings, SharedClip, ShareOptions, ShareProgress } from '@shared/types'
import { formatTime, uid } from '@shared/timeline'
import { useStore } from '../state/project'
import { Icon } from './Icons'
import { Row, Segmented } from './Inspector'

// ---------- shared bits ----------

function Modal(props: { title: string; onClose?: () => void; width?: number; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && props.onClose?.()}>
      <div className="flex max-h-[88vh] flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl" style={{ width: props.width ?? 560 }}>
        <div className="flex items-center justify-between border-b border-ink-700 px-5 py-3">
          <h2 className="text-base font-semibold text-white">{props.title}</h2>
          {props.onClose && (
            <button className="btn-icon" onClick={props.onClose}>
              <Icon name="close" />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div>
        {props.footer && <div className="flex items-center justify-end gap-2 border-t border-ink-700 px-5 py-3">{props.footer}</div>}
      </div>
    </div>
  )
}

const cleanError = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function useCopy(): [string | null, (text: string, key: string) => void] {
  const [copied, setCopied] = useState<string | null>(null)
  return [
    copied,
    (text, key) => {
      window.api.copyText(text)
      setCopied(key)
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500)
    }
  ]
}

export function expiresLabel(iso: string): { text: string; expired: boolean } {
  const ms = new Date(iso).getTime() - Date.now()
  if (ms <= 0) return { text: 'Link expired', expired: true }
  const h = ms / 3_600_000
  return { text: h < 24 ? `Expires in ${Math.max(1, Math.round(h))}h` : `Expires in ${Math.round(h / 24)} day${Math.round(h / 24) === 1 ? '' : 's'}`, expired: false }
}

const fmtSize = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`)

function LinkBox({ clip }: { clip: SharedClip }) {
  const [copied, copy] = useCopy()
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input className="input flex-1 font-mono text-[11px]" readOnly value={clip.pageUrl} onFocus={(e) => e.target.select()} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={() => copy(clip.pageUrl, 'page')}>
          <Icon name={copied === 'page' ? 'check' : 'link'} className="h-4 w-4" /> {copied === 'page' ? 'Copied!' : 'Copy link'}
        </button>
        <button className="btn-tool bg-ink-800" onClick={() => copy(clip.videoUrl, 'video')} title="Direct .mp4 link. Discord also plays this inline.">
          <Icon name={copied === 'video' ? 'check' : 'copy'} /> {copied === 'video' ? 'Copied!' : 'Copy video link'}
        </button>
        <button className="btn-tool bg-ink-800" onClick={() => window.api.openUrl(clip.pageUrl)}>
          <Icon name="external" /> Open in browser
        </button>
      </div>
      <p className="flex items-center gap-1.5 text-[11px] text-ink-400">
        <Icon name="discord" className="h-3.5 w-3.5" /> Paste the link in Discord to get a playable video embed. {expiresLabel(clip.expiresAt).text} (
        {new Date(clip.expiresAt).toLocaleString()}).
      </p>
    </div>
  )
}

// ---------- settings ----------

export function CloudSettingsDialog({ onClose, onSaved }: { onClose: () => void; onSaved?: (s: CloudSettings) => void }) {
  const [s, setS] = useState<CloudSettings | null>(null)
  const [keyId, setKeyId] = useState('')
  const [appKey, setAppKey] = useState('')
  const [days, setDays] = useState(7)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    window.api.cloudSettings().then((x) => {
      setS(x)
      setKeyId(x.keyId)
      setDays(x.defaultExpiryDays)
    })
  }, [])

  const save = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const next = await window.api.saveCloudSettings({ keyId, appKey: appKey || undefined, defaultExpiryDays: days })
      setS(next)
      setAppKey('')
      setMsg({ ok: true, text: `Connected. Clips go to the private bucket "${next.bucketName}".` })
      onSaved?.(next)
    } catch (e) {
      setMsg({ ok: false, text: cleanError(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Cloud settings"
      onClose={onClose}
      footer={
        <>
          <button className="btn-tool" onClick={onClose}>
            Close
          </button>
          <button className="btn-primary" disabled={busy || !keyId} onClick={save}>
            {busy ? 'Connecting…' : 'Save & test'}
          </button>
        </>
      }
    >
      <div className="space-y-3 p-5">
        <p className="text-xs text-ink-400">
          Clips are stored in your own Backblaze B2 account (10 GB free). Create an application key in the Backblaze dashboard under{' '}
          <b className="text-ink-200">Application Keys</b>, then paste both parts here. The key is encrypted with your Windows account.
        </p>
        <Row label="keyID">
          <input className="input flex-1 font-mono" value={keyId} onChange={(e) => setKeyId(e.target.value)} spellCheck={false} placeholder="006…" />
        </Row>
        <Row label="App key">
          <input
            className="input flex-1 font-mono"
            type="password"
            value={appKey}
            onChange={(e) => setAppKey(e.target.value)}
            placeholder={s?.hasKey ? 'Saved (leave blank to keep it)' : 'K006…'}
          />
        </Row>
        <Row label="Links last">
          <Segmented value={days} onChange={setDays} options={[1, 3, 7].map((d) => ({ value: d, label: `${d} day${d > 1 ? 's' : ''}` }))} />
        </Row>
        {s?.bucketName && !msg && <p className="text-[11px] text-ink-400">Bucket: {s.bucketName}</p>}
        {msg && (
          <div className={`flex gap-2 rounded-lg p-3 text-xs ${msg.ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-red-500/10 text-red-300'}`}>
            <Icon name={msg.ok ? 'check' : 'warn'} className="h-4 w-4 flex-none" /> {msg.text}
          </div>
        )}
        <p className="text-[11px] text-ink-400">
          Links are signed and stop working after the time above (B2 allows at most 7 days). Use <b>Renew</b> in My clips to get a fresh link.
        </p>
      </div>
    </Modal>
  )
}

// ---------- share ----------

type SharePhase =
  | { kind: 'loading' }
  | { kind: 'needs-setup' }
  | { kind: 'setup' }
  | { kind: 'running'; jobId: string; progress?: ShareProgress }
  | { kind: 'done'; clip: SharedClip }
  | { kind: 'error'; message: string }

export function ShareDialog(props: { filePath?: string; onClose: () => void; openSettings: () => void; onShared?: () => void }) {
  const project = useStore((s) => s.project)
  const fromFile = !!props.filePath
  const [phase, setPhase] = useState<SharePhase>({ kind: 'loading' })
  const [o, setO] = useState<ShareOptions>({
    title: fromFile ? props.filePath!.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '') : project.name === 'Untitled project' ? '' : project.name,
    expiryDays: 7,
    quality: 'original'
  })

  const check = () =>
    window.api.cloudSettings().then((s) => {
      if (!s.hasKey) setPhase({ kind: 'needs-setup' })
      else {
        setO((x) => ({ ...x, expiryDays: s.defaultExpiryDays }))
        setPhase({ kind: 'setup' })
      }
    })
  useEffect(() => {
    check()
  }, [])

  useEffect(() => {
    if (phase.kind !== 'running') return
    return window.api.onShareProgress((p) => {
      if (p.jobId === phase.jobId) setPhase((old) => (old.kind === 'running' ? { ...old, progress: p } : old))
    })
  }, [phase.kind === 'running' ? phase.jobId : null])

  const start = async () => {
    const jobId = uid('share')
    setPhase({ kind: 'running', jobId })
    const r = await window.api.startShare(jobId, fromFile ? { filePath: props.filePath! } : { project }, {
      ...o,
      title: o.title.trim() || (fromFile ? 'Clip' : project.name)
    })
    if (r.ok) {
      setPhase({ kind: 'done', clip: r.clip })
      props.onShared?.()
    } else if (r.cancelled) setPhase({ kind: 'setup' })
    else setPhase({ kind: 'error', message: r.error })
  }

  const running = phase.kind === 'running'
  return (
    <Modal title={fromFile ? 'Upload & share' : 'Share clip'} onClose={running ? undefined : props.onClose}>
      <div className="p-5">
        {phase.kind === 'loading' && <p className="text-xs text-ink-400">Loading…</p>}
        {phase.kind === 'needs-setup' && (
          <div className="space-y-3 text-sm text-ink-200">
            <p>Connect your Backblaze B2 account to share clips as links.</p>
            <button className="btn-primary" onClick={props.openSettings}>
              <Icon name="gear" className="h-4 w-4" /> Set up Backblaze
            </button>
          </div>
        )}
        {phase.kind === 'setup' && (
          <div className="space-y-4">
            <Row label="Title">
              <input className="input flex-1" value={o.title} autoFocus onChange={(e) => setO({ ...o, title: e.target.value })} placeholder="Name your clip" />
            </Row>
            {!fromFile && (
              <Row label="Quality">
                <Segmented
                  value={o.quality}
                  onChange={(quality) => setO({ ...o, quality })}
                  options={[
                    { value: 'original', label: 'Original quality', title: 'Same quality as your footage (bigger file)' },
                    { value: 'smaller', label: 'Smaller file', title: 'Loads faster, slightly lower quality' }
                  ]}
                />
              </Row>
            )}
            <Row label="Link lasts">
              <Segmented value={o.expiryDays} onChange={(expiryDays) => setO({ ...o, expiryDays })} options={[1, 3, 7].map((d) => ({ value: d, label: `${d} day${d > 1 ? 's' : ''}` }))} />
            </Row>
            <p className="text-[11px] text-ink-400">
              {fromFile ? 'The file is uploaded as-is, with no re-encoding.' : 'The timeline is exported (H.264 MP4, plays everywhere) and uploaded to your Backblaze bucket.'} The link opens a
              player page and embeds in Discord.
            </p>
            <div className="flex justify-end">
              <button className="btn-primary px-5" disabled={!fromFile && !project.clips.length} onClick={start}>
                <Icon name="cloud" className="h-4 w-4" /> {fromFile ? 'Upload' : 'Export & upload'}
              </button>
            </div>
          </div>
        )}
        {phase.kind === 'running' && (
          <div className="space-y-4">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-white">
                {{ export: 'Exporting…', upload: 'Uploading…', finish: 'Creating link…' }[phase.progress?.stage ?? (fromFile ? 'upload' : 'export')]}
              </span>
              <span className="font-mono text-2xl font-semibold tabular-nums text-white">{(phase.progress?.percent ?? 0).toFixed(0)}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-ink-800">
              <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${phase.progress?.percent ?? 0}%` }} />
            </div>
            <div className="flex justify-end">
              <button className="btn-tool" onClick={() => window.api.cancelShare(phase.jobId)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {phase.kind === 'done' && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <img src={phase.clip.thumbUrl} className="h-16 w-28 flex-none rounded-md bg-black object-cover" />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-white">{phase.clip.title}</div>
                <div className="text-xs text-ink-400">
                  {formatTime(phase.clip.duration)} · {phase.clip.width}×{phase.clip.height} · {fmtSize(phase.clip.size)}
                </div>
              </div>
            </div>
            <LinkBox clip={phase.clip} />
            <div className="flex justify-end">
              <button className="btn-primary" onClick={props.onClose}>
                Done
              </button>
            </div>
          </div>
        )}
        {phase.kind === 'error' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm text-red-400">
              <Icon name="warn" /> Sharing failed
            </div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded bg-ink-950 p-3 text-[11px] text-ink-200">{phase.message}</pre>
            <button className="btn-tool" onClick={() => setPhase({ kind: 'setup' })}>
              Back
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}

// ---------- my clips ----------

export function ClipsDialog(props: { onClose: () => void; openSettings: () => void; uploadFile: (path: string) => void; refreshKey: number }) {
  const [clips, setClips] = useState<SharedClip[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, copy] = useCopy()

  const load = async () => {
    setError(null)
    try {
      const s = await window.api.cloudSettings()
      if (!s.hasKey) return setError('setup')
      setClips(await window.api.listClips())
    } catch (e) {
      setError(cleanError(e))
    }
  }
  useEffect(() => {
    load()
  }, [props.refreshKey])

  const renew = async (c: SharedClip) => {
    setBusy(c.id)
    try {
      const next = await window.api.renewClip(c.id, 7)
      setClips((list) => list?.map((x) => (x.id === c.id ? { ...next, thumbUrl: x.thumbUrl } : x)) ?? null)
      copy(next.pageUrl, `page-${c.id}`)
    } catch (e) {
      useStore.getState().pushError(`Couldn't renew: ${cleanError(e)}`)
    } finally {
      setBusy(null)
    }
  }
  const remove = async (c: SharedClip) => {
    if (!confirm(`Delete "${c.title}" from your Backblaze bucket? Anyone with the link will lose access.`)) return
    setBusy(c.id)
    try {
      await window.api.deleteClip(c.id)
      setClips((list) => list?.filter((x) => x.id !== c.id) ?? null)
    } catch (e) {
      useStore.getState().pushError(`Couldn't delete: ${cleanError(e)}`)
    } finally {
      setBusy(null)
    }
  }
  const upload = async () => {
    const p = await window.api.pickShareFile()
    if (p) props.uploadFile(p)
  }

  return (
    <Modal
      title="My clips"
      width={760}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn-tool mr-auto" onClick={props.openSettings}>
            <Icon name="gear" /> Cloud settings
          </button>
          <button className="btn-tool" onClick={load}>
            <Icon name="refresh" /> Refresh
          </button>
          <button className="btn-primary" disabled={error === 'setup'} onClick={upload}>
            <Icon name="cloud" className="h-4 w-4" /> Upload a video…
          </button>
        </>
      }
    >
      <div className="min-h-[200px] p-4">
        {error === 'setup' ? (
          <div className="space-y-3 p-4 text-sm text-ink-200">
            <p>Connect your Backblaze B2 account to share clips as links.</p>
            <button className="btn-primary" onClick={props.openSettings}>
              <Icon name="gear" className="h-4 w-4" /> Set up Backblaze
            </button>
          </div>
        ) : error ? (
          <div className="flex gap-2 rounded-lg bg-red-500/10 p-3 text-xs text-red-300">
            <Icon name="warn" className="h-4 w-4 flex-none" /> {error}
          </div>
        ) : !clips ? (
          <p className="animate-pulse p-4 text-xs text-ink-400">Loading your clips…</p>
        ) : !clips.length ? (
          <p className="p-8 text-center text-sm text-ink-400">No shared clips yet. Use Share in the top bar, or upload a video file.</p>
        ) : (
          <div className="space-y-2">
            {clips.map((c) => {
              const exp = expiresLabel(c.expiresAt)
              return (
                <div key={c.id} className={`flex items-center gap-3 rounded-lg bg-ink-800 p-2 ring-1 ring-ink-700 ${busy === c.id ? 'opacity-50' : ''}`}>
                  <img src={c.thumbUrl} className="h-14 w-24 flex-none rounded bg-black object-cover" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-white">{c.title}</div>
                    <div className="text-[11px] text-ink-400">
                      {new Date(c.createdAt).toLocaleDateString()} · {formatTime(c.duration)} · {c.height}p · {fmtSize(c.size)}
                    </div>
                    <div className={`text-[11px] ${exp.expired ? 'text-red-400' : 'text-emerald-400'}`}>{exp.text}</div>
                  </div>
                  <div className="flex flex-none gap-1">
                    <button className="btn-tool" disabled={exp.expired} onClick={() => copy(c.pageUrl, `page-${c.id}`)} title="Copy share link">
                      <Icon name={copied === `page-${c.id}` ? 'check' : 'link'} /> {copied === `page-${c.id}` ? 'Copied' : 'Copy'}
                    </button>
                    <button className="btn-icon" disabled={exp.expired} onClick={() => window.api.openUrl(c.pageUrl)} title="Open in browser">
                      <Icon name="external" />
                    </button>
                    <button className="btn-icon" disabled={busy === c.id} onClick={() => renew(c)} title="New 7-day link (copied to clipboard)">
                      <Icon name="refresh" />
                    </button>
                    <button className="btn-icon hover:text-red-400" disabled={busy === c.id} onClick={() => remove(c)} title="Delete">
                      <Icon name="trash" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
