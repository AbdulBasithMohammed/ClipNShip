import { useEffect, useRef, useState } from 'react'
import type { DiscordChannel, UploadProgress, UploadRequest, UploadResult, YouTubePrivacy } from '@shared/types'
import { uid } from '@shared/timeline'
import { useStore } from '../state/project'
import { cleanError, useConnections, useCopy } from '../lib/ship'
import { YouTubeAccount } from './Connections'
import { Icon, YouTubeMark } from './Icons'
import { Row, Section, Segmented } from './Inspector'
import { Callout, JobProgress, Modal } from './ui'

const STORAGE_KEY = 'clipnship.upload.v1'
type Saved = { privacy: YouTubePrivacy; categoryId: string; discordChannelIds: string[]; discordMessage: string }
const DEFAULTS: Saved = { privacy: 'unlisted', categoryId: '20', discordChannelIds: [], discordMessage: '' }
const loadSaved = (): Saved => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

const CATEGORIES = [
  { value: '20', label: 'Gaming' },
  { value: '22', label: 'People & Blogs' },
  { value: '24', label: 'Entertainment' },
  { value: '17', label: 'Sports' },
  { value: '10', label: 'Music' }
]

const STAGES: Record<UploadProgress['stage'], string> = {
  export: 'Rendering your edit…',
  upload: 'Uploading to YouTube…',
  discord: 'Posting to Discord…'
}

type Phase =
  | { kind: 'setup' }
  | { kind: 'running'; jobId: string; progress?: UploadProgress; started: number }
  | { kind: 'done'; result: Extract<UploadResult, { ok: true }> }
  | { kind: 'error'; message: string }

/** Upload the timeline (exported first) or a finished file straight to YouTube, then post to Discord. */
export function UploadDialog({ filePath, onClose, openConnections }: { filePath?: string; onClose: () => void; openConnections: () => void }) {
  const project = useStore((s) => s.project)
  const { yt, discord, setYt } = useConnections()
  const [saved, setSaved] = useState(loadSaved)
  const fileTitle = filePath?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '')
  const [title, setTitle] = useState(fileTitle ?? project.name ?? '')
  const [description, setDescription] = useState('')
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' })
  const set = (patch: Partial<Saved>) => setSaved((s) => ({ ...s, ...patch }))

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
    } catch {
      /* storage unavailable */
    }
  }, [saved])

  useEffect(
    () =>
      window.api.onUploadProgress((p) => {
        setPhase((ph) => (ph.kind === 'running' && ph.jobId === p.jobId ? { ...ph, progress: p } : ph))
      }),
    []
  )

  // drop Discord channels that were removed since last time
  const picked = saved.discordChannelIds.filter((id) => discord.some((d) => d.id === id))

  const start = async () => {
    const jobId = uid()
    setPhase({ kind: 'running', jobId, started: Date.now() })
    const req: UploadRequest = { title: title.trim(), description, privacy: saved.privacy, categoryId: saved.categoryId, discordChannelIds: picked, discordMessage: saved.discordMessage }
    try {
      const r = await window.api.startUpload(jobId, filePath ? { filePath } : { project }, req)
      if (r.ok) setPhase({ kind: 'done', result: r })
      else if (r.cancelled) setPhase({ kind: 'setup' })
      else setPhase({ kind: 'error', message: r.error })
    } catch (e) {
      setPhase({ kind: 'error', message: cleanError(e) })
    }
  }

  const running = phase.kind === 'running'
  const canUpload = !!yt?.connected && !!title.trim()

  return (
    <Modal
      title="Upload to YouTube"
      subtitle={filePath ? filePath : `${project.name} · rendered at source quality, then uploaded`}
      width={560}
      onClose={running ? undefined : onClose}
      footer={
        phase.kind === 'setup' ? (
          <>
            <button className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn-primary px-3.5" disabled={!canUpload} onClick={start}>
              <Icon name="upload" className="h-3.5 w-3.5" strokeWidth={2.2} /> Upload{picked.length ? ' & post' : ''}
            </button>
          </>
        ) : running ? (
          <button className="btn-secondary" onClick={() => window.api.cancelUpload(phase.jobId)}>
            Cancel upload
          </button>
        ) : (
          <button className="btn-secondary" onClick={onClose}>
            Close
          </button>
        )
      }
    >
      {phase.kind === 'setup' && yt && (
        <div className="border-t border-base-line">
          <Section title="Account" aside={<button className="btn-ghost btn-sm -my-1" onClick={openConnections}>Connections</button>}>
            {yt.hasClient ? (
              <YouTubeAccount yt={yt} onChange={setYt} compact />
            ) : (
              <Callout tone="info">
                Connect YouTube once in{' '}
                <button className="text-acid hover:underline" onClick={openConnections}>
                  Connections
                </button>{' '}
                (it needs a free Google Cloud client the first time).
              </Callout>
            )}
          </Section>
          <Section title="Details">
            <Row label="Title">
              <input className="input flex-1" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} placeholder="Video title" autoFocus />
            </Row>
            <label className="flex gap-3 text-sm">
              <span className="w-[76px] flex-none pt-2 text-xs text-fg-500">Description</span>
              <textarea className="input min-h-[64px] flex-1 resize-y" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" />
            </label>
            <Row label="Visibility">
              <Segmented
                value={saved.privacy}
                onChange={(privacy) => set({ privacy })}
                options={[
                  { value: 'unlisted', label: 'Unlisted', title: 'Only people with the link can watch' },
                  { value: 'public', label: 'Public' },
                  { value: 'private', label: 'Private', title: 'Only you' }
                ]}
              />
            </Row>
            <Row label="Category">
              <select className="input flex-1" value={saved.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Row>
          </Section>
          <Section title="Then post to Discord" aside={<span className="meta">Optional</span>}>
            {discord.length ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {discord.map((d) => {
                    const on = picked.includes(d.id)
                    return (
                      <button key={d.id} className={`chip ${on ? 'on' : ''}`} onClick={() => set({ discordChannelIds: on ? picked.filter((x) => x !== d.id) : [...picked, d.id] })}>
                        <Icon name={on ? 'check' : 'discord'} className="h-3 w-3" /> {d.label}
                      </button>
                    )
                  })}
                </div>
                {picked.length > 0 && (
                  <input className="input w-full" value={saved.discordMessage} onChange={(e) => set({ discordMessage: e.target.value })} placeholder="Message above the link (optional)" />
                )}
              </>
            ) : (
              <button className="btn-ghost btn-sm -ml-2" onClick={openConnections}>
                <Icon name="plus" className="h-3.5 w-3.5" /> Add a Discord channel
              </button>
            )}
          </Section>
        </div>
      )}

      {phase.kind === 'running' && <Running phase={phase} hasExport={!filePath} />}

      {phase.kind === 'done' && <Done result={phase.result} channels={discord} />}

      {phase.kind === 'error' && (
        <div className="space-y-3 px-5 pb-5">
          <Callout tone="error">
            <div className="font-medium text-fg-100">Upload failed</div>
            <div className="mt-0.5 text-fg-300" style={{ userSelect: 'text' }}>
              {phase.message}
            </div>
          </Callout>
          <button className="btn-secondary" onClick={() => setPhase({ kind: 'setup' })}>
            Back
          </button>
        </div>
      )}
    </Modal>
  )
}

function Running({ phase, hasExport }: { phase: Extract<Phase, { kind: 'running' }>; hasExport: boolean }) {
  const p = phase.progress
  const pct = p?.percent ?? 0
  const elapsed = (Date.now() - phase.started) / 1000
  const eta = pct > 2 && pct < 100 ? (elapsed / pct) * (100 - pct) : undefined
  const fmt = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`)
  return (
    <div className="border-t border-base-line px-5 py-5">
      <JobProgress
        label={p ? STAGES[p.stage] : hasExport ? 'Starting…' : 'Connecting to YouTube…'}
        percent={pct}
        left={hasExport ? (p?.stage === 'export' ? 'Step 1 of 2 · render' : 'Step 2 of 2 · upload') : 'Upload'}
        right={eta ? `~${fmt(eta)} left` : ''}
      />
      <p className="mt-4 text-xs text-fg-500">Keep ClipNShip open until this finishes. Big files resume by themselves if your connection drops.</p>
    </div>
  )
}

function Done({ result, channels }: { result: Extract<UploadResult, { ok: true }>; channels: DiscordChannel[] }) {
  const [copied, copy] = useCopy()
  const v = result.video
  const locked = v.privacy !== v.requestedPrivacy
  const nameOf = (id: string) => channels.find((c) => c.id === id)?.label ?? 'Discord'
  return (
    <div className="space-y-4 border-t border-base-line px-5 py-5">
      <div className="flex items-center gap-2.5">
        <YouTubeMark size={20} />
        <div className="text-sm font-medium text-fg-100">Uploaded · {v.privacy}</div>
        <span className="meta ml-auto">YouTube is processing it now</span>
      </div>
      <div className="flex items-center gap-1 rounded-lg border border-base-700 bg-base-950 p-1 pl-3">
        <Icon name="link" className="h-3.5 w-3.5 flex-none text-fg-500" />
        <input className="min-w-0 flex-1 bg-transparent px-1 font-mono text-xs text-fg-200 focus:outline-none" style={{ userSelect: 'text' }} readOnly value={v.url} onFocus={(e) => e.target.select()} />
        <button className="btn-ghost btn-sm" onClick={() => window.api.openUrl(v.url)} title="Open on YouTube">
          <Icon name="external" className="h-3.5 w-3.5" />
        </button>
        <button className="btn-primary h-7" onClick={() => copy(v.url, 'url')}>
          <Icon name={copied === 'url' ? 'check' : 'copy'} className="h-3.5 w-3.5" strokeWidth={2} /> {copied === 'url' ? 'Copied' : 'Copy link'}
        </button>
      </div>
      {locked && (
        <Callout tone="warn">
          <div className="font-medium text-fg-100">YouTube made this video private</div>
          <div className="mt-0.5 text-fg-300">
            You asked for {v.requestedPrivacy}, but YouTube keeps uploads from Google Cloud projects it hasn’t reviewed private. Request a review for your project (free), then later uploads can be {v.requestedPrivacy}.{' '}
            <button className="text-acid hover:underline" onClick={() => window.api.openUrl('https://support.google.com/youtube/contact/yt_api_form')}>
              Review form
            </button>
          </div>
        </Callout>
      )}
      {result.discord.map((d) =>
        d.error ? (
          <Callout key={d.channelId} tone="error">
            Couldn’t post to {nameOf(d.channelId)}: {d.error}
          </Callout>
        ) : (
          <Callout key={d.channelId} tone="ok">
            Posted to {nameOf(d.channelId)}
          </Callout>
        )
      )}
      <DiscordShareButton link={v.url} channels={channels} exclude={result.discord.filter((d) => !d.error).map((d) => d.channelId)} />
    </div>
  )
}

/** "Share to Discord" button with a menu of saved channels. Posts the link through the webhook. */
export function DiscordShareButton({ link, channels, exclude = [] }: { link: string; channels: DiscordChannel[]; exclude?: string[] }) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<Record<string, 'posting' | 'posted' | string>>({})
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])
  if (!channels.length) return null
  const post = async (c: DiscordChannel) => {
    setState((s) => ({ ...s, [c.id]: 'posting' }))
    try {
      await window.api.postToDiscord(c.id, link)
      setState((s) => ({ ...s, [c.id]: 'posted' }))
    } catch (e) {
      setState((s) => ({ ...s, [c.id]: cleanError(e) }))
    }
  }
  return (
    <div ref={ref} className="relative inline-block">
      <button className="btn-secondary" onClick={() => setOpen((o) => !o)}>
        <Icon name="discord" className="h-3.5 w-3.5 text-[#8b93ff]" /> Share to Discord
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-10 mb-1.5 w-72 animate-pop-in rounded-lg border border-base-700 bg-base-850 p-1 shadow-pop">
          {channels.map((c) => {
            const st = state[c.id] ?? (exclude.includes(c.id) ? 'posted' : undefined)
            const failed = st && st !== 'posting' && st !== 'posted'
            return (
              <button
                key={c.id}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-fg-200 hover:bg-base-800 disabled:opacity-60"
                disabled={st === 'posting'}
                onClick={() => post(c)}
                title={failed ? st : st === 'posted' ? 'Posted. Click to post again' : 'Post the link here'}
              >
                <span className="min-w-0 flex-1 truncate">{c.label}</span>
                {st === 'posting' && <span className="meta">Posting…</span>}
                {st === 'posted' && <Icon name="check" className="h-3.5 w-3.5 text-acid" />}
                {failed && <Icon name="warn" className="h-3.5 w-3.5 text-danger" />}
                {!st && <Icon name="send" className="h-3.5 w-3.5 text-fg-500" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
