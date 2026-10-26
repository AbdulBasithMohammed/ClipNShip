import type { AudioCodecChoice, ExportSettings, MediaInfo, Project } from '@shared/types'

export type Codec = 'h264' | 'hevc' | 'av1'

/** "Match source": keep HEVC/AV1 sources in their codec, everything else goes to H.264. */
export function resolveCodec(project: Project, s: ExportSettings): Codec {
  if (s.videoCodec !== 'auto') return s.videoCodec
  const used = usedMedia(project).filter((m) => m.video)
  if (used.some((m) => m.video!.codec === 'av1')) return 'av1'
  if (used.some((m) => m.video!.codec === 'hevc')) return 'hevc'
  return 'h264'
}

export function usedMedia(project: Project): MediaInfo[] {
  const ids = new Set(project.clips.map((c) => c.mediaId))
  return project.media.filter((m) => ids.has(m.id))
}

const HDR_TRANSFERS = new Set(['smpte2084', 'arib-std-b67'])

export interface ColorInfo {
  tenBit: boolean
  hdr: boolean
  primaries?: string
  transfer?: string
  space?: string
}

export function sourceColor(project: Project): ColorInfo {
  const vids = usedMedia(project).filter((m) => m.video).map((m) => m.video!)
  const first = vids[0]
  const known = (v?: string) => (v && v !== 'unknown' && v !== 'reserved' ? v : undefined)
  const hdr = !!first && HDR_TRANSFERS.has(first.colorTransfer ?? '')
  return {
    tenBit: vids.some((v) => v.bitDepth >= 10),
    hdr,
    primaries: known(first?.colorPrimaries),
    transfer: known(first?.colorTransfer),
    space: known(first?.colorSpace)
  }
}

interface Quality {
  crf: number
  preset: string
}

function cpuQuality(codec: Codec, s: ExportSettings): Quality {
  if (s.preset === 'custom') return { crf: s.crf, preset: s.speedPreset }
  const vl = s.preset === 'visually-lossless'
  if (codec === 'h264') return { crf: vl ? 12 : 16, preset: 'slow' }
  if (codec === 'hevc') return { crf: vl ? 13 : 17, preset: 'slow' }
  return { crf: vl ? 16 : 22, preset: '5' } // SVT-AV1: CRF scale differs, preset is numeric
}

function gpuCq(codec: Codec, s: ExportSettings): number {
  if (s.preset === 'custom') return s.crf
  const vl = s.preset === 'visually-lossless'
  if (codec === 'h264') return vl ? 14 : 18
  if (codec === 'hevc') return vl ? 15 : 20
  return vl ? 20 : 26
}

export interface VideoArgs {
  args: string[]
  pixFmt: string
  tenBit: boolean
  warnings: string[]
}

export function videoEncodeArgs(codec: Codec, s: ExportSettings, color: ColorInfo): VideoArgs {
  const warnings: string[] = []
  const gpu = s.encoder !== 'cpu'
  // H.264 10-bit plays almost nowhere, so 10-bit is kept for HEVC/AV1 only.
  let tenBit = color.tenBit && s.keep10bit && codec !== 'h264'
  if (color.tenBit && codec === 'h264') warnings.push('Source is 10-bit; H.264 exports in 8-bit. Choose HEVC or AV1 to keep 10-bit.')
  if (tenBit && gpu && s.encoder === 'amf' && codec === 'av1') tenBit = false
  const pixFmt = tenBit ? (gpu ? 'p010le' : 'yuv420p10le') : gpu && s.encoder === 'qsv' ? 'nv12' : 'yuv420p'

  const args: string[] = []
  if (!gpu) {
    const q = cpuQuality(codec, s)
    if (codec === 'h264') args.push('-c:v', 'libx264', '-preset', q.preset, '-crf', String(q.crf))
    if (codec === 'hevc') {
      args.push('-c:v', 'libx265', '-preset', q.preset, '-crf', String(q.crf))
      const x265: string[] = ['log-level=error']
      if (color.hdr) {
        x265.push('hdr10-opt=1', 'repeat-headers=1')
        if (color.primaries) x265.push(`colorprim=${color.primaries}`)
        if (color.transfer) x265.push(`transfer=${color.transfer}`)
        if (color.space) x265.push(`colormatrix=${color.space}`)
      }
      args.push('-x265-params', x265.join(':'))
    }
    if (codec === 'av1') args.push('-c:v', 'libsvtav1', '-preset', /^\d+$/.test(q.preset) ? q.preset : '5', '-crf', String(q.crf))
  } else {
    const cq = String(gpuCq(codec, s))
    const enc = `${codec}_${s.encoder}`
    if (s.encoder === 'nvenc') args.push('-c:v', enc, '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', cq, '-b:v', '0', '-spatial-aq', '1')
    if (s.encoder === 'qsv') args.push('-c:v', enc, '-preset', 'veryslow', '-global_quality', cq)
    if (s.encoder === 'amf') args.push('-c:v', enc, '-quality', 'quality', '-rc', 'cqp', '-qp_i', cq, '-qp_p', cq)
  }
  if (codec === 'hevc' && s.container !== 'mkv') args.push('-tag:v', 'hvc1') // plays on Apple devices / QuickTime
  args.push('-pix_fmt', pixFmt)
  if (color.primaries) args.push('-color_primaries', color.primaries)
  if (color.transfer) args.push('-color_trc', color.transfer)
  if (color.space) args.push('-colorspace', color.space)
  return { args, pixFmt, tenBit, warnings }
}

export function audioEncodeArgs(codec: AudioCodecChoice, bitrateK: number): string[] {
  switch (codec) {
    case 'flac':
      return ['-c:a', 'flac']
    case 'pcm':
      return ['-c:a', 'pcm_s24le']
    case 'opus':
      return ['-c:a', 'libopus', '-b:a', `${Math.min(510, bitrateK)}k`]
    default:
      return ['-c:a', 'aac', '-b:a', `${bitrateK}k`]
  }
}

/** Which audio codecs each container can hold. */
export function audioFitsContainer(codec: AudioCodecChoice, container: ExportSettings['container']): boolean {
  if (container === 'mkv') return true
  if (container === 'mov') return codec !== 'opus'
  return codec === 'aac' || codec === 'opus' || codec === 'flac'
}

export function containerArgs(container: ExportSettings['container']): string[] {
  return container === 'mkv' ? [] : ['-movflags', '+faststart']
}
