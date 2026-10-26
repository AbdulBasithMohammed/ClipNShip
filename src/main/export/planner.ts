import type { ExportPlan, ExportSettings, MediaInfo, Project } from '@shared/types'
import { outputFps, outputSize, projectDuration } from '@shared/timeline'
import { audioFitsContainer, usedMedia } from './encodeSettings'

/** Largest keyframe shift (s) Automatic mode accepts for a lossless copy. */
export const AUTO_MAX_SHIFT = 0.1

const MP4_VIDEO = new Set(['h264', 'hevc', 'av1', 'vp9', 'mpeg4'])
const MP4_AUDIO = new Set(['aac', 'mp3', 'ac3', 'eac3', 'opus', 'flac', 'alac'])
const MOV_VIDEO = new Set([...MP4_VIDEO, 'prores', 'dnxhd', 'mjpeg'])

/** Largest keyframe at or before t (what a stream-copy cut actually starts on). */
export function keyframeBefore(keyframes: number[] | undefined, t: number): number {
  if (!keyframes?.length) return t
  let best = keyframes[0] <= t + 1e-3 ? keyframes[0] : 0
  for (const k of keyframes) {
    if (k <= t + 1e-3) best = k
    else break
  }
  return best
}

function sameFormat(a: MediaInfo, b: MediaInfo): string | null {
  const va = a.video!
  const vb = b.video!
  if (va.codec !== vb.codec) return 'clips use different video codecs'
  if (va.width !== vb.width || va.height !== vb.height) return 'clips have different resolutions'
  if (Math.abs(va.fps - vb.fps) > 0.01) return 'clips have different frame rates'
  if (va.pixFmt !== vb.pixFmt) return 'clips have different pixel formats'
  if (!!a.audio !== !!b.audio) return 'some clips have audio and some don’t'
  if (a.audio && b.audio) {
    if (a.audio.codec !== b.audio.codec) return 'clips use different audio codecs'
    if (a.audio.sampleRate !== b.audio.sampleRate || a.audio.channels !== b.audio.channels)
      return 'clips have different audio formats'
  }
  return null
}

/**
 * Decide how to export. Lossless = stream copy (bit-identical frames, instant) and is only
 * possible when the edit is pure trims/joins of same-format clips.
 */
export function planExport(
  project: Project,
  s: ExportSettings,
  keyframes: Record<string, number[]> = {}
): ExportPlan {
  const reasons: string[] = []
  const warnings: string[] = []
  const media = new Map(project.media.map((m) => [m.id, m]))
  const used = usedMedia(project)
  const { width, height } = outputSize(project.settings, s.resolution)
  const fps = outputFps(project, s)
  const duration = projectDuration(project)

  if (!project.clips.length) reasons.push('the timeline is empty')
  if (project.texts.length) reasons.push('text overlays are drawn into the picture')
  if (project.audioClips.length) reasons.push('extra audio tracks need mixing')

  const edits = new Set<string>()
  project.clips.forEach((c, i) => {
    if (c.crop) edits.add('crop')
    if (c.rotate || c.flipH || c.flipV) edits.add('rotate/flip')
    if (c.speed !== 1) edits.add('speed change')
    if (c.volume !== 1 || c.muted) edits.add('volume change')
    if (c.fadeIn || c.fadeOut) edits.add('fades')
    if (i > 0 && c.transitionIn) edits.add('transitions')
  })
  if (edits.size) reasons.push(`${[...edits].join(', ')} change the picture or sound`)

  const first = used[0]
  if (first?.video) {
    for (const m of used.slice(1)) {
      const why = sameFormat(first, m)
      if (why) {
        reasons.push(why)
        break
      }
    }
    if (width !== first.video.width || height !== first.video.height)
      reasons.push(`output size ${width}×${height} differs from the source ${first.video.width}×${first.video.height}`)
    if (Math.abs(fps - first.video.fps) > 0.01) reasons.push('frame rate is being changed')
    const vOk = s.container === 'mkv' || (s.container === 'mov' ? MOV_VIDEO : MP4_VIDEO).has(first.video.codec)
    if (!vOk) reasons.push(`${first.video.codec} video can't go in .${s.container}; pick MKV or MOV`)
    if (first.audio && s.container === 'mp4' && !MP4_AUDIO.has(first.audio.codec))
      reasons.push(`${first.audio.codec} audio can't go in .mp4; pick MKV or MOV`)
  }

  const losslessPossible = reasons.length === 0
  let losslessShift = 0
  for (const c of project.clips) {
    const kf = keyframes[c.mediaId]
    if (kf) losslessShift = Math.max(losslessShift, c.in - keyframeBefore(kf, c.in))
  }
  // Automatic only copies losslessly when every cut lands on (or within a few frames of) a keyframe.
  const autoLossless = losslessPossible && losslessShift <= AUTO_MAX_SHIFT
  let mode: ExportPlan['mode'] =
    s.mode === 'lossless' ? (losslessPossible ? 'lossless' : 'reencode') : s.mode === 'auto' && autoLossless ? 'lossless' : 'reencode'

  if (mode === 'lossless') {
    const maxShift = losslessShift
    if (maxShift > 0.05)
      warnings.push(
        `Lossless cuts start on keyframes, so some clips begin up to ${maxShift.toFixed(2)}s earlier. Use "Snap to keyframes" or re-encode for frame-exact cuts.`
      )
  } else {
    if (!audioFitsContainer(s.audioCodec, s.container))
      reasons.push(`${s.audioCodec.toUpperCase()} audio can't go in .${s.container}`)
    const maxSrc = Math.max(0, ...used.map((m) => (m.video ? Math.min(m.video.width, m.video.height) : 0)))
    if (maxSrc && Math.min(width, height) > maxSrc * 1.01)
      warnings.push('Output is larger than your footage. Upscaling (Lanczos) keeps it sharp, but it can’t add detail the camera didn’t record.')
    if (used.some((m) => m.video && Math.abs(m.video.fps - fps) > 0.01) && used.length)
      warnings.push(`Frame rate is converted to ${Math.round(fps * 100) / 100} fps for some clips.`)
  }
  void media
  return { mode, losslessPossible, losslessShift, reasons, warnings, width, height, fps, duration }
}
