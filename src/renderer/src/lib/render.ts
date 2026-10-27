// Canvas preview drawing. Mirrors the export filter graph: crop → rotate → flip → fit → fades → text.
import { FONTS, type CropRect, type TextOverlay, type VideoClip } from '@shared/types'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Where the (cropped, rotated) source lands on a W×H canvas for a given fit mode. */
export function fitRect(srcW: number, srcH: number, rotate: number, fit: VideoClip['fit'], W: number, H: number) {
  const swap = rotate === 90 || rotate === 270
  const rw = swap ? srcH : srcW
  const rh = swap ? srcW : srcH
  let kx: number
  let ky: number
  if (fit === 'stretch') {
    kx = W / rw
    ky = H / rh
  } else {
    const k = fit === 'cover' ? Math.max(W / rw, H / rh) : Math.min(W / rw, H / rh)
    kx = ky = k
  }
  return { kx, ky, outW: rw * kx, outH: rh * ky, swap }
}

export function drawClipFrame(
  ctx: CanvasRenderingContext2D,
  el: HTMLVideoElement,
  clip: VideoClip,
  W: number,
  H: number,
  opts: { alpha?: number; ignoreCrop?: boolean; fast?: boolean } = {}
): Box | null {
  const vw = el.videoWidth
  const vh = el.videoHeight
  if (!vw || !vh || el.readyState < 2) return null
  const crop: CropRect = !opts.ignoreCrop && clip.crop ? clip.crop : { x: 0, y: 0, w: 1, h: 1 }
  const sx = crop.x * vw
  const sy = crop.y * vh
  const sw = Math.max(1, crop.w * vw)
  const sh = Math.max(1, crop.h * vh)
  const f = fitRect(sw, sh, clip.rotate, clip.fit, W, H)
  // pre-rotation destination size (source x axis maps to output y when rotated 90/270)
  const dw = sw * (f.swap ? f.ky : f.kx)
  const dh = sh * (f.swap ? f.kx : f.ky)
  ctx.save()
  ctx.globalAlpha = opts.alpha ?? 1
  ctx.translate(W / 2, H / 2)
  ctx.scale(clip.flipH ? -1 : 1, clip.flipV ? -1 : 1)
  ctx.rotate((clip.rotate * Math.PI) / 180)
  // 'high' downscaling of a 4K frame is costly; use it for still frames, not during playback
  ctx.imageSmoothingQuality = opts.fast ? 'medium' : 'high'
  ctx.drawImage(el, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()
  return { x: (W - f.outW) / 2, y: (H - f.outH) / 2, w: f.outW, h: f.outH }
}

export function fontCss(t: TextOverlay, px: number): string {
  const family = (FONTS[t.font] ?? FONTS.segoe).label
  return `${t.bold ? 700 : 400} ${px}px "${family}"`
}

/** Draws a text overlay and returns its bounding box (canvas pixels) for hit-testing. */
export function drawText(ctx: CanvasRenderingContext2D, t: TextOverlay, W: number, H: number, time: number): Box {
  const px = Math.max(6, t.size * H)
  const lines = t.text.split('\n')
  ctx.save()
  ctx.font = fontCss(t, px)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lineH = px * 1.2
  const width = Math.max(1, ...lines.map((l) => ctx.measureText(l).width))
  const height = lineH * lines.length
  const cx = t.x * W
  const cy = t.y * H
  const fade = Math.min(t.fade, (t.end - t.start) / 2)
  let alpha = 1
  if (fade > 0) alpha = Math.max(0, Math.min(1, (time - t.start) / fade, (t.end - time) / fade))
  ctx.globalAlpha = alpha
  if (t.box) {
    const pad = px * 0.25
    ctx.fillStyle = hexA(t.boxColor, t.boxOpacity)
    ctx.fillRect(cx - width / 2 - pad, cy - height / 2 - pad, width + pad * 2, height + pad * 2)
  }
  lines.forEach((line, i) => {
    const y = cy - height / 2 + lineH * (i + 0.5)
    if (t.outline) {
      ctx.lineJoin = 'round'
      ctx.lineWidth = Math.max(1, Math.round(px * 0.06)) * 2
      ctx.strokeStyle = 'rgba(0,0,0,0.85)'
      ctx.strokeText(line, cx, y)
    }
    ctx.fillStyle = t.color
    ctx.fillText(line, cx, y)
  })
  ctx.restore()
  return { x: cx - width / 2, y: cy - height / 2, w: width, h: height }
}

export function hexA(hex: string, a: number): string {
  const n = parseInt(hex.replace('#', ''), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/** Opacity from a clip's fade-in / fade-out at local time (seconds into the clip). */
export function fadeAlpha(clip: VideoClip, local: number, duration: number): number {
  let a = 1
  if (clip.fadeIn > 0) a = Math.min(a, local / clip.fadeIn)
  if (clip.fadeOut > 0) a = Math.min(a, (duration - local) / clip.fadeOut)
  return Math.max(0, Math.min(1, a))
}
