import { formatTime } from '@shared/timeline'
import { useStore } from '../state/project'
import { describeMedia, importPaths } from '../lib/media'
import { Icon } from './Icons'
import { MEDIA_DRAG_TYPE } from './Timeline'

export function MediaBin() {
  const media = useStore((s) => s.project.media)
  const aux = useStore((s) => s.aux)
  const importing = useStore((s) => s.importing)
  const clips = useStore((s) => s.project.clips)
  const audioClips = useStore((s) => s.project.audioClips)

  const onImport = async () => {
    const paths = await window.api.openMediaDialog()
    if (paths.length) await importPaths(paths)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-400">Media</h2>
        <button className="btn-primary" onClick={onImport}>
          <Icon name="import" className="h-4 w-4" /> Import
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
        {importing > 0 && <div className="animate-pulse rounded-lg bg-ink-800 p-3 text-xs text-ink-400">Reading {importing} file(s)…</div>}
        {!media.length && !importing && (
          <button onClick={onImport} className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-ink-600 px-3 py-8 text-center text-xs text-ink-400 hover:border-accent hover:text-ink-200">
            <Icon name="import" className="h-6 w-6" />
            Import or drop videos, music and audio
            <span className="text-[10px] opacity-70">MP4, MOV, MKV, WebM, AVI, MP3, WAV, FLAC…</span>
          </button>
        )}
        {media.map((m) => {
          const a = aux[m.id]
          const used = clips.some((c) => c.mediaId === m.id) || audioClips.some((c) => c.mediaId === m.id)
          return (
            <div
              key={m.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(MEDIA_DRAG_TYPE, m.id)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onDoubleClick={() => useStore.getState().addClip(m.id)}
              className="group cursor-grab overflow-hidden rounded-lg bg-ink-800 ring-1 ring-ink-700 hover:ring-accent/60"
              title="Drag to the timeline, or double-click to add"
            >
              <div className="relative aspect-video bg-ink-950">
                {a?.thumbs?.[Math.floor(a.thumbs.length / 2)] ? (
                  <img src={a.thumbs[Math.floor(a.thumbs.length / 2)]} className="h-full w-full object-contain" draggable={false} />
                ) : (
                  <div className="flex h-full items-center justify-center text-ink-600">
                    <Icon name={m.video ? 'film' : 'music'} className="h-8 w-8" />
                  </div>
                )}
                <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-[10px] text-white">{formatTime(m.duration)}</span>
                {a?.proxy === 'making' && <span className="absolute left-1 top-1 animate-pulse rounded bg-black/70 px-1 text-[10px] text-amber-300">Preparing preview…</span>}
                <div className="absolute right-1 top-1 flex gap-1 opacity-0 transition group-hover:opacity-100">
                  <button className="rounded bg-accent p-1 text-white" title="Add to timeline" onClick={() => useStore.getState().addClip(m.id)}>
                    <Icon name="plus" className="h-3.5 w-3.5" />
                  </button>
                  <button
                    className="rounded bg-black/70 p-1 text-white hover:bg-red-600"
                    title={used ? 'Remove from project (also removes its clips)' : 'Remove from project'}
                    onClick={() => useStore.getState().removeMedia(m.id)}
                  >
                    <Icon name="trash" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="px-2 py-1.5">
                <div className="truncate text-xs text-ink-200">{m.name}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {describeMedia(m).map((t) => (
                    <span key={t} className={`rounded px-1 text-[10px] ${t === 'HDR' || t.endsWith('-bit') ? 'bg-amber-500/20 text-amber-300' : 'bg-ink-700 text-ink-400'}`}>
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
