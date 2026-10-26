// Pure timeline math shared by the editor preview and the export graph,
// so what you see in the editor lines up with what gets exported.
import type {
  AudioClip,
  ExportSettings,
  Project,
  ResolutionChoice,
  TextOverlay,
  VideoClip
} from './types'

export const MIN_CLIP = 0.1

let counter = 0
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1e6
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** How long a clip lasts on the timeline (source span divided by speed). */
export function clipDuration(c: VideoClip | AudioClip): number {
  const speed = 'speed' in c ? c.speed : 1
  return Math.max(0, (c.out - c.in) / speed)
}

/** Transition overlap actually applied before clip i (clamped to both clips' lengths). */
export function transitionOverlap(clips: VideoClip[], i: number): number {
  if (i <= 0) return 0
  const t = clips[i].transitionIn
  if (!t || t.duration <= 0) return 0
  const max = Math.min(clipDuration(clips[i - 1]), clipDuration(clips[i])) / 2
  return Math.max(0, Math.min(t.duration, max))
}

export interface ClipPlacement {
  clip: VideoClip
  index: number
  start: number // timeline start
  end: number // timeline end
}

/** Where each main-track clip sits on the timeline. Transitions overlap neighbours. */
export function layoutClips(clips: VideoClip[]): ClipPlacement[] {
  const out: ClipPlacement[] = []
  let t = 0
  clips.forEach((clip, index) => {
    const start = t - transitionOverlap(clips, index)
    const end = start + clipDuration(clip)
    out.push({ clip, index, start, end })
    t = end
  })
  return out
}

export function mainTrackDuration(clips: VideoClip[]): number {
  const l = layoutClips(clips)
  return l.length ? l[l.length - 1].end : 0
}

/** Export length: the main video track defines the output length. */
export function projectDuration(p: Pick<Project, 'clips' | 'audioClips' | 'texts'>): number {
  return mainTrackDuration(p.clips)
}

/** Length of the timeline UI, which can extend past the video for audio/text. */
export function timelineExtent(p: Pick<Project, 'clips' | 'audioClips' | 'texts'>): number {
  let end = mainTrackDuration(p.clips)
  for (const a of p.audioClips) end = Math.max(end, a.start + clipDuration(a))
  for (const t of p.texts) end = Math.max(end, t.end)
  return end
}

/** Main-track clip at a timeline time. Prefers the incoming clip during a transition. */
export function clipAt(clips: VideoClip[], time: number): ClipPlacement | null {
  const l = layoutClips(clips)
  for (let i = l.length - 1; i >= 0; i--) {
    if (time >= l[i].start && time < l[i].end) return l[i]
  }
  return null
}

/** Source-media time shown at a timeline time inside a placement. */
export function sourceTime(p: ClipPlacement, time: number): number {
  return p.clip.in + (time - p.start) * p.clip.speed
}

export function activeTexts(texts: TextOverlay[], time: number): TextOverlay[] {
  return texts.filter((t) => time >= t.start && time < t.end)
}

/** Split a clip at a timeline time. Returns null if the cut is too close to an edge. */
export function splitClip(
  clips: VideoClip[],
  time: number
): { clips: VideoClip[]; leftId: string; rightId: string } | null {
  const p = clipAt(clips, time)
  if (!p) return null
  const cut = sourceTime(p, time)
  if (cut - p.clip.in < MIN_CLIP || p.clip.out - cut < MIN_CLIP) return null
  const left: VideoClip = { ...p.clip, out: cut, fadeOut: 0 }
  const right: VideoClip = { ...p.clip, id: uid('clip'), in: cut, fadeIn: 0, transitionIn: null }
  const next = clips.slice()
  next.splice(p.index, 1, left, right)
  return { clips: next, leftId: left.id, rightId: right.id }
}

const SHORT_SIDE: Record<Exclude<ResolutionChoice, 'source'>, number> = {
  '720': 720,
  '1080': 1080,
  '1440': 1440,
  '2160': 2160,
  '4320': 4320
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** Output frame size: the project canvas, or the canvas scaled so its short side hits the target. */
export function outputSize(
  canvas: { width: number; height: number },
  choice: ResolutionChoice
): { width: number; height: number } {
  if (choice === 'source') return { width: even(canvas.width), height: even(canvas.height) }
  const target = SHORT_SIDE[choice]
  const short = Math.min(canvas.width, canvas.height)
  const k = target / short
  return { width: even(canvas.width * k), height: even(canvas.height * k) }
}

export function outputFps(project: Project, settings: Pick<ExportSettings, 'fps'>): number {
  return settings.fps === 'source' ? project.settings.fps : settings.fps
}

export function formatTime(t: number, withFrames = false, fps = 30): string {
  if (!isFinite(t) || t < 0) t = 0
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = Math.floor(t % 60)
  const pad = (n: number) => n.toString().padStart(2, '0')
  let str = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
  if (withFrames) str += `.${pad(Math.floor((t % 1) * fps))}`
  else str += `.${Math.floor((t % 1) * 10)}`
  return str
}

export function newVideoClip(mediaId: string, duration: number): VideoClip {
  return {
    id: uid('clip'),
    mediaId,
    in: 0,
    out: duration,
    speed: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    crop: null,
    rotate: 0,
    flipH: false,
    flipV: false,
    fit: 'contain',
    transitionIn: null
  }
}
