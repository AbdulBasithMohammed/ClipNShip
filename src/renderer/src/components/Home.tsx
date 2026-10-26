import { useEffect, useMemo, useState } from 'react'
import type { SharedClip } from '@shared/types'
import { formatTime } from '@shared/timeline'
import { useStore } from '../state/project'
import { cleanError, expiresLabel, fmtSize, LinkBox, Modal, useCopy } from './CloudDialogs'
import { Icon } from './Icons'

const FREE_BYTES = 10e9 // Backblaze B2 free storage

type Load = { kind: 'loading' } | { kind: 'setup' } | { kind: 'error'; message: string } | { kind: 'ready'; clips: SharedClip[] }

export function Home(props: {
  refreshKey: number
  onNewClip: () => void
  onUploadFile: (path: string) => void
  onOpenProject: () => void
  openSettings: () => void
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
    if (!confirm(`Delete "${c.title}"? Anyone with the link will lose access.`)) return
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
    <div className="flex h-full flex-col">
      <header className="flex h-14 flex-none items-center gap-3 border-b border-ink-700 bg-ink-900 px-5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-fuchsia-500 text-white">
          <Icon name="scissors" className="h-4 w-4" />
        </div>
        <span className="text-base font-semibold text-white">ClipNShip</span>
        <div className="flex-1" />
        {load.kind === 'ready' && clips.length > 0 && (
          <input className="input w-56 py-1.5" placeholder="Search clips…" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        <button className="btn-icon" title="Refresh" onClick={refresh}>
          <Icon name="refresh" />
        </button>
        <button className="btn-icon" title="Cloud settings" onClick={props.openSettings}>
          <Icon name="gear" />
        </button>
        <button className="btn-tool" onClick={props.onOpenProject} title="Open a saved project (Ctrl+O)">
          <Icon name="folder" /> Open project
        </button>
        <button className="btn-tool bg-ink-800" disabled={load.kind === 'setup'} onClick={upload} title="Share a video file you already have">
          <Icon name="import" /> Upload video
        </button>
        <button className="btn-primary px-4" onClick={props.onNewClip}>
          <Icon name="plus" className="h-4 w-4" /> New clip
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1400px] space-y-6 p-6">
          {project.clips.length > 0 && (
            <button
              className="flex w-full items-center gap-4 rounded-xl bg-gradient-to-r from-accent/25 to-fuchsia-500/10 p-3 text-left ring-1 ring-accent/40 hover:ring-accent"
              onClick={() => useStore.getState().setView('editor')}
            >
              {draftThumb ? <img src={draftThumb} className="h-14 w-24 rounded-md object-cover" /> : <div className="h-14 w-24 rounded-md bg-ink-800" />}
              <div className="min-w-0 flex-1">
                <div className="text-xs uppercase tracking-wider text-accent-soft">Continue editing</div>
                <div className="truncate text-sm font-semibold text-white">{project.name}</div>
              </div>
              <span className="btn-primary pointer-events-none">Open editor</span>
            </button>
          )}

          {load.kind === 'setup' && (
            <Empty
              icon="cloud"
              title="Connect your Backblaze account"
              text="Shared clips are stored in your own Backblaze B2 bucket (10 GB free). You can still make clips and save them to your PC without it."
              actions={
                <button className="btn-primary" onClick={props.openSettings}>
                  <Icon name="gear" className="h-4 w-4" /> Set up Backblaze
                </button>
              }
            />
          )}
          {load.kind === 'error' && (
            <Empty
              icon="warn"
              title="Couldn't load your clips"
              text={load.message}
              actions={
                <button className="btn-tool bg-ink-800" onClick={refresh}>
                  <Icon name="refresh" /> Try again
                </button>
              }
            />
          )}
          {load.kind === 'loading' && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="animate-pulse overflow-hidden rounded-xl bg-ink-900 ring-1 ring-ink-800">
                  <div className="aspect-video bg-ink-800" />
                  <div className="space-y-2 p-3">
                    <div className="h-3 w-2/3 rounded bg-ink-800" />
                    <div className="h-2.5 w-1/2 rounded bg-ink-800" />
                  </div>
                </div>
              ))}
            </div>
          )}
          {load.kind === 'ready' && !clips.length && (
            <Empty
              icon="film"
              title="No clips yet"
              text="Trim a video, add text or music, and share it as a link that plays in any browser and embeds in Discord."
              actions={
                <>
                  <button className="btn-primary" onClick={props.onNewClip}>
                    <Icon name="plus" className="h-4 w-4" /> Create your first clip
                  </button>
                  <button className="btn-tool bg-ink-800" onClick={upload}>
                    <Icon name="import" /> Upload a video you already have
                  </button>
                </>
              }
            />
          )}

          {load.kind === 'ready' && clips.length > 0 && (
            <>
              <div className="flex items-end justify-between">
                <div>
                  <h1 className="text-lg font-semibold text-white">Shared clips</h1>
                  <p className="text-xs text-ink-400">
                    {clips.length} clip{clips.length === 1 ? '' : 's'} · {fmtSize(used)} of 10 GB free storage
                  </p>
                </div>
                <div className="h-1.5 w-48 overflow-hidden rounded-full bg-ink-800" title={`${((used / FREE_BYTES) * 100).toFixed(1)}% of the free 10 GB`}>
                  <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (used / FREE_BYTES) * 100)}%` }} />
                </div>
              </div>
              {!shown.length && <p className="text-sm text-ink-400">No clips match "{query}".</p>}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
                {shown.map((c) => {
                  const exp = expiresLabel(c.expiresAt)
                  return (
                    <div key={c.id} className={`group overflow-hidden rounded-xl bg-ink-900 ring-1 ring-ink-800 transition hover:ring-ink-600 ${busy === c.id ? 'opacity-50' : ''}`}>
                      <button className="relative block aspect-video w-full bg-black" onClick={() => setPlaying(c)} title="Play">
                        <Thumb src={c.thumbUrl} />
                        <span className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 font-mono text-[10px] text-white">{formatTime(c.duration).replace(/\.\d$/, '')}</span>
                        <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/30 group-hover:opacity-100">
                          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-ink-950">
                            <Icon name="play" className="ml-0.5 h-5 w-5" />
                          </span>
                        </span>
                        {exp.expired && <span className="absolute left-1.5 top-1.5 rounded bg-red-600/90 px-1.5 text-[10px] font-semibold text-white">Link expired</span>}
                      </button>
                      <div className="space-y-2 p-3">
                        <div>
                          <div className="truncate text-sm font-medium text-white" title={c.title}>
                            {c.title}
                          </div>
                          <div className="text-[11px] text-ink-400">
                            {new Date(c.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · {c.height}p · {fmtSize(c.size)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          {exp.expired ? (
                            <button className="btn-primary h-7 px-2.5" disabled={busy === c.id} onClick={() => renew(c)} title="Make a new 7-day link (copied to clipboard)">
                              <Icon name="refresh" className="h-3.5 w-3.5" /> Renew link
                            </button>
                          ) : (
                            <button className="btn-primary h-7 px-2.5" onClick={() => copy(c.pageUrl, `page-${c.id}`)} title="Copy the share link (paste it in Discord)">
                              <Icon name={copied === `page-${c.id}` ? 'check' : 'link'} className="h-3.5 w-3.5" /> {copied === `page-${c.id}` ? 'Copied!' : 'Copy link'}
                            </button>
                          )}
                          <span className={`ml-1 text-[11px] ${exp.expired ? 'text-red-400' : 'text-ink-400'}`}>{exp.expired ? '' : exp.text}</span>
                          <div className="flex-1" />
                          <button className="btn-icon h-7 w-7" disabled={exp.expired} onClick={() => window.api.openUrl(c.pageUrl)} title="Open share page in browser">
                            <Icon name="external" className="h-4 w-4" />
                          </button>
                          {!exp.expired && (
                            <button className="btn-icon h-7 w-7" disabled={busy === c.id} onClick={() => renew(c)} title="New 7-day link (copied to clipboard)">
                              <Icon name="refresh" className="h-4 w-4" />
                            </button>
                          )}
                          <button className="btn-icon h-7 w-7 hover:text-red-400" disabled={busy === c.id} onClick={() => remove(c)} title="Delete">
                            <Icon name="trash" className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {playing && (
        <Modal title={playing.title} width={960} onClose={() => setPlaying(null)}>
          <div className="space-y-4 p-4">
            <Player src={playing.playUrl ?? playing.videoUrl} poster={playing.thumbUrl} />
            <div className="text-xs text-ink-400">
              {formatTime(playing.duration).replace(/\.\d$/, '')} · {playing.width}×{playing.height} · {fmtSize(playing.size)} · shared{' '}
              {new Date(playing.createdAt).toLocaleString()}
            </div>
            {expiresLabel(playing.expiresAt).expired ? (
              <button className="btn-primary" disabled={busy === playing.id} onClick={() => renew(playing)}>
                <Icon name="refresh" className="h-4 w-4" /> Renew link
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

/** Thumbnail that falls back to an icon when it can't load (e.g. B2's daily download limit). */
function Thumb({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  if (failed)
    return (
      <span className="flex h-full w-full items-center justify-center bg-ink-850 text-ink-600">
        <Icon name="film" className="h-8 w-8" />
      </span>
    )
  return <img src={src} className="h-full w-full object-cover" draggable={false} onError={() => setFailed(true)} />
}

function Player({ src, poster }: { src: string; poster: string }) {
  const [failed, setFailed] = useState(false)
  if (failed)
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg bg-black p-6 text-center text-sm text-ink-400">
        <Icon name="warn" className="h-6 w-6 text-amber-400" />
        Couldn't play this clip. If Backblaze's free daily download limit is used up, playback works again after it resets (00:00 UTC).
      </div>
    )
  return <video src={src} poster={poster} controls autoPlay className="max-h-[60vh] w-full rounded-lg bg-black" onError={() => setFailed(true)} />
}

function Empty(props: { icon: string; title: string; text: string; actions: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-ink-700 px-6 py-16 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-ink-800 text-accent-soft">
        <Icon name={props.icon} className="h-6 w-6" />
      </div>
      <h2 className="text-base font-semibold text-white">{props.title}</h2>
      <p className="max-w-md text-sm text-ink-400">{props.text}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">{props.actions}</div>
    </div>
  )
}
