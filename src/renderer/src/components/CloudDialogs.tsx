import { useEffect, useState } from 'react'
import type { CloudSettings, SharedClip, ShareOptions, ShareProgress } from '@shared/types'
import { formatTime, uid } from '@shared/timeline'
import { useStore } from '../state/project'
import { Icon } from './Icons'
import { Row, Segmented } from './Inspector'
import { Callout, JobProgress, Modal } from './ui'

export { Modal }

// ---------- shared bits ----------

export const cleanError = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function useCopy(): [string | null, (text: string, key: string) => void] {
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

export const fmtSize = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`)

export function LinkBox({ clip }: { clip: SharedClip }) {
  const [copied, copy] = useCopy()
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1 rounded-lg border border-base-700 bg-base-950 p-1 pl-3">
        <Icon name="link" className="h-3.5 w-3.5 flex-none text-fg-500" />
        <input className="min-w-0 flex-1 bg-transparent px-1 font-mono text-xs text-fg-200 focus:outline-none" style={{ userSelect: 'text' }} readOnly value={clip.pageUrl} onFocus={(e) => e.target.select()} />
        <button className="btn-primary h-7" onClick={() => copy(clip.pageUrl, 'page')}>
          <Icon name={copied === 'page' ? 'check' : 'copy'} className="h-3.5 w-3.5" strokeWidth={2} /> {copied === 'page' ? 'Copied' : 'Copy link'}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <button className="btn-ghost btn-sm" onClick={() => copy(clip.videoUrl, 'video')} title="Direct .mp4 link. Discord also plays this inline.">
          <Icon name={copied === 'video' ? 'check' : 'film'} className="h-3.5 w-3.5" /> {copied === 'video' ? 'Copied' : 'Copy video file link'}
        </button>
        <button className="btn-ghost btn-sm" onClick={() => window.api.openUrl(clip.pageUrl)}>
          <Icon name="external" className="h-3.5 w-3.5" /> Open in browser
        </button>
        <div className="flex-1" />
        <span className="meta" title={new Date(clip.expiresAt).toLocaleString()}>
          {expiresLabel(clip.expiresAt).text}
        </span>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-fg-500">
        <Icon name="discord" className="h-3.5 w-3.5" /> Paste the link in Discord for a playable embed.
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
      title="Cloud sharing"
      subtitle="Backblaze B2 · your own private bucket"
      onClose={onClose}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            Close
          </button>
          <button className="btn-primary" disabled={busy || !keyId} onClick={save}>
            {busy ? 'Connecting…' : 'Save & test connection'}
          </button>
        </>
      }
    >
      <div className="space-y-4 px-5 pb-5">
        <p className="text-sm text-fg-500">
          Clips are stored in your own Backblaze B2 account (10 GB free). Create an application key in the Backblaze dashboard under{' '}
          <span className="text-fg-200">Application Keys</span>, then paste both parts here. The key is encrypted with your Windows account.
        </p>
        <div className="space-y-2.5 rounded-lg border border-base-line bg-base-950/50 p-3.5">
          <Row label="Key ID">
            <input className="input flex-1 font-mono text-xs" value={keyId} onChange={(e) => setKeyId(e.target.value)} spellCheck={false} placeholder="006…" />
          </Row>
          <Row label="App key">
            <input
              className="input flex-1 font-mono text-xs"
              type="password"
              value={appKey}
              onChange={(e) => setAppKey(e.target.value)}
              placeholder={s?.hasKey ? 'Saved — leave blank to keep it' : 'K006…'}
            />
          </Row>
          <Row label="Links last">
            <Segmented value={days} onChange={setDays} options={[1, 3, 7].map((d) => ({ value: d, label: `${d} day${d > 1 ? 's' : ''}` }))} />
          </Row>
        </div>
        {s?.bucketName && !msg && (
          <div className="meta flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-acid" /> Connected <span className="text-fg-600">/</span> bucket {s.bucketName}
          </div>
        )}
        {msg && <Callout tone={msg.ok ? 'ok' : 'error'}>{msg.text}</Callout>}
        <p className="text-xs text-fg-500">
          Links are signed and stop working after the time above (B2 allows at most 7 days). Use <span className="text-fg-200">Renew</span> on the Clips page for a fresh link.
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

export function ShareDialog(props: {
  filePath?: string
  onClose: () => void
  openSettings: () => void
  onShared?: () => void
  /** Shown after sharing: go to the clips dashboard. */
  onBackToClips?: () => void
}) {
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
    <Modal
      title={fromFile ? 'Upload & share' : 'Share clip'}
      subtitle={fromFile ? props.filePath!.split(/[\\/]/).pop() : 'Render your edit and get a link'}
      onClose={running ? undefined : props.onClose}
    >
      <div className="px-5 pb-5">
        {phase.kind === 'loading' && <div className="h-24 animate-pulse rounded-lg bg-base-850" />}
        {phase.kind === 'needs-setup' && (
          <div className="space-y-4">
            <p className="text-sm text-fg-300">Connect your Backblaze B2 account to share clips as links.</p>
            <button className="btn-primary" onClick={props.openSettings}>
              Connect Backblaze
            </button>
          </div>
        )}
        {phase.kind === 'setup' && (
          <div className="space-y-4">
            <div className="space-y-2.5">
              <Row label="Title">
                <input className="input flex-1" value={o.title} autoFocus onChange={(e) => setO({ ...o, title: e.target.value })} placeholder="Name your clip" />
              </Row>
              {!fromFile && (
                <Row label="Quality">
                  <Segmented
                    value={o.quality}
                    onChange={(quality) => setO({ ...o, quality })}
                    options={[
                      { value: 'original', label: 'Original', title: 'Same quality as your footage (bigger file)' },
                      { value: 'smaller', label: 'Smaller file', title: 'Loads faster, slightly lower quality' }
                    ]}
                  />
                </Row>
              )}
              <Row label="Link lasts">
                <Segmented value={o.expiryDays} onChange={(expiryDays) => setO({ ...o, expiryDays })} options={[1, 3, 7].map((d) => ({ value: d, label: `${d} day${d > 1 ? 's' : ''}` }))} />
              </Row>
            </div>
            <Callout tone="info">
              {fromFile
                ? 'The file is uploaded as-is, with no re-encoding.'
                : 'Your edit is rendered as H.264 MP4 (plays everywhere) and uploaded straight to your bucket. Nothing is saved to your PC.'}{' '}
              The link opens a player page and embeds in Discord.
            </Callout>
            <div className="flex justify-end gap-2 pt-1">
              <button className="btn-ghost" onClick={props.onClose}>
                Cancel
              </button>
              <button className="btn-primary px-4" disabled={!fromFile && !project.clips.length} onClick={start}>
                <Icon name="cloud" strokeWidth={2} /> {fromFile ? 'Upload' : 'Render & upload'}
              </button>
            </div>
          </div>
        )}
        {phase.kind === 'running' && (
          <div className="space-y-5 pt-1">
            <JobProgress
              label={{ export: 'Rendering your edit…', upload: 'Uploading…', finish: 'Creating link…' }[phase.progress?.stage ?? (fromFile ? 'upload' : 'export')]}
              percent={Math.round(phase.progress?.percent ?? 0)}
              left={fromFile ? 'Upload' : 'Render → upload → link'}
            />
            <div className="flex justify-end">
              <button className="btn-secondary" onClick={() => window.api.cancelShare(phase.jobId)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {phase.kind === 'done' && (
          <div className="space-y-4">
            <div className="flex items-center gap-3.5 rounded-lg border border-base-line bg-base-950/50 p-2.5">
              <img src={phase.clip.thumbUrl} className="h-14 w-24 flex-none rounded-[5px] bg-black object-cover" />
              <div className="min-w-0">
                <div className="meta mb-0.5 flex items-center gap-1.5 !text-acid">
                  <Icon name="check" className="h-3 w-3" strokeWidth={2.5} /> Shared
                </div>
                <div className="truncate text-[13.5px] font-medium text-fg-100">{phase.clip.title}</div>
                <div className="meta mt-0.5">
                  {formatTime(phase.clip.duration)} <span className="text-fg-600">/</span> {phase.clip.width}×{phase.clip.height} <span className="text-fg-600">/</span> {fmtSize(phase.clip.size)}
                </div>
              </div>
            </div>
            <LinkBox clip={phase.clip} />
            <div className="flex justify-end gap-2 border-t border-base-line pt-4">
              {props.onBackToClips && !fromFile ? (
                <>
                  <button className="btn-ghost" onClick={props.onClose}>
                    Keep editing
                  </button>
                  <button className="btn-secondary" onClick={props.onBackToClips}>
                    Go to clips
                  </button>
                </>
              ) : (
                <button className="btn-secondary" onClick={props.onClose}>
                  Done
                </button>
              )}
            </div>
          </div>
        )}
        {phase.kind === 'error' && (
          <div className="space-y-3">
            <Callout tone="error">
              <div className="font-medium text-fg-100">Sharing failed</div>
            </Callout>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-base-line bg-base-975 p-3 font-mono text-2xs text-fg-300" style={{ userSelect: 'text' }}>
              {phase.message}
            </pre>
            <button className="btn-secondary" onClick={() => setPhase({ kind: 'setup' })}>
              Back
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
