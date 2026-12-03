import { useEffect, useMemo, useState } from 'react'
import type { SharedClip } from '@shared/types'
import { formatTime } from '@shared/timeline'
import { useStore } from '../state/project'
import { cleanError, expiresLabel, fmtSize, LinkBox, useCopy } from './CloudDialogs'
import { Icon, LogoMark } from './Icons'
import { ask, Callout, Corners, Modal, TitleBar, Wordmark } from './ui'

const FREE_BYTES = 10e9 // Backblaze B2 free storage

type Load = { kind: 'loading' } | { kind: 'setup' } | { kind: 'error'; message: string } | { kind: 'ready'; clips: SharedClip[] }

export function Home(props: {
  refreshKey: number
  onNewClip: () => void
  onUploadFile: (path: string) => void
  onOpenProject: () => void
  openSettings: () => void
  /** Shown under the title bar (e.g. the missing-FFmpeg warning). */
  banner?: React.ReactNode
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [query, setQuery] = useState('')
  const [playing, setPlaying] = useState<SharedClip | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, copy] = useCopy()
  const project = useStore((s) => s.project)
  const aux = useStore((s) => s.aux)

  const refresh = async () => {
    try {
      const s = await window.api.cloudSettings()
      if (!s.hasKey) return setLoad({ kind: 'setup' })
      setLoad({ kind: 'ready', clips: await window.api.listClips() })
    } catch (e) {
      setLoad({ kind: 'error', message: cleanError(e) })
    }
  }
  useEffect(() => {
    refresh()
  }, [props.refreshKey])

  const clips = load.kind === 'ready' ? load.clips : []
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? clips.filter((c) => c.title.toLowerCase().includes(q)) : clips
  }, [clips, query])
  const used = clips.reduce((n, c) => n + c.size, 0)
  const setClips = (fn: (c: SharedClip[]) => SharedClip[]) => setLoad((l) => (l.kind === 'ready' ? { ...l, clips: fn(l.clips) } : l))

  const renew = async (c: SharedClip) => {
    setBusy(c.id)
    try {
      const next = await window.api.renewClip(c.id, 7)
      const merged = { ...next, thumbUrl: c.thumbUrl, playUrl: c.playUrl }
      setClips((list) => list.map((x) => (x.id === c.id ? merged : x)))
      if (playing?.id === c.id) setPlaying(merged)
      copy(next.pageUrl, `page-${c.id}`)
    } catch (e) {
      useStore.getState().pushError(`Couldn't renew: ${cleanError(e)}`)
    } finally {
      setBusy(null)
    }
  }
  const remove = async (c: SharedClip) => {
    if (!(await ask({ title: `Delete "${c.title}"?`, message: 'The video is removed from your Backblaze bucket and anyone with the link loses access. This cannot be undone.', confirmLabel: 'Delete clip', danger: true }))) return
    setBusy(c.id)
    try {
      await window.api.deleteClip(c.id)
      setClips((list) => list.filter((x) => x.id !== c.id))
      if (playing?.id === c.id) setPlaying(null)
    } catch (e) {
      useStore.getState().pushError(`Couldn't delete: ${cleanError(e)}`)
    } finally {
      setBusy(null)
    }
  }
  const upload = async () => {
    const p = await window.api.pickShareFile()
    if (p) props.onUploadFile(p)
  }

  const draftThumb = project.clips[0] && aux[project.clips[0].mediaId]?.thumbs?.[0]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TitleBar>
        <div className="px-1.5">
          <Wordmark size={20} />
        </div>
        <div className="flex-1" />
        <button className="btn-icon" title="Refresh" onClick={refresh}>
          <Icon name="refresh" />
        </button>
        <button className="btn-icon" title="Cloud settings" onClick={props.openSettings}>
          <Icon name="gear" />
        </button>
      </TitleBar>
      {props.banner}

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-base-line">
        <div className="mx-auto max-w-[1320px] px-8 pb-12 pt-8">
          {/* page header */}
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div>
              <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.03em] text-fg-100">Clips</h1>
              <div className="mt-1.5 flex items-center gap-3">
                {load.kind === 'ready' ? (
                  <>
                    <span className="meta">
                      {clips.length} shared <span className="text-fg-600">/</span> {fmtSize(used)} of 10 GB
                    </span>
                    <StorageMeter fraction={used / FREE_BYTES} />
                  </>
                ) : (
                  <span className="meta">{load.kind === 'loading' ? 'Loading…' : 'Stored in your Backblaze bucket'}</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button className="btn-ghost" onClick={props.onOpenProject} title="Open a saved project (Ctrl+O)">
                <Icon name="folder" /> Open project
              </button>
              <button className="btn-secondary" disabled={load.kind === 'setup'} onClick={upload} title="Share a video file you already have">
                <Icon name="upload" /> Upload video
              </button>
              <button className="btn-primary px-3.5" onClick={props.onNewClip}>
                <Icon name="plus" strokeWidth={2.2} /> New clip
              </button>
            </div>
          </div>

          {project.clips.length > 0 && (
            <button
              className="group mt-7 flex w-full items-center gap-4 rounded-lg border border-base-700 bg-base-900 p-2 pr-3 text-left transition-colors hover:border-base-600 hover:bg-base-850"
              onClick={() => useStore.getState().setView('editor')}
            >
              {draftThumb ? <img src={draftThumb} className="h-12 w-[86px] rounded-[5px] object-cover" /> : <div className="h-12 w-[86px] rounded-[5px] bg-base-800" />}
              <div className="min-w-0 flex-1">
                <div className="meta flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-acid" /> Draft in progress
                </div>
                <div className="mt-0.5 truncate text-[13.5px] font-medium text-fg-100">{project.name}</div>
              </div>
              <span className="flex items-center gap-1 text-sm text-fg-300 group-hover:text-fg-100">
                Resume editing <Icon name="arrowLeft" className="h-3.5 w-3.5 rotate-180" />
              </span>
            </button>
          )}

          <div className="mt-8">
            {load.kind === 'setup' && <SetupCard onSetup={props.openSettings} />}
            {load.kind === 'error' && (
              <div className="max-w-xl space-y-3">
                <Callout tone="error">
                  <div className="font-medium text-fg-100">Couldn't load your clips</div>
                  <div className="mt-0.5 text-fg-300">{load.message}</div>
                </Callout>
                <button className="btn-secondary" onClick={refresh}>
                  <Icon name="refresh" /> Try again
                </button>
              </div>
            )}
            {load.kind === 'loading' && (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-5 gap-y-7">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="animate-pulse">
                    <div className="aspect-video rounded-lg bg-base-850" />
                    <div className="mt-3 h-3 w-2/3 rounded bg-base-850" />
                    <div className="mt-2 h-2.5 w-1/3 rounded bg-base-850" />
                  </div>
                ))}
              </div>
            )}
            {load.kind === 'ready' && !clips.length && (
              <div className="relative flex h-[400px] flex-col items-center justify-center rounded-xl border border-base-line bg-base-900 px-6 text-center">
                <Corners inset={18} len={28} className="text-base-600" />
                <LogoMark size={36} />
                <h2 className="mt-5 text-[19px] font-semibold tracking-[-0.02em] text-fg-100">Make your first clip</h2>
                <p className="mt-1.5 max-w-sm text-sm text-fg-500">Trim a video, add text or music, then share it as a link that plays in any browser and embeds in Discord.</p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  <button className="btn-primary px-3.5" onClick={props.onNewClip}>
                    <Icon name="plus" strokeWidth={2.2} /> New clip
                  </button>
                  <button className="btn-secondary" onClick={upload}>
                    <Icon name="upload" /> Upload a finished video
                  </button>
                </div>
                <div className="meta mt-6">or drop a file anywhere in this window</div>
              </div>
            )}

            {load.kind === 'ready' && clips.length > 0 && (
              <>
                <div className="mb-4 flex items-center justify-between gap-4 border-b border-base-line pb-3">
                  <span className="text-sm font-medium text-fg-100">
                    {query.trim() ? `${shown.length} of ${clips.length}` : 'All clips'}
                  </span>
                  <label className="relative">
                    <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-500" />
                    <input className="input h-7 w-60 pl-8 text-xs" placeholder="Search clips" value={query} onChange={(e) => setQuery(e.target.value)} />
                  </label>
                </div>
                {!shown.length && <p className="py-10 text-center text-sm text-fg-500">No clips match "{query}".</p>}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-5 gap-y-7">
                  {shown.map((c) => {
                    const exp = expiresLabel(c.expiresAt)
                    const isCopied = copied === `page-${c.id}`
                    return (
                      <div key={c.id} className={`group transition-opacity ${busy === c.id ? 'pointer-events-none opacity-50' : ''}`}>
                        <button
                          className="relative block aspect-video w-full overflow-hidden rounded-lg border border-base-line bg-base-975 transition-colors hover:border-base-600"
                          onClick={() => setPlaying(c)}
                          title="Play"
                        >
                          <Thumb src={c.thumbUrl} />
                          <span className="absolute inset-0 bg-black/0 transition-colors group-hover:bg-black/35" />
                          <span className="opacity-0 transition-opacity group-hover:opacity-100">
                            <Corners inset={10} len={12} className="text-fg-100/80" />
                          </span>
                          <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100">
                            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-fg-100 text-base-950 shadow-lift">
                              <Icon name="play" className="ml-0.5 h-4 w-4" />
                            </span>
                          </span>
                          <span className="absolute bottom-2 right-2 rounded-[4px] bg-black/75 px-1.5 py-px font-mono text-2xs text-fg-100 tabular-nums">
                            {formatTime(c.duration).replace(/\.\d$/, '')}
                          </span>
                          {exp.expired && (
                            <span className="absolute left-2 top-2 rounded-[4px] bg-danger px-1.5 py-px font-mono text-2xs font-medium uppercase tracking-[0.04em] text-black">Expired</span>
                          )}
                        </button>
                        <div className="mt-2.5 flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13.5px] font-medium text-fg-100" title={c.title}>
                              {c.title}
                            </div>
                            <div className="meta mt-1">
                              {c.height}p <span className="text-fg-600">/</span> {fmtSize(c.size)} <span className="text-fg-600">/</span>{' '}
                              {new Date(c.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                            </div>
                          </div>
                          <div className="-mr-1 flex items-center opacity-60 transition-opacity group-hover:opacity-100">
                            <button className="btn-icon btn-sm" disabled={exp.expired} onClick={() => window.api.openUrl(c.pageUrl)} title="Open share page in browser">
                              <Icon name="external" className="h-3.5 w-3.5" />
                            </button>
                            {!exp.expired && (
                              <button className="btn-icon btn-sm" disabled={busy === c.id} onClick={() => renew(c)} title="New 7-day link (copied to clipboard)">
                                <Icon name="refresh" className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button className="btn-icon btn-sm hover:!text-danger" disabled={busy === c.id} onClick={() => remove(c)} title="Delete">
                              <Icon name="trash" className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-2.5 flex items-center gap-2.5">
                          {exp.expired ? (
                            <button className="btn-secondary btn-sm" disabled={busy === c.id} onClick={() => renew(c)} title="Make a new 7-day link (copied to clipboard)">
                              <Icon name="refresh" className="h-3.5 w-3.5" /> Renew link
                            </button>
                          ) : (
                            <button
                              className={`btn-secondary btn-sm ${isCopied ? '!border-acid/50 !text-acid' : ''}`}
                              onClick={() => copy(c.pageUrl, `page-${c.id}`)}
                              title="Copy the share link (paste it in Discord)"
                            >
                              <Icon name={isCopied ? 'check' : 'link'} className="h-3.5 w-3.5" /> {isCopied ? 'Copied' : 'Copy link'}
                            </button>
                          )}
                          <ExpiryMeter iso={c.expiresAt} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {playing && (
        <Modal
          title={playing.title}
          subtitle={
            <span className="meta">
              {formatTime(playing.duration).replace(/\.\d$/, '')} <span className="text-fg-600">/</span> {playing.width}×{playing.height} <span className="text-fg-600">/</span>{' '}
              {fmtSize(playing.size)} <span className="text-fg-600">/</span> shared {new Date(playing.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            </span>
          }
          width={960}
          onClose={() => setPlaying(null)}
        >
          <div className="space-y-4 px-5 pb-5">
            <Player src={playing.playUrl ?? playing.videoUrl} poster={playing.thumbUrl} />
            {expiresLabel(playing.expiresAt).expired ? (
              <button className="btn-primary" disabled={busy === playing.id} onClick={() => renew(playing)}>
                <Icon name="refresh" /> Renew link
              </button>
            ) : (
              <LinkBox clip={playing} />
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}

/** Free-storage gauge: 20 ticks, lit in proportion to what's used. */
function StorageMeter({ fraction }: { fraction: number }) {
  const n = 20
  const lit = Math.max(fraction > 0 ? 1 : 0, Math.round(Math.min(1, fraction) * n))
  return (
    <div className="flex items-center gap-[2px]" title={`${(fraction * 100).toFixed(1)}% of the free 10 GB`}>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={`h-2.5 w-[3px] rounded-[1px] ${i < lit ? (fraction > 0.85 ? 'bg-warn' : 'bg-acid') : 'bg-base-700'}`} />
      ))}
    </div>
  )
}

/** Link lifetime as 7 day-segments that burn down, plus the label. */
function ExpiryMeter({ iso }: { iso: string }) {
  const exp = expiresLabel(iso)
  const days = Math.max(0, (new Date(iso).getTime() - Date.now()) / 86_400_000)
  const lit = Math.ceil(days)
  const color = days <= 1 ? 'bg-warn' : 'bg-fg-300'
  return (
    <div className="flex min-w-0 items-center gap-2" title={new Date(iso).toLocaleString()}>
      <div className="flex gap-[2px]">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className={`h-[5px] w-2 rounded-[1px] ${i < lit ? color : 'bg-base-700'}`} />
        ))}
      </div>
      <span className={`meta truncate ${exp.expired ? '!text-danger' : days <= 1 ? '!text-warn' : ''}`}>{exp.expired ? 'Link expired' : exp.text.replace('Expires in ', '') + ' left'}</span>
    </div>
  )
}

function SetupCard({ onSetup }: { onSetup: () => void }) {
  const steps = [
    ['Create a free Backblaze B2 account', '10 GB of storage, no card needed.'],
    ['Make an application key', 'In the B2 dashboard under Application Keys.'],
    ['Paste it into ClipNShip', 'Encrypted with your Windows account.']
  ]
  return (
    <div className="grid overflow-hidden rounded-xl border border-base-line bg-base-900 md:grid-cols-[1.1fr_1fr]">
      <div className="relative flex flex-col justify-between gap-8 p-8">
        <div>
          <div className="meta mb-3 flex items-center gap-1.5">
            <Icon name="cloud" className="h-3.5 w-3.5" /> Sharing is off
          </div>
          <h2 className="max-w-sm text-[22px] font-semibold leading-7 tracking-[-0.025em] text-fg-100">Connect your own storage to share clips as links.</h2>
          <p className="mt-2 max-w-sm text-sm text-fg-500">Shared clips live in your Backblaze bucket, not ours. You can still edit and export to your PC without it.</p>
        </div>
        <div>
          <button className="btn-primary px-3.5" onClick={onSetup}>
            Connect Backblaze
          </button>
        </div>
      </div>
      <ol className="space-y-px border-t border-base-line bg-base-950/50 p-3 md:border-l md:border-t-0">
        {steps.map(([t, d], i) => (
          <li key={t} className="flex gap-4 rounded-lg p-4">
            <span className="font-mono text-xs text-acid">0{i + 1}</span>
            <div>
              <div className="text-sm font-medium text-fg-100">{t}</div>
              <div className="mt-0.5 text-xs text-fg-500">{d}</div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Thumbnail that falls back to an icon when it can't load (e.g. B2's daily download limit). */
function Thumb({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  if (failed)
    return (
      <span className="flex h-full w-full items-center justify-center bg-base-900 text-base-600">
        <Icon name="film" className="h-7 w-7" strokeWidth={1.25} />
      </span>
    )
  return <img src={src} className="h-full w-full object-cover" draggable={false} onError={() => setFailed(true)} />
}

function Player({ src, poster }: { src: string; poster: string }) {
  const [failed, setFailed] = useState(false)
  if (failed)
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg border border-base-line bg-base-975 p-6 text-center text-sm text-fg-500">
        <Icon name="warn" className="h-5 w-5 text-warn" />
        <span className="max-w-md">Couldn't play this clip. If Backblaze's free daily download limit is used up, playback works again after it resets (00:00 UTC).</span>
      </div>
    )
  return <video src={src} poster={poster} controls autoPlay className="max-h-[60vh] w-full rounded-lg bg-black" onError={() => setFailed(true)} />
}
