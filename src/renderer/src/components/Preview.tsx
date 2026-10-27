import { useEffect, useRef, useState } from 'react'
import type { CropRect, MediaInfo, VideoClip } from '@shared/types'
import { activeTexts, clipDuration, formatTime, layoutClips, sourceTime, timelineExtent, type ClipPlacement } from '@shared/timeline'
import { useStore } from '../state/project'
import { previewUrl } from '../lib/media'
import { drawClipFrame, drawText, fadeAlpha, type Box } from '../lib/render'
import { Icon } from './Icons'

/** Hidden <video>/<audio> elements, one per media file, reused across clips. */
function usePool(media: MediaInfo[], aux: ReturnType<typeof useStore.getState>['aux']) {
  const videos = useRef(new Map<string, HTMLVideoElement>())
  const audios = useRef(new Map<string, HTMLAudioElement>())
  useEffect(() => {
    for (const m of media) {
      const url = previewUrl(m)
      if (m.video) {
        let el = videos.current.get(m.id)
        if (!el) {
          el = document.createElement('video')
          el.preload = 'auto'
          el.playsInline = true
          el.muted = true
          // Chromium may not decode a frame until the first seek, so nudge it once data arrives.
          el.addEventListener('loadeddata', () => {
            if (el!.paused && el!.currentTime === 0) el!.currentTime = 0.001
          })
          videos.current.set(m.id, el)
        }
        if (url && el.dataset.src !== url) {
          el.dataset.src = url
          el.src = url
        }
      }
      if (m.audio) {
        let el = audios.current.get(m.id)
        if (!el) {
          el = document.createElement('audio')
          el.preload = 'auto'
          audios.current.set(m.id, el)
        }
        if (url && el.dataset.src !== url) {
          el.dataset.src = url
          el.src = url
        }
      }
    }
    for (const [id, el] of videos.current) if (!media.some((m) => m.id === id)) (el.pause(), videos.current.delete(id))
    for (const [id, el] of audios.current) if (!media.some((m) => m.id === id)) (el.pause(), audios.current.delete(id))
  }, [media, aux])
  const testHook = (window as unknown as { __test?: Record<string, unknown> }).__test
  if (testHook) testHook.videos = videos.current
  return { videos, audios }
}

/**
 * Keeps a media element at `target` (seconds in its file). Seeks never stack up: while one is
 * still running the next request waits, so the newest position wins when scrubbing.
 * `force` seeks even for tiny jumps (the user moved the playhead).
 */
function sync(el: HTMLMediaElement, target: number, playing: boolean, rate = 1, force = false) {
  if (el.readyState < 1) return
  const off = Math.abs(el.currentTime - target)
  if (playing) {
    if (Math.abs(el.playbackRate - rate) > 1e-3) el.playbackRate = rate
    if (!el.seeking && (off > 0.3 || (force && off > 0.02))) el.currentTime = target
    if (el.paused) el.play().catch(() => {})
  } else {
    if (!el.paused) el.pause()
    if (off > 0.02 && !el.seeking) el.currentTime = target
  }
}

export function Preview() {
  const project = useStore((s) => s.project)
  const aux = useStore((s) => s.aux)
  const playing = useStore((s) => s.playing)
  const cropMode = useStore((s) => s.cropMode)
  const selection = useStore((s) => s.selection)
  const { videos, audios } = usePool(project.media, aux)
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textBoxes = useRef(new Map<string, Box>())
  const frameBox = useRef<Box | null>(null)
  const [view, setView] = useState({ w: 640, h: 360 })
  const { width: W0, height: H0 } = project.settings

  // fit the canvas to the panel while keeping the project aspect ratio
  useEffect(() => {
    const el = wrapRef.current!
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      const k = Math.min(r.width / W0, r.height / H0)
      setView({ w: Math.max(1, Math.floor(W0 * k)), h: Math.max(1, Math.floor(H0 * k)) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [W0, H0])

  // One loop per frame: advance the playback clock, keep the media elements in step, draw.
  // While playing, the clock follows the visible video (so they never drift apart and fight
  // with seeks) and waits while that video is seeking or buffering. Moving the playhead while
  // playing is a seek: playback carries on from the new spot.
  useEffect(() => {
    let raf = 0
    let lastNow = performance.now()
    let written = useStore.getState().playhead
    let layoutFor: VideoClip[] | null = null
    let layout: ClipPlacement[] = []
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      const st = useStore.getState()
      const { project: p, playing: isPlaying, cropMode: crop, selection: sel } = st
      const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000))
      lastNow = now
      if (layoutFor !== p.clips) {
        layoutFor = p.clips
        layout = layoutClips(p.clips)
      }

      let t = st.playhead
      const jumped = Math.abs(t - written) > 1e-6
      if (isPlaying && !jumped) {
        const at = layout.filter((l) => t >= l.start && t < l.end)
        const lead = at[at.length - 1]
        const el = lead && videos.current.get(lead.clip.mediaId)
        const waiting = !!el && (el.seeking || el.readyState < 3)
        if (!waiting) {
          let next = t + dt
          if (el && !el.paused) {
            const vt = lead.start + (el.currentTime - lead.clip.in) / lead.clip.speed
            if (Math.abs(vt - next) < 0.3) next += (vt - next) * 0.15
          }
          t = Math.max(t, next)
        }
        const end = timelineExtent(p)
        if (t >= end) {
          t = end
          useStore.setState({ playhead: end, playing: false })
        } else useStore.setState({ playhead: t })
      }
      written = t
      const playingNow = isPlaying && useStore.getState().playing

      const canvas = canvasRef.current
      if (!canvas) return
      const dpr = window.devicePixelRatio || 1
      const W = Math.min(p.settings.width, Math.round(view.w * dpr))
      const H = Math.round((W * p.settings.height) / p.settings.width)
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W
        canvas.height = H
      }
      const ctx = canvas.getContext('2d', { alpha: false })!
      ctx.fillStyle = p.settings.background
      ctx.fillRect(0, 0, W, H)

      const active = layout.filter((l) => t >= l.start && t < l.end)
      const usedVideos = new Set<string>()
      frameBox.current = null
      active.forEach((pl, i) => {
        const el = videos.current.get(pl.clip.mediaId)
        if (!el) return
        // if both sides of a transition use the same file, only the incoming clip is shown
        if (usedVideos.has(pl.clip.mediaId) && i > 0) return
        if (active.length > 1 && i === 0 && active[1].clip.mediaId === pl.clip.mediaId) return
        usedVideos.add(pl.clip.mediaId)
        const local = t - pl.start
        const D = clipDuration(pl.clip)
        sync(el, sourceTime(pl, t), playingNow, pl.clip.speed, jumped)
        el.muted = pl.clip.muted
        el.volume = Math.min(1, pl.clip.volume)
        let alpha = fadeAlpha(pl.clip, local, D)
        if (i === 1 && pl.clip.transitionIn) alpha *= Math.min(1, local / Math.max(0.01, active[0].end - pl.start))
        const isSel = sel?.kind === 'clip' && sel.id === pl.clip.id
        // In crop mode the selected clip is shown whole and upright, so the crop box maps 1:1 onto it.
        const cropping = crop && isSel
        const shown = cropping ? { ...pl.clip, rotate: 0 as const, flipH: false, flipV: false, fit: 'contain' as const } : pl.clip
        const box = drawClipFrame(ctx, el, shown, W, H, { alpha: cropping ? 1 : alpha, ignoreCrop: cropping, fast: playingNow })
        if (isSel) frameBox.current = box
      })
      for (const [id, el] of videos.current) if (!usedVideos.has(id) && !el.paused) el.pause()

      // music / voice-over tracks
      const usedAudio = new Set<string>()
      for (const a of p.audioClips) {
        const el = audios.current.get(a.mediaId)
        if (!el || usedAudio.has(a.mediaId)) continue
        const local = t - a.start
        if (local < 0 || local >= clipDuration(a)) continue
        usedAudio.add(a.mediaId)
        let v = a.volume
        if (a.fadeIn > 0) v *= Math.min(1, local / a.fadeIn)
        if (a.fadeOut > 0) v *= Math.min(1, (clipDuration(a) - local) / a.fadeOut)
        el.volume = Math.max(0, Math.min(1, v))
        sync(el, a.in + local, playingNow, 1, jumped)
      }
      for (const [id, el] of audios.current) if (!usedAudio.has(id) && !el.paused) el.pause()

      textBoxes.current.clear()
      for (const tx of activeTexts(p.texts, t)) textBoxes.current.set(tx.id, drawText(ctx, tx, W, H, t))
      if (sel?.kind === 'text' && textBoxes.current.has(sel.id)) {
        const b = textBoxes.current.get(sel.id)!
        ctx.save()
        ctx.strokeStyle = '#9b85ff'
        ctx.lineWidth = Math.max(1, W / 640)
        ctx.setLineDash([6, 4])
        ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8)
        ctx.restore()
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [view, videos, audios])

  // ---- direct manipulation: drag text, crop box ----
  const toCanvas = (e: React.PointerEvent) => {
    const c = canvasRef.current!
    const r = c.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height, c }
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (cropMode) return
    const { x, y, c } = toCanvas(e)
    const hit = [...textBoxes.current.entries()].reverse().find(([, b]) => x >= b.x - 6 && x <= b.x + b.w + 6 && y >= b.y - 6 && y <= b.y + b.h + 6)
    if (!hit) return
    const [id] = hit
    const t = useStore.getState().project.texts.find((tx) => tx.id === id)!
    useStore.getState().select({ kind: 'text', id })
    const start = { x, y, tx: t.x, ty: t.y }
    const key = `drag-text-${id}-${Date.now()}`
    const move = (ev: PointerEvent) => {
      const r = c.getBoundingClientRect()
      const nx = ((ev.clientX - r.left) / r.width) * c.width
      const ny = ((ev.clientY - r.top) / r.height) * c.height
      let fx = start.tx + (nx - start.x) / c.width
      let fy = start.ty + (ny - start.y) / c.height
      if (Math.abs(fx - 0.5) < 0.015) fx = 0.5
      if (Math.abs(fy - 0.5) < 0.015) fy = 0.5
      useStore.getState().updateText(id, { x: clamp01(fx), y: clamp01(fy) }, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const selClip = selection?.kind === 'clip' ? project.clips.find((c) => c.id === selection.id) : undefined
  const st = useStore.getState

  return (
    <div className="flex h-full flex-col">
      <div ref={wrapRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        <div className="relative shadow-2xl shadow-black/60" style={{ width: view.w, height: view.h }}>
          <canvas ref={canvasRef} className="block h-full w-full" onPointerDown={onPointerDown} />
          {cropMode && selClip && <CropOverlay clipId={selClip.id} crop={selClip.crop} frame={frameBox} canvas={canvasRef} />}
          {!project.clips.length && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-ink-400">
              <Icon name="film" className="h-10 w-10 opacity-50" />
              <p className="text-sm">Import a video to get started</p>
              <p className="text-xs opacity-70">Drop files anywhere in the window</p>
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center justify-center gap-3 py-2 text-ink-200">
        <button className="btn-icon" title="Back 5s (J)" onClick={() => st().setPlayhead(st().playhead - 5)}>
          <Icon name="back" />
        </button>
        <button
          className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-white hover:bg-accent-soft"
          title="Play / pause (Space)"
          onClick={() => useStore.getState().setPlaying(!playing)}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button className="btn-icon" title="Forward 5s (L)" onClick={() => st().setPlayhead(st().playhead + 5)}>
          <Icon name="forward" />
        </button>
        <TimeReadout />
      </div>
    </div>
  )
}

/** Current / total time. Its own component so only this text re-renders every frame. */
function TimeReadout() {
  const playhead = useStore((s) => s.playhead)
  const fps = useStore((s) => s.project.settings.fps)
  const end = useStore((s) => timelineExtent(s.project))
  return (
    <span className="ml-2 w-44 font-mono text-xs tabular-nums text-ink-400">
      <span className="text-ink-200">{formatTime(playhead, true, fps)}</span> / {formatTime(end, true, fps)}
    </span>
  )
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

function CropOverlay(props: {
  clipId: string
  crop: CropRect | null
  frame: React.MutableRefObject<Box | null>
  canvas: React.RefObject<HTMLCanvasElement>
}) {
  const [box, setBox] = useState<Box | null>(null)
  useEffect(() => {
    let raf = 0
    const poll = () => {
      const f = props.frame.current
      const c = props.canvas.current
      if (f && c) {
        const k = c.getBoundingClientRect().width / c.width
        const b = { x: f.x * k, y: f.y * k, w: f.w * k, h: f.h * k }
        setBox((old) => (old && Math.abs(old.x - b.x) + Math.abs(old.w - b.w) + Math.abs(old.y - b.y) < 0.5 ? old : b))
      }
      raf = requestAnimationFrame(poll)
    }
    raf = requestAnimationFrame(poll)
    return () => cancelAnimationFrame(raf)
  }, [props.frame, props.canvas])

  if (!box) return null
  const c = props.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  const drag = (mode: 'move' | 'nw' | 'ne' | 'sw' | 'se') => (e: React.PointerEvent) => {
    e.stopPropagation()
    const sx = e.clientX
    const sy = e.clientY
    const start = { ...c }
    const key = `crop-${props.clipId}-${Date.now()}`
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / box.w
      const dy = (ev.clientY - sy) / box.h
      let { x, y, w, h } = start
      if (mode === 'move') {
        x = Math.max(0, Math.min(1 - w, x + dx))
        y = Math.max(0, Math.min(1 - h, y + dy))
      } else {
        if (mode.includes('w')) {
          const nx = Math.max(0, Math.min(x + w - 0.05, x + dx))
          w = w + (x - nx)
          x = nx
        }
        if (mode.includes('e')) w = Math.max(0.05, Math.min(1 - x, w + dx))
        if (mode.includes('n')) {
          const ny = Math.max(0, Math.min(y + h - 0.05, y + dy))
          h = h + (y - ny)
          y = ny
        }
        if (mode.includes('s')) h = Math.max(0.05, Math.min(1 - y, h + dy))
      }
      useStore.getState().updateClip(props.clipId, { crop: { x, y, w, h } }, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const r = { left: box.x + c.x * box.w, top: box.y + c.y * box.h, width: c.w * box.w, height: c.h * box.h }
  const handle = 'absolute h-3 w-3 rounded-sm border border-white bg-accent'
  return (
    <div className="absolute inset-0">
      <div className="absolute border-2 border-white/90" style={{ ...r, boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)', cursor: 'move' }} onPointerDown={drag('move')}>
        <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
          {Array.from({ length: 9 }, (_, i) => (
            <div key={i} className="border border-white/15" />
          ))}
        </div>
        <div className={`${handle} -left-1.5 -top-1.5 cursor-nwse-resize`} onPointerDown={drag('nw')} />
        <div className={`${handle} -right-1.5 -top-1.5 cursor-nesw-resize`} onPointerDown={drag('ne')} />
        <div className={`${handle} -bottom-1.5 -left-1.5 cursor-nesw-resize`} onPointerDown={drag('sw')} />
        <div className={`${handle} -bottom-1.5 -right-1.5 cursor-nwse-resize`} onPointerDown={drag('se')} />
      </div>
    </div>
  )
}
