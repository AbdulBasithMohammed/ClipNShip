// End-to-end export checks against real FFmpeg. Skipped when FFmpeg isn't installed (npm run setup).
import { mkdirSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ffmpegAvailable, setFfmpegDir } from '../src/main/ffmpeg/paths'
import { ffmpegOrThrow, runFfmpeg } from '../src/main/ffmpeg/runner'
import { probeMedia } from '../src/main/ffmpeg/probe'
import { runExport } from '../src/main/export/exporter'
import { newVideoClip } from '../src/shared/timeline'
import type { MediaInfo, Project } from '../src/shared/types'
import { settings, text } from './fixtures'

setFfmpegDir(resolve(__dirname, '..', 'resources', 'ffmpeg'))
const work = join(tmpdir(), `clipnship-it-${Date.now()}`)
const src = (n: string) => join(work, n)

let A: MediaInfo // 4K60 H.264, 6 s, keyframe every 0.5 s
let B: MediaInfo // same format, 4 s
let C: MediaInfo // 1080p30 HEVC 10-bit HDR10-tagged, 4 s

function proj(media: MediaInfo[], over: Partial<Project> = {}): Project {
  const v = media[0].video!
  return {
    version: 1,
    name: 'it',
    settings: { width: v.width, height: v.height, fps: v.fps, background: '#000000' },
    media,
    clips: [],
    audioClips: [],
    texts: [],
    ...over
  }
}

async function frameHashes(path: string, ss?: number, t?: number): Promise<string[]> {
  const args = [...(ss !== undefined ? ['-ss', String(ss)] : []), ...(t !== undefined ? ['-t', String(t)] : []), '-i', path, '-map', '0:v:0', '-f', 'framemd5', '-']
  const r = await ffmpegOrThrow(args)
  return r.stdout.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop()!.trim())
}

async function vmaf(distorted: string, reference: string, ss: number, t: number): Promise<number> {
  const r = await runFfmpeg([
    '-i', distorted, '-ss', String(ss), '-t', String(t), '-i', reference,
    '-lavfi', '[0:v]setpts=PTS-STARTPTS,format=yuv420p[d];[1:v]setpts=PTS-STARTPTS,format=yuv420p[r];[d][r]libvmaf=n_threads=8',
    '-f', 'null', '-'
  ])
  const m = r.stderr.match(/VMAF score[:=]\s*([\d.]+)/)
  if (!m) throw new Error(`No VMAF score:\n${r.stderr.slice(-800)}`)
  return Number(m[1])
}

describe.skipIf(!ffmpegAvailable())('real FFmpeg exports', () => {
  beforeAll(async () => {
    mkdirSync(work, { recursive: true })
    const gen = (out: string, size: string, rate: number, d: number, codec: string[], extra: string[] = [], vf?: string) =>
      ffmpegOrThrow([
        '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate}:duration=${d}`,
        '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${d}`,
        ...(vf ? ['-vf', vf] : []),
        ...codec, ...extra, '-c:a', 'aac', '-b:a', '192k', '-shortest', out
      ])
    await Promise.all([
      gen(src('a.mp4'), '3840x2160', 60, 6, ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0', '-pix_fmt', 'yuv420p']),
      gen(src('b.mp4'), '3840x2160', 60, 4, ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0', '-pix_fmt', 'yuv420p']),
      gen(src('c.mp4'), '1920x1080', 30, 4, ['-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '16', '-pix_fmt', 'yuv420p10le', '-x265-params', 'log-level=error'], ['-tag:v', 'hvc1'], 'setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc')
    ])
    ;[A, B, C] = await Promise.all([probeMedia(src('a.mp4')), probeMedia(src('b.mp4')), probeMedia(src('c.mp4'))])
  })
  afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }))

  const opts = () => ({ tempDir: join(work, 'tmp') })

  it('probes sources correctly', () => {
    expect(A.video).toMatchObject({ codec: 'h264', width: 3840, height: 2160, fps: 60, bitDepth: 8 })
    expect(C.video).toMatchObject({ codec: 'hevc', bitDepth: 10, colorTransfer: 'smpte2084' })
    expect(C.needsProxy).toBe(true)
  })

  it('lossless trim is bit-identical to the source frames', async () => {
    const out = src('lossless-trim.mp4')
    const p = proj([A], { clips: [{ ...newVideoClip(A.id, A.duration), in: 1, out: 4 }] })
    const plan = await runExport(p, settings({ outputPath: out }), opts())
    expect(plan.mode).toBe('lossless')
    const [got, want] = await Promise.all([frameHashes(out), frameHashes(A.path, 1, 3)])
    expect(got.length).toBeGreaterThanOrEqual(179)
    const n = Math.min(got.length, want.length)
    expect(got.slice(0, n)).toEqual(want.slice(0, n))
  })

  it('lossless join of two clips', async () => {
    const out = src('lossless-join.mp4')
    const p = proj([A, B], { clips: [{ ...newVideoClip(A.id, 6), in: 1, out: 3 }, { ...newVideoClip(B.id, 4), in: 0, out: 2 }] })
    const plan = await runExport(p, settings({ outputPath: out }), opts())
    expect(plan.mode).toBe('lossless')
    const info = await probeMedia(out)
    expect(info.duration).toBeGreaterThan(3.9)
    expect(info.duration).toBeLessThan(4.2)
    expect(info.video).toMatchObject({ width: 3840, height: 2160, codec: 'h264' })
  })

  it('max-quality re-encode keeps 4K60 and scores VMAF >= 95', async () => {
    const out = src('reencode-4k.mp4')
    const p = proj([A], { clips: [{ ...newVideoClip(A.id, 6), in: 1, out: 3 }] })
    const plan = await runExport(p, settings({ outputPath: out, mode: 'reencode' }), opts())
    expect(plan.mode).toBe('reencode')
    const info = await probeMedia(out)
    expect(info.video).toMatchObject({ width: 3840, height: 2160, fps: 60, pixFmt: 'yuv420p', codec: 'h264' })
    expect(info.duration).toBeCloseTo(2, 1)
    const score = await vmaf(out, A.path, 1, 2)
    console.log(`VMAF (4K max quality, H.264 CRF 16): ${score.toFixed(2)}`)
    expect(score).toBeGreaterThanOrEqual(95)
  })

  it('upscales 1080p HEVC 10-bit HDR to 4K and keeps 10-bit + HDR tags', async () => {
    const out = src('upscale-hdr.mp4')
    const p = proj([C], { clips: [newVideoClip(C.id, C.duration)] })
    const plan = await runExport(p, settings({ outputPath: out, resolution: '2160', preset: 'custom', speedPreset: 'ultrafast', crf: 20 }), opts())
    expect(plan.warnings.join()).toMatch(/Upscaling/)
    const info = await probeMedia(out)
    expect(info.video).toMatchObject({ codec: 'hevc', width: 3840, height: 2160, bitDepth: 10, colorTransfer: 'smpte2084', colorPrimaries: 'bt2020' })
  })

  it('renders crop + rotate + text + transition + music in one pass', async () => {
    const out = src('complex.mkv')
    const p = proj([A, B, C], {
      settings: { width: 1920, height: 1080, fps: 30, background: '#101010' },
      clips: [
        { ...newVideoClip(A.id, 6), in: 0, out: 2, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, fadeIn: 0.5 },
        { ...newVideoClip(C.id, 4), in: 0, out: 2, rotate: 90, transitionIn: { type: 'wipeleft', duration: 0.5 } },
        { ...newVideoClip(B.id, 4), in: 1, out: 3, speed: 2, volume: 1.5, transitionIn: { type: 'fade', duration: 0.5 } }
      ],
      audioClips: [{ id: 'm', mediaId: B.id, track: 0, start: 0.5, in: 0, out: 3, volume: 0.4, fadeIn: 0.3, fadeOut: 0.3 }],
      texts: [text({ start: 0.2, end: 2.5 }), text({ id: 't2', text: 'Line one\nLine two', box: true, start: 1, end: 3.2, y: 0.2 })]
    })
    const plan = await runExport(p, settings({ outputPath: out, container: 'mkv', audioCodec: 'flac', preset: 'custom', speedPreset: 'ultrafast', crf: 20 }), opts())
    expect(plan.mode).toBe('reencode')
    expect(existsSync(out)).toBe(true)
    const info = await probeMedia(out)
    // 2 + 2 + 1 (speed 2x) - 0.5 - 0.5 transitions = 4 s
    expect(info.duration).toBeCloseTo(4, 0)
    expect(info.video).toMatchObject({ width: 1920, height: 1080 })
    expect(info.audio?.codec).toBe('flac')
  })
})
