import { useEffect, useMemo, useRef, useState } from 'react'
import type { AudioClip, Project, TextOverlay } from '@shared/types'
import { MIN_CLIP, clipDuration, formatTime, layoutClips, timelineExtent, type ClipPlacement } from '@shared/timeline'
import { mediaById, useStore } from '../state/project'
import { Icon } from './Icons'

const HEADER_W = 96
const RULER_H = 28
const TEXT_H = 30
const VIDEO_H = 64
const AUDIO_H = 44
const SNAP_PX = 8
export const MEDIA_DRAG_TYPE = 'application/x-clipnship-media'

function snapPoints(p: Project, playhead: number, excludeId?: string): number[] {
  const pts = [0, playhead]
  for (const l of layoutClips(p.clips)) pts.push(l.start, l.end)
  for (const a of p.audioClips) if (a.id !== excludeId) pts.push(a.start, a.start + clipDuration(a))
  for (const t of p.texts) if (t.id !== excludeId) pts.push(t.start, t.end)
  return pts
}

function snapTime(t: number, pts: number[], pps: number, enabled: boolean): number {
  if (!enabled) return t
  let best = t
  let bestD = SNAP_PX / pps
  for (const p of pts) {
    const d = Math.abs(p - t)
    if (d < bestD) {
      bestD = d
      best = p
    }
  }
  return best
}

/** Pointer drag helper that reports horizontal/vertical movement since pointerdown. */
function startDrag(e: React.PointerEvent, onMove: (dx: number, dy: number, ev: PointerEvent) => void, onUp?: () => void) {
  e.stopPropagation()
  e.preventDefault()
  const sx = e.clientX
  const sy = e.clientY
  const move = (ev: PointerEvent) => onMove(ev.clientX - sx, ev.clientY - sy, ev)
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    onUp?.()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

function tickStep(pps: number): number {
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  return steps.find((s) => s * pps >= 70) ?? 1200
}

export function Timeline() {
  const project = useStore((s) => s.project)
  const pps = useStore((s) => s.pxPerSec)
  const selection = useStore((s) => s.selection)
  const snap = useStore((s) => s.snap)
  const aux = useStore((s) => s.aux)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [viewW, setViewW] = useState(800)
  const [reorder, setReorder] = useState<{ from: number; to: number; x: number } | null>(null)
  const [dropHint, setDropHint] = useState<{ track: 'video' | 'audio'; x: number; audioTrack?: number } | null>(null)

  const layout = useMemo(() => layoutClips(project.clips), [project.clips])
  const extent = timelineExtent(project)
  const audioTracks = Math.max(1, ...project.audioClips.map((a) => a.track + 2))
  const width = Math.max(viewW - HEADER_W, (extent + 10) * pps)
  const step = tickStep(pps)
  const s = useStore.getState

  useEffect(() => {
    const el = scrollRef.current!
    const ro = new ResizeObserver(() => setViewW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const timeAt = (clientX: number) => {
    const el = scrollRef.current!
    const r = el.getBoundingClientRect()
    return Math.max(0, (clientX - r.left - HEADER_W + el.scrollLeft) / pps)
  }

  const seekDrag = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    s().setPlayhead(timeAt(e.clientX))
    startDrag(e, (_dx, _dy, ev) => s().setPlayhead(snapTime(timeAt(ev.clientX), snapPoints(s().project, -1), pps, s().snap && ev.shiftKey)))
  }

  const fit = () => {
    const w = (scrollRef.current?.clientWidth ?? 800) - HEADER_W - 40
    s().setZoom(extent > 0 ? w / extent : 60)
  }

  // ctrl + wheel zooms around the pointer
  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return
    const el = scrollRef.current!
    const t = timeAt(e.clientX)
    const next = Math.max(2, Math.min(600, pps * (e.deltaY < 0 ? 1.2 : 1 / 1.2)))
    s().setZoom(next)
    requestAnimationFrame(() => {
      const r = el.getBoundingClientRect()
      el.scrollLeft = t * next - (e.clientX - r.left - HEADER_W)
    })
  }

  // ---------- video clip interactions ----------
  const dropIndexAt = (t: number) => {
    let idx = layout.length
    for (const l of layout) if (t < (l.start + l.end) / 2) return l.index
    return idx
  }

  const onClipDown = (e: React.PointerEvent, pl: ClipPlacement) => {
    if (e.button !== 0) return
    s().select({ kind: 'clip', id: pl.clip.id })
    let moved = false
    startDrag(
      e,
      (dx, _dy, ev) => {
        if (!moved && Math.abs(dx) < 5) return
        moved = true
        const to = dropIndexAt(timeAt(ev.clientX))
        const x = to < layout.length ? layout[to].start * pps : (layout[layout.length - 1]?.end ?? 0) * pps
        setReorder({ from: pl.index, to, x })
      },
      () => {
        setReorder((r) => {
          if (r && r.to !== r.from && r.to !== r.from + 1) s().moveClip(r.from, r.to)
          return null
        })
        if (!moved) s().setPlayhead(Math.max(s().playhead, 0))
      }
    )
  }

  const onTrim = (e: React.PointerEvent, pl: ClipPlacement, edge: 'in' | 'out') => {
    const m = mediaById(project, pl.clip.mediaId)
    if (!m) return
    s().select({ kind: 'clip', id: pl.clip.id })
    const start = { in: pl.clip.in, out: pl.clip.out }
    const key = `trim-${pl.clip.id}-${Date.now()}`
    startDrag(e, (dx) => {
      const delta = (dx / pps) * pl.clip.speed
      if (edge === 'in') s().updateClip(pl.clip.id, { in: Math.max(0, Math.min(start.out - MIN_CLIP, start.in + delta)) }, key)
      else s().updateClip(pl.clip.id, { out: Math.min(m.duration, Math.max(start.in + MIN_CLIP, start.out + delta)) }, key)
    })
  }

  // ---------- audio clip interactions ----------
  const onAudioDown = (e: React.PointerEvent, a: AudioClip, mode: 'move' | 'in' | 'out') => {
    if (e.button !== 0) return
    s().select({ kind: 'audio', id: a.id })
    const m = mediaById(project, a.mediaId)!
    const start = { ...a }
    const key = `audio-${a.id}-${Date.now()}`
    const pts = snapPoints(project, s().playhead, a.id)
    startDrag(e, (dx, dy) => {
      const d = dx / pps
      if (mode === 'move') {
        let ns = Math.max(0, start.start + d)
        const len = clipDuration(start)
        const sEdge = snapTime(ns, pts, pps, snap)
        const eEdge = snapTime(ns + len, pts, pps, snap)
        if (sEdge !== ns) ns = sEdge
        else if (eEdge !== ns + len) ns = eEdge - len
        const track = Math.max(0, start.track + Math.round(dy / AUDIO_H))
        s().updateAudio(a.id, { start: Math.max(0, ns), track }, key)
      } else if (mode === 'in') {
        const nin = Math.max(0, Math.min(start.out - MIN_CLIP, start.in + d))
        const shift = nin - start.in
        if (start.start + shift < 0) return
        s().updateAudio(a.id, { in: nin, start: start.start + shift }, key)
      } else {
        const endT = snapTime(start.start + (start.out - start.in) + d, pts, pps, snap)
        s().updateAudio(a.id, { out: Math.min(m.duration, Math.max(start.in + MIN_CLIP, start.in + endT - start.start)) }, key)
      }
    })
  }

  // ---------- text interactions ----------
  const onTextDown = (e: React.PointerEvent, t: TextOverlay, mode: 'move' | 'in' | 'out') => {
    if (e.button !== 0) return
    s().select({ kind: 'text', id: t.id })
    const start = { ...t }
    const key = `text-${t.id}-${Date.now()}`
    const pts = snapPoints(project, s().playhead, t.id)
    startDrag(e, (dx) => {
      const d = dx / pps
      if (mode === 'move') {
        const len = start.end - start.start
        let ns = Math.max(0, start.start + d)
        const sEdge = snapTime(ns, pts, pps, snap)
        const eEdge = snapTime(ns + len, pts, pps, snap)
        if (sEdge !== ns) ns = sEdge
        else if (eEdge !== ns + len) ns = eEdge - len
        s().updateText(t.id, { start: Math.max(0, ns), end: Math.max(0, ns) + len }, key)
      } else if (mode === 'in') {
        s().updateText(t.id, { start: Math.max(0, Math.min(start.end - MIN_CLIP, snapTime(start.start + d, pts, pps, snap))) }, key)
      } else {
        s().updateText(t.id, { end: Math.max(start.start + MIN_CLIP, snapTime(start.end + d, pts, pps, snap)) }, key)
      }
    })
  }

  // ---------- drops from the media bin ----------
  const onDragOver = (e: React.DragEvent, track: 'video' | 'audio', audioTrack?: number) => {
    if (!e.dataTransfer.types.includes(MEDIA_DRAG_TYPE)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    const t = timeAt(e.clientX)
    if (track === 'video') {
      const idx = dropIndexAt(t)
      const x = idx < layout.length ? layout[idx].start * pps : (layout[layout.length - 1]?.end ?? 0) * pps
      setDropHint({ track, x })
    } else setDropHint({ track, x: snapTime(t, snapPoints(project, s().playhead), pps, snap) * pps, audioTrack })
  }
  const onDrop = (e: React.DragEvent, track: 'video' | 'audio', audioTrack?: number) => {
    const id = e.dataTransfer.getData(MEDIA_DRAG_TYPE)
    setDropHint(null)
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    const m = mediaById(project, id)
    if (!m) return
    const t = timeAt(e.clientX)
    if (track === 'video' && m.video) s().addClip(id, dropIndexAt(t))
    else if (m.audio) s().addAudioClip(id, snapTime(t, snapPoints(project, s().playhead), pps, snap), track === 'audio' ? audioTrack : undefined)
  }

  const ticks: number[] = []
  for (let t = 0; t * pps < width; t += step) ticks.push(t)
  const totalH = RULER_H + TEXT_H + VIDEO_H + audioTracks * AUDIO_H + 8

  return (
    <div className="flex h-full flex-col">
      <Toolbar fit={fit} />
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto" onWheel={onWheel} onDragLeave={() => setDropHint(null)}>
        <div className="relative" style={{ width: width + HEADER_W, height: totalH }}>
          {/* track headers */}
          <div className="sticky left-0 z-30 float-left h-full border-r border-base-line bg-base-900" style={{ width: HEADER_W }}>
            <div className="sticky top-0 z-10 border-b border-base-line bg-base-900" style={{ height: RULER_H }} />
            <TrackLabel h={TEXT_H} icon="text" label="Text" color="text-sand" />
            <TrackLabel h={VIDEO_H} icon="film" label="Video" color="text-fg-300" />
            {Array.from({ length: audioTracks }, (_, i) => (
              <TrackLabel key={i} h={AUDIO_H} icon="music" label={`Audio ${i + 1}`} color="text-teal" />
            ))}
          </div>

          <div className="absolute top-0" style={{ left: HEADER_W, width }}>
            {/* ruler */}
            <div
              className="sticky top-0 z-20 cursor-pointer border-b border-base-line bg-base-900"
              style={{
                height: RULER_H,
                backgroundImage: `repeating-linear-gradient(to right, #2C2C27 0 1px, transparent 1px ${(step * pps) / 5}px)`,
                backgroundSize: '100% 4px',
                backgroundPosition: '0 100%',
                backgroundRepeat: 'no-repeat'
              }}
              onPointerDown={seekDrag}
            >
              {ticks.map((t) => (
                <div key={t} className="absolute bottom-0 h-[9px] border-l border-base-600 pl-1.5 font-mono text-2xs leading-none text-fg-500" style={{ left: t * pps }}>
                  <span className="absolute -top-3 left-1.5 tabular-nums">
                  {formatTime(t).replace(/\.\d$/, step < 1 ? formatTime(t).slice(-2) : '')}
                  </span>
                </div>
              ))}
            </div>

            {/* text track */}
            <div className="relative border-b border-base-line" style={{ height: TEXT_H }} onPointerDown={(e) => (e.target === e.currentTarget ? (s().select(null), seekDrag(e)) : undefined)}>
              {project.texts.map((t) => (
                <div
                  key={t.id}
                  className={`absolute top-[5px] flex h-5 cursor-grab items-center gap-1 overflow-hidden rounded-[4px] border px-2 text-[11px] ${selection?.id === t.id ? 'z-10 border-acid bg-sand/30 text-fg-100 shadow-[0_0_0_1px_#C8F53C]' : 'border-sand/35 bg-sand/[0.14] text-sand hover:bg-sand/20'}`}
                  style={{ left: t.start * pps, width: Math.max(6, (t.end - t.start) * pps) }}
                  onPointerDown={(e) => onTextDown(e, t, 'move')}
                >
                  <Icon name="text" className="h-3 w-3 flex-none opacity-70" />
                  <span className="truncate">{t.text.split('\n')[0] || 'Text'}</span>
                  <Edge side="left" active={selection?.id === t.id} onPointerDown={(e) => onTextDown(e, t, 'in')} />
                  <Edge side="right" active={selection?.id === t.id} onPointerDown={(e) => onTextDown(e, t, 'out')} />
                </div>
              ))}
            </div>

            {/* video track */}
            <div
              className="relative border-b border-base-line bg-base-950/40"
              style={{ height: VIDEO_H }}
              onPointerDown={(e) => (e.target === e.currentTarget ? (s().select(null), seekDrag(e)) : undefined)}
              onDragOver={(e) => onDragOver(e, 'video')}
              onDrop={(e) => onDrop(e, 'video')}
            >
              {layout.map((pl) => (
                <VideoClipView
                  key={pl.clip.id}
                  pl={pl}
                  pps={pps}
                  name={mediaById(project, pl.clip.mediaId)?.name ?? 'Missing'}
                  thumbs={aux[pl.clip.mediaId]?.thumbs}
                  mediaDuration={mediaById(project, pl.clip.mediaId)?.duration ?? 1}
                  selected={selection?.id === pl.clip.id}
                  dragging={reorder?.from === pl.index}
                  onDown={(e) => onClipDown(e, pl)}
                  onTrim={(e, edge) => onTrim(e, pl, edge)}
                />
              ))}
              {!layout.length && (
                <div className="pointer-events-none absolute inset-y-1.5 left-1.5 flex w-72 items-center gap-2 rounded-[5px] border border-dashed border-base-700 px-3 text-xs text-fg-500">
                  <Icon name="film" className="h-3.5 w-3.5" /> Drag videos here from Media
                </div>
              )}
              {reorder && <InsertMarker x={reorder.x} />}
              {dropHint?.track === 'video' && <InsertMarker x={dropHint.x} />}
            </div>

            {/* audio tracks */}
            {Array.from({ length: audioTracks }, (_, track) => (
              <div
                key={track}
                className="relative border-b border-base-line"
                style={{ height: AUDIO_H }}
                onPointerDown={(e) => (e.target === e.currentTarget ? (s().select(null), seekDrag(e)) : undefined)}
                onDragOver={(e) => onDragOver(e, 'audio', track)}
                onDrop={(e) => onDrop(e, 'audio', track)}
              >
                {project.audioClips
                  .filter((a) => a.track === track)
                  .map((a) => (
                    <AudioClipView
                      key={a.id}
                      a={a}
                      pps={pps}
                      name={mediaById(project, a.mediaId)?.name ?? 'Missing'}
                      peaks={aux[a.mediaId]?.waveform}
                      selected={selection?.id === a.id}
                      onDown={(e, mode) => onAudioDown(e, a, mode)}
                    />
                  ))}
                {dropHint?.track === 'audio' && dropHint.audioTrack === track && <InsertMarker x={dropHint.x} />}
              </div>
            ))}

            <Playhead pps={pps} scrollRef={scrollRef} onPointerDown={seekDrag} />
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * The playhead line. It is the only part of the timeline that changes every frame during
 * playback, so it subscribes to the playhead by itself and moves with a transform.
 */
function Playhead({ pps, scrollRef, onPointerDown }: { pps: number; scrollRef: React.RefObject<HTMLDivElement>; onPointerDown: (e: React.PointerEvent) => void }) {
  const playhead = useStore((s) => s.playhead)
  const playing = useStore((s) => s.playing)
  const x = playhead * pps
  // keep it in view while playing
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !playing) return
    if (x > el.scrollLeft + el.clientWidth - HEADER_W - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 80)
  }, [x, playing, scrollRef])
  return (
    <div className="pointer-events-none absolute left-0 top-0 z-30 h-full will-change-transform" style={{ transform: `translateX(${x}px)` }}>
      <div
        className="pointer-events-auto absolute -left-[6px] top-[9px] h-[15px] w-3 cursor-ew-resize bg-acid"
        style={{ clipPath: 'polygon(0 0, 100% 0, 100% 62%, 50% 100%, 0 62%)' }}
        onPointerDown={onPointerDown}
      />
      <div className="absolute left-[-0.5px] top-[22px] bottom-0 w-px bg-acid shadow-[0_0_6px_rgba(200,245,60,0.45)]" />
    </div>
  )
}

function TrackLabel({ h, icon, label, color }: { h: number; icon: string; label: string; color: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-base-line px-3 text-xs text-fg-500" style={{ height: h }}>
      <Icon name={icon} className={`h-3.5 w-3.5 ${color}`} />
      {label}
    </div>
  )
}

/** Where a dragged clip / media item will land. */
function InsertMarker({ x }: { x: number }) {
  return (
    <div className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 rounded-full bg-acid shadow-[0_0_8px_rgba(200,245,60,0.6)]" style={{ left: x }}>
      <span className="absolute -left-[3px] -top-px h-2 w-2 rounded-full bg-acid" />
    </div>
  )
}

/** Trim handle. On the selected clip it shows as a solid acid bracket. */
function Edge({ side, active, onPointerDown }: { side: 'left' | 'right'; active?: boolean; onPointerDown: (e: React.PointerEvent) => void }) {
  return (
    <div
      className={`group/edge absolute top-0 z-10 flex h-full w-2 cursor-ew-resize items-center justify-center transition-colors ${side === 'left' ? 'left-0' : 'right-0'} ${
        active ? 'bg-acid' : 'bg-white/0 hover:bg-white/30'
      }`}
      onPointerDown={onPointerDown}
    >
      {active && <span className="h-1/3 w-px rounded-full bg-acid-ink/60" />}
    </div>
  )
}

function VideoClipView(props: {
  pl: ClipPlacement
  pps: number
  name: string
  thumbs?: string[]
  mediaDuration: number
  selected: boolean
  dragging: boolean
  onDown: (e: React.PointerEvent) => void
  onTrim: (e: React.PointerEvent, edge: 'in' | 'out') => void
}) {
  const { pl, pps, thumbs } = props
  const w = Math.max(4, (pl.end - pl.start) * pps)
  const tileW = 96
  const tiles = Math.max(1, Math.ceil(w / tileW))
  return (
    <div
      className={`absolute top-1 h-[56px] cursor-grab overflow-hidden rounded-[5px] bg-clip ${props.selected ? 'z-10 shadow-[0_0_0_1.5px_#C8F53C]' : 'shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)] hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]'} ${props.dragging ? 'opacity-40' : ''}`}
      style={{ left: pl.start * pps, width: w }}
      onPointerDown={props.onDown}
    >
      <div className="pointer-events-none absolute inset-0 flex">
        {thumbs?.length
          ? Array.from({ length: tiles }, (_, i) => {
              const srcT = pl.clip.in + ((i + 0.5) * tileW / pps) * pl.clip.speed
              const idx = Math.max(0, Math.min(thumbs.length - 1, Math.floor((srcT / props.mediaDuration) * thumbs.length)))
              return <img key={i} src={thumbs[idx]} className="h-full flex-none object-cover opacity-75" style={{ width: tileW }} draggable={false} />
            })
          : null}
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1.5 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-2.5 pb-2 pt-1 text-[11px] text-fg-100">
        <span className="truncate">{props.name}</span>
        {pl.clip.speed !== 1 && <span className="rounded-[3px] bg-black/60 px-1 font-mono text-2xs">{pl.clip.speed}×</span>}
        {pl.clip.muted && <Icon name="mute" className="h-3 w-3 flex-none text-danger" />}
      </div>
      {pl.index > 0 && pl.clip.transitionIn && (
        <div
          className="pointer-events-none absolute bottom-1 left-2.5 rounded-[3px] bg-black/70 px-1 font-mono text-2xs uppercase tracking-[0.03em] text-acid"
          title={`${pl.clip.transitionIn.type} transition`}
        >
          ⟋ {pl.clip.transitionIn.type}
        </div>
      )}
      <Edge side="left" active={props.selected} onPointerDown={(e) => props.onTrim(e, 'in')} />
      <Edge side="right" active={props.selected} onPointerDown={(e) => props.onTrim(e, 'out')} />
    </div>
  )
}

function AudioClipView(props: {
  a: AudioClip
  pps: number
  name: string
  peaks?: number[]
  selected: boolean
  onDown: (e: React.PointerEvent, mode: 'move' | 'in' | 'out') => void
}) {
  const { a, pps, peaks } = props
  const w = Math.max(4, clipDuration(a) * pps)
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c || !peaks?.length) return
    const W = Math.min(4000, Math.ceil(w))
    c.width = W
    c.height = 36
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, W, 36)
    ctx.fillStyle = 'rgba(76,194,166,0.75)'
    for (let x = 0; x < W; x++) {
      const t = a.in + (x / W) * (a.out - a.in)
      const v = peaks[Math.min(peaks.length - 1, Math.floor(t * 20))] ?? 0
      const h = Math.max(1, v * 34 * a.volume)
      ctx.fillRect(x, 18 - h / 2, 1, h)
    }
  }, [peaks, w, a.in, a.out, a.volume])
  return (
    <div
      className={`absolute top-1 h-[36px] cursor-grab overflow-hidden rounded-[5px] border ${props.selected ? 'z-10 border-acid bg-teal/20 shadow-[0_0_0_0.5px_#C8F53C]' : 'border-teal/30 bg-teal/[0.1] hover:bg-teal/[0.15]'}`}
      style={{ left: a.start * pps, width: w }}
      onPointerDown={(e) => props.onDown(e, 'move')}
    >
      <canvas ref={ref} className="pointer-events-none absolute inset-0 h-full w-full" />
      <div className="pointer-events-none absolute left-2.5 top-0.5 truncate text-2xs text-fg-200">{props.name}</div>
      <Edge side="left" active={props.selected} onPointerDown={(e) => props.onDown(e, 'in')} />
      <Edge side="right" active={props.selected} onPointerDown={(e) => props.onDown(e, 'out')} />
    </div>
  )
}

function Toolbar({ fit }: { fit: () => void }) {
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const selection = useStore((s) => s.selection)
  const snap = useStore((s) => s.snap)
  const pps = useStore((s) => s.pxPerSec)
  const st = useStore.getState
  const zoomPos = Math.round((Math.log(pps / 2) / Math.log(300)) * 100)
  return (
    <div className="flex h-10 items-center gap-0.5 border-b border-base-line px-2">
      <button className="btn-icon" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => st().undo()}>
        <Icon name="undo" />
      </button>
      <button className="btn-icon" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={() => st().redo()}>
        <Icon name="redo" />
      </button>
      <div className="hairline mx-2" />
      <button className="btn-ghost h-7 px-2" title="Split at playhead (S)" onClick={() => st().splitAtPlayhead()}>
        <Icon name="scissors" className="h-3.5 w-3.5" /> Split <kbd className="kbd ml-0.5 h-4 min-w-4 border-b text-[9px]">S</kbd>
      </button>
      <button className="btn-ghost h-7 px-2" title="Add text at playhead (T)" onClick={() => st().addText()}>
        <Icon name="text" className="h-3.5 w-3.5" /> Text <kbd className="kbd ml-0.5 h-4 min-w-4 border-b text-[9px]">T</kbd>
      </button>
      <button className="btn-ghost h-7 px-2 hover:!text-danger" title="Delete selected (Del)" disabled={!selection} onClick={() => st().deleteSelection()}>
        <Icon name="trash" className="h-3.5 w-3.5" /> Delete
      </button>
      <div className="flex-1" />
      <button className={`btn-ghost h-7 px-2 ${snap ? 'on' : ''}`} title="Snap to clip edges and the playhead" onClick={() => st().toggleSnap()}>
        <Icon name="magnet" className="h-3.5 w-3.5" /> Snap
      </button>
      <div className="hairline mx-2" />
      <button className="btn-icon btn-sm" title="Zoom out" onClick={() => st().setZoom(pps / 1.4)}>
        <Icon name="minus" className="h-3.5 w-3.5" />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        value={zoomPos}
        style={{ ['--p' as string]: `${zoomPos}%` }}
        onChange={(e) => st().setZoom(2 * Math.pow(300, Number(e.target.value) / 100))}
        className="mx-1 w-24"
        title="Zoom (Ctrl+wheel)"
      />
      <button className="btn-icon btn-sm" title="Zoom in" onClick={() => st().setZoom(pps * 1.4)}>
        <Icon name="plus" className="h-3.5 w-3.5" />
      </button>
      <button className="btn-icon btn-sm" title="Zoom to fit" onClick={fit}>
        <Icon name="zoomfit" className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
