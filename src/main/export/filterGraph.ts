// Compiles a Project into FFmpeg inputs + a -filter_complex graph.
// Pure: no I/O, so it can be unit-tested directly.
import { FONTS, type MediaInfo, type Project, type TextOverlay, type VideoClip } from '@shared/types'
import { clipDuration, transitionOverlap } from '@shared/timeline'

export interface GraphInput {
  path: string
  ss: number
  t: number
}

export interface GraphOptions {
  width: number
  height: number
  fps: number
  sampleRate: number
  pixFmt: string
  /** Pad color for letterboxing (#rrggbb). Defaults to the project background. */
  background?: string
  /** Folder holding .ttf fonts (C:/Windows/Fonts on Windows). */
  fontDir: string
  /** Path of a UTF-8 text file holding each overlay's text, by overlay id. */
  textFiles: Record<string, string>
  /** Colour metadata to stamp on output frames (keeps HDR / BT.709 tags intact). */
  color?: { primaries?: string; transfer?: string; space?: string }
}

export interface ExportGraph {
  inputs: GraphInput[]
  filter: string
  videoLabel: string
  audioLabel: string | null
  duration: number
}

// ---------- escaping ----------
// Filter args are unescaped twice: once by the graph parser, once by the option parser.

/** Escape a value for the option parser (level 1). */
const escOpt = (v: string) => v.replace(/[\\':]/g, (c) => `\\${c}`)
/** Quote for the graph parser (level 2). Quotes can't contain ', so split around it. */
const quoteGraph = (v: string) => `'${v.split("'").join("'\\''")}'`
/** Safe filter option value for any string (paths, expressions with commas...). */
export const fval = (v: string): string => quoteGraph(escOpt(v))

const num = (n: number) => {
  const r = Math.round(n * 1e6) / 1e6
  return Object.is(r, -0) ? '0' : String(r)
}
const hex = (c: string) => `0x${c.replace('#', '').padEnd(6, '0').slice(0, 6)}`
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

// ---------- pieces ----------

export function atempoChain(speed: number): string[] {
  const out: string[] = []
  let s = speed
  while (s > 2 + 1e-9) {
    out.push('atempo=2')
    s /= 2
  }
  while (s < 0.5 - 1e-9) {
    out.push('atempo=0.5')
    s /= 0.5
  }
  if (Math.abs(s - 1) > 1e-9) out.push(`atempo=${num(s)}`)
  return out
}

function geometry(c: VideoClip, m: MediaInfo, o: GraphOptions): string[] {
  const f: string[] = []
  if (c.crop && m.video) {
    const W = m.video.width
    const H = m.video.height
    const w = Math.min(W, even(c.crop.w * W))
    const h = Math.min(H, even(c.crop.h * H))
    const x = Math.max(0, Math.min(W - w, Math.round(c.crop.x * W)))
    const y = Math.max(0, Math.min(H - h, Math.round(c.crop.y * H)))
    if (w < W || h < H) f.push(`crop=${w}:${h}:${x}:${y}`)
  }
  if (c.rotate === 90) f.push('transpose=clock')
  if (c.rotate === 270) f.push('transpose=cclock')
  if (c.rotate === 180) f.push('hflip', 'vflip')
  if (c.flipH) f.push('hflip')
  if (c.flipV) f.push('vflip')
  const W = o.width
  const H = o.height
  if (c.fit === 'stretch') f.push(`scale=${W}:${H}:flags=lanczos`)
  else if (c.fit === 'cover') f.push(`scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${W}:${H}`)
  else
    f.push(
      `scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`,
      `pad=${W}:${H}:-1:-1:color=${hex(o.background ?? '#000000')}`
    )
  f.push('setsar=1')
  return f
}

function textFilter(t: TextOverlay, o: GraphOptions & { duration: number }): string {
  const font = FONTS[t.font] ?? FONTS.segoe
  const fontPath = `${o.fontDir.replace(/\\/g, '/').replace(/\/$/, '')}/${t.bold ? font.bold : font.regular}`
  const size = Math.max(6, Math.round(t.size * o.height))
  const start = Math.max(0, t.start)
  const end = Math.min(o.duration, t.end)
  const parts = [
    `fontfile=${fval(fontPath)}`,
    `textfile=${fval(o.textFiles[t.id].replace(/\\/g, '/'))}`,
    'expansion=none',
    'text_align=C',
    `fontsize=${size}`,
    `fontcolor=${hex(t.color)}`,
    `x=${fval(`w*${num(t.x)}-text_w/2`)}`,
    `y=${fval(`h*${num(t.y)}-text_h/2`)}`
  ]
  if (t.outline) parts.push(`borderw=${Math.max(1, Math.round(size * 0.06))}`, 'bordercolor=black@0.85')
  if (t.box) parts.push('box=1', `boxcolor=${hex(t.boxColor)}@${num(t.boxOpacity)}`, `boxborderw=${Math.round(size * 0.25)}`)
  parts.push(`enable=${fval(`between(t,${num(start)},${num(end)})`)}`)
  const fade = Math.min(t.fade, (end - start) / 2)
  if (fade > 0) {
    const a = num(start)
    const b = num(end)
    const f = num(fade)
    parts.push(`alpha=${fval(`if(lt(t,${a}+${f}),(t-${a})/${f},if(gt(t,${b}-${f}),(${b}-t)/${f},1))`)}`)
  }
  return `drawtext=${parts.join(':')}`
}

// ---------- main ----------

export function buildExportGraph(project: Project, opts: GraphOptions): ExportGraph {
  const o: GraphOptions = { ...opts, background: opts.background ?? project.settings.background }
  const media = new Map(project.media.map((m) => [m.id, m]))
  const clips = project.clips
  if (!clips.length) throw new Error('The timeline is empty')

  const inputs: GraphInput[] = []
  const chains: string[] = []
  const hasAudio =
    clips.some((c) => media.get(c.mediaId)?.audio && !c.muted) || project.audioClips.some((a) => media.get(a.mediaId)?.audio)
  const aFormat = `aformat=sample_fmts=fltp:sample_rates=${o.sampleRate}:channel_layouts=stereo`

  // 1) one normalized [vN]/[aN] pair per main-track clip
  const durs: number[] = []
  clips.forEach((c, i) => {
    const m = media.get(c.mediaId)
    if (!m?.video) throw new Error(`Clip ${i + 1} has no video stream`)
    const D = clipDuration(c)
    durs.push(D)
    const k = inputs.push({ path: m.path, ss: c.in, t: c.out - c.in }) - 1

    const v: string[] = ['setpts=PTS-STARTPTS']
    if (c.speed !== 1) v.push(`setpts=PTS/${num(c.speed)}`)
    v.push(`fps=${num(o.fps)}`, ...geometry(c, m, o), `format=${o.pixFmt}`)
    // pad/trim to an exact length so transitions and concat line up
    v.push('tpad=stop_mode=clone:stop_duration=1', `trim=end=${num(D)}`, 'setpts=PTS-STARTPTS')
    if (c.fadeIn > 0) v.push(`fade=t=in:st=0:d=${num(c.fadeIn)}`)
    if (c.fadeOut > 0) v.push(`fade=t=out:st=${num(Math.max(0, D - c.fadeOut))}:d=${num(c.fadeOut)}`)
    v.push('settb=AVTB')
    chains.push(`[${k}:v:0]${v.join(',')}[v${i}]`)

    if (!hasAudio) return
    const a: string[] = []
    let src: string
    if (m.audio && !c.muted) {
      src = `[${k}:a:0]`
      a.push('asetpts=PTS-STARTPTS', ...atempoChain(c.speed), aFormat)
      if (c.volume !== 1) a.push(`volume=${num(c.volume)}`)
    } else {
      src = ''
      a.push(`anullsrc=channel_layout=stereo:sample_rate=${o.sampleRate}`, aFormat)
    }
    a.push(`apad=whole_dur=${num(D)}`, `atrim=end=${num(D)}`, 'asetpts=PTS-STARTPTS')
    if (c.fadeIn > 0) a.push(`afade=t=in:st=0:d=${num(c.fadeIn)}`)
    if (c.fadeOut > 0) a.push(`afade=t=out:st=${num(Math.max(0, D - c.fadeOut))}:d=${num(c.fadeOut)}`)
    chains.push(`${src}${a.join(',')}[a${i}]`)
  })

  // 2) join: concat runs of clips, xfade/acrossfade where a transition starts
  let vCur = ''
  let aCur = ''
  let length = 0
  let groupStart = 0
  let n = 0
  const label = (p: string) => `${p}${n++}`

  const flushGroup = (from: number, to: number) => {
    // concat clips [from, to) into one stream
    if (to - from === 1) return { v: `[v${from}]`, a: `[a${from}]`, d: durs[from] }
    const ids = Array.from({ length: to - from }, (_, j) => from + j)
    const vl = `[${label('vg')}]`
    const al = `[${label('ag')}]`
    const ins = ids.map((j) => (hasAudio ? `[v${j}][a${j}]` : `[v${j}]`)).join('')
    chains.push(`${ins}concat=n=${ids.length}:v=1:a=${hasAudio ? 1 : 0}${vl}${hasAudio ? al : ''}`)
    const vs = `[${label('vs')}]`
    chains.push(`${vl}settb=AVTB${vs}`)
    return { v: vs, a: al, d: ids.reduce((s, j) => s + durs[j], 0) }
  }

  const boundaries: number[] = []
  for (let i = 1; i < clips.length; i++) if (transitionOverlap(clips, i) > 0) boundaries.push(i)
  boundaries.push(clips.length)

  for (const b of boundaries) {
    const g = flushGroup(groupStart, b)
    if (!vCur) {
      vCur = g.v
      aCur = g.a
      length = g.d
    } else {
      const d = transitionOverlap(clips, groupStart)
      const type = clips[groupStart].transitionIn!.type
      const vo = `[${label('vx')}]`
      chains.push(`${vCur}${g.v}xfade=transition=${type}:duration=${num(d)}:offset=${num(length - d)}${vo}`)
      vCur = vo
      if (hasAudio) {
        const ao = `[${label('ax')}]`
        chains.push(`${aCur}${g.a}acrossfade=d=${num(d)}:c1=tri:c2=tri${ao}`)
        aCur = ao
      }
      length = length + g.d - d
    }
    groupStart = b
  }

  // 3) text overlays
  const texts = project.texts.filter((t) => t.text.trim() && t.end > t.start && t.start < length)
  if (texts.length) {
    const vo = `[${label('vt')}]`
    chains.push(`${vCur}${texts.map((t) => textFilter(t, { ...o, duration: length })).join(',')}${vo}`)
    vCur = vo
  }

  // 4) extra audio tracks mixed over the main audio
  const extra = project.audioClips.filter((a) => media.get(a.mediaId)?.audio && a.start < length && a.out > a.in)
  if (hasAudio && extra.length) {
    const labels = extra.map((ac, j) => {
      const m = media.get(ac.mediaId)!
      const k = inputs.push({ path: m.path, ss: ac.in, t: ac.out - ac.in }) - 1
      const D = ac.out - ac.in
      const f = ['asetpts=PTS-STARTPTS', aFormat]
      if (ac.volume !== 1) f.push(`volume=${num(ac.volume)}`)
      if (ac.fadeIn > 0) f.push(`afade=t=in:st=0:d=${num(ac.fadeIn)}`)
      if (ac.fadeOut > 0) f.push(`afade=t=out:st=${num(Math.max(0, D - ac.fadeOut))}:d=${num(ac.fadeOut)}`)
      if (ac.start > 0) f.push(`adelay=delays=${Math.round(ac.start * 1000)}:all=1`)
      chains.push(`[${k}:a:0]${f.join(',')}[m${j}]`)
      return `[m${j}]`
    })
    const ao = `[${label('amix')}]`
    chains.push(`${aCur}${labels.join('')}amix=inputs=${labels.length + 1}:duration=first:dropout_transition=0:normalize=0${ao}`)
    aCur = ao
  }

  // final labels
  // FFmpeg takes output colour tags from the frames, so set them here rather than only as -color_* options.
  const c = o.color
  const params = [
    c?.primaries && `color_primaries=${c.primaries}`,
    c?.transfer && `color_trc=${c.transfer}`,
    c?.space && `colorspace=${c.space}`
  ].filter(Boolean)
  chains.push(`${vCur}${params.length ? `setparams=${params.join(':')}` : 'null'}[vout]`)
  if (hasAudio) chains.push(`${aCur}anull[aout]`)

  return {
    inputs,
    filter: chains.join(';\n'),
    videoLabel: '[vout]',
    audioLabel: hasAudio ? '[aout]' : null,
    duration: length
  }
}
