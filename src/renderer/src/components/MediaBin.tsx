import { formatTime } from '@shared/timeline'
import { useStore } from '../state/project'
import { describeMedia, importPaths } from '../lib/media'
import { Icon } from './Icons'
import { MEDIA_DRAG_TYPE } from './Timeline'
import { Corners } from './ui'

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
      <div className="flex h-11 flex-none items-center justify-between pl-4 pr-2">
        <h2 className="text-xs font-medium text-fg-100">
          Media {media.length > 0 && <span className="ml-1 font-mono text-2xs text-fg-500">{media.length}</span>}
        </h2>
        <button className="btn-ghost btn-sm" onClick={onImport} title="Import videos, music or audio">
          <Icon name="plus" className="h-3.5 w-3.5" strokeWidth={2} /> Import
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-3">
        {importing > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-base-line bg-base-850 px-3 py-2.5 text-xs text-fg-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-acid" /> Reading {importing} file{importing === 1 ? '' : 's'}…
          </div>
        )}
        {!media.length && !importing && (
          <button onClick={onImport} className="group relative flex w-full flex-col items-center gap-2 rounded-lg px-3 py-10 text-center transition-colors hover:bg-base-850">
            <Corners inset={0} len={14} className="text-base-600 transition-colors group-hover:text-acid" />
            <Icon name="import" className="h-5 w-5 text-fg-500 group-hover:text-fg-100" strokeWidth={1.5} />
            <span className="text-sm text-fg-300 group-hover:text-fg-100">Import or drop media</span>
            <span className="meta">MP4 · MOV · MKV · MP3 · WAV…</span>
          </button>
        )}
        {media.map((m) => {
          const a = aux[m.id]
          const used = clips.some((c) => c.mediaId === m.id) || audioClips.some((c) => c.mediaId === m.id)
          const thumb = a?.thumbs?.[Math.floor(a.thumbs.length / 2)]
          return (
            <div
              key={m.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(MEDIA_DRAG_TYPE, m.id)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onDoubleClick={() => useStore.getState().addClip(m.id)}
              className="group cursor-grab active:cursor-grabbing"
              title="Drag to the timeline, or double-click to add"
            >
              <div className="relative aspect-video overflow-hidden rounded-md border border-base-line bg-base-975 transition-colors group-hover:border-base-600">
                {thumb ? (
                  <img src={thumb} className="h-full w-full object-contain" draggable={false} />
                ) : (
                  <div className={`flex h-full items-center justify-center ${m.video ? 'text-fg-600' : 'text-teal/70'}`}>
                    <Icon name={m.video ? 'film' : 'music'} className="h-6 w-6" strokeWidth={1.5} />
                  </div>
                )}
                <span className="absolute bottom-1.5 right-1.5 rounded-[4px] bg-black/75 px-1 py-px font-mono text-2xs text-fg-100 tabular-nums">{formatTime(m.duration)}</span>
                {used && <span className="absolute bottom-1.5 left-1.5 h-1.5 w-1.5 rounded-full bg-acid shadow-[0_0_0_2px_rgba(0,0,0,0.5)]" title="Used on the timeline" />}
                {a?.proxy === 'making' && (
                  <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-[4px] bg-black/75 px-1.5 py-px font-mono text-2xs uppercase text-warn">
                    <span className="h-1 w-1 animate-pulse rounded-full bg-warn" /> Preparing
                  </span>
                )}
                <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                  <button className="flex h-6 w-6 items-center justify-center rounded-[5px] bg-acid text-acid-ink shadow-lift" title="Add to timeline" onClick={() => useStore.getState().addClip(m.id)}>
                    <Icon name="plus" className="h-3.5 w-3.5" strokeWidth={2.5} />
                  </button>
                  <button
                    className="flex h-6 w-6 items-center justify-center rounded-[5px] bg-black/75 text-fg-200 hover:bg-danger hover:text-black"
                    title={used ? 'Remove from project (also removes its clips)' : 'Remove from project'}
                    onClick={() => useStore.getState().removeMedia(m.id)}
                  >
                    <Icon name="trash" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="px-0.5 pt-1.5">
                <div className="truncate text-xs text-fg-200" title={m.name}>
                  {m.name}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-1.5 font-mono text-2xs uppercase tracking-[0.03em]">
                  {describeMedia(m).map((t, i) => (
                    <span key={t} className={t === 'HDR' || t.endsWith('-bit') ? 'text-warn' : 'text-fg-500'}>
                      {i > 0 && <span className="mr-1.5 text-fg-600">/</span>}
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
