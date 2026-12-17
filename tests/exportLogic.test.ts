import { describe, expect, it } from 'vitest'
import { atempoChain, buildExportGraph, fval } from '../src/main/export/filterGraph'
import { keyframeBefore, planExport } from '../src/main/export/planner'
import { resolveCodec, videoEncodeArgs, sourceColor } from '../src/main/export/encodeSettings'
import { layoutClips, outputSize, splitClip, mainTrackDuration } from '../src/shared/timeline'
import { newVideoClip } from '../src/shared/timeline'
import { media, project, settings, text } from './fixtures'

const gopts = { width: 1920, height: 1080, fps: 30, sampleRate: 48000, pixFmt: 'yuv420p', fontDir: 'C:/Windows/Fonts', textFiles: { t1: 'C:/tmp/t1.txt' } }

describe('timeline math', () => {
  it('lays clips back to back, with transitions overlapping', () => {
    const a = { ...newVideoClip('a', 10) }
    const b = { ...newVideoClip('a', 10), transitionIn: { type: 'fade' as const, duration: 1 } }
    const l = layoutClips([a, b])
    expect(l[1].start).toBe(9)
    expect(mainTrackDuration([a, b])).toBe(19)
  })
  it('accounts for speed', () => {
    expect(mainTrackDuration([{ ...newVideoClip('a', 10), speed: 2 }])).toBe(5)
  })
  it('splits a clip at the playhead', () => {
    const r = splitClip([newVideoClip('a', 10)], 4)!
    expect(r.clips.map((c) => [c.in, c.out])).toEqual([[0, 4], [4, 10]])
  })
  it('scales output so the short side hits the target', () => {
    expect(outputSize({ width: 1920, height: 1080 }, '2160')).toEqual({ width: 3840, height: 2160 })
    expect(outputSize({ width: 1080, height: 1920 }, '2160')).toEqual({ width: 2160, height: 3840 })
    expect(outputSize({ width: 1279, height: 721 }, 'source')).toEqual({ width: 1280, height: 722 })
  })
})

describe('planner', () => {
  it('picks lossless for a plain trim', () => {
    const p = planExport(project(), settings())
    expect(p.mode).toBe('lossless')
    expect(p.losslessPossible).toBe(true)
  })
  it('re-encodes when upscaling to 4K', () => {
    const p = planExport(project(), settings({ resolution: '2160' }))
    expect(p.mode).toBe('reencode')
    expect(p.width).toBe(3840)
    expect(p.warnings.join()).toMatch(/Upscaling/)
  })
  it('re-encodes for crop, text, or mixed formats', () => {
    const cropped = project()
    cropped.clips[0].crop = { x: 0, y: 0, w: 0.5, h: 0.5 }
    expect(planExport(cropped, settings()).mode).toBe('reencode')
    expect(planExport(project({ texts: [text()] }), settings()).mode).toBe('reencode')
    const mixed = project({ media: [media('a'), media('b', {}, { codec: 'hevc' })] })
    mixed.clips.push(newVideoClip('b', 5))
    const plan = planExport(mixed, settings())
    expect(plan.mode).toBe('reencode')
    expect(plan.reasons.join()).toMatch(/codec/)
  })
  it('honours a forced re-encode', () => {
    expect(planExport(project(), settings({ mode: 'reencode' })).mode).toBe('reencode')
  })
  it('auto re-encodes when a lossless cut would move back to a distant keyframe', () => {
    const p = planExport(project(), settings(), { a: [0, 1.5, 4, 6] })
    expect(p.losslessPossible).toBe(true)
    expect(p.losslessShift).toBeCloseTo(0.5)
    expect(p.mode).toBe('reencode')
    expect(keyframeBefore([0, 1.5, 4], 2)).toBe(1.5)
  })
  it('auto copies losslessly when cuts sit on keyframes, and forced lossless warns about shifts', () => {
    expect(planExport(project(), settings(), { a: [0, 2, 4, 8] }).mode).toBe('lossless')
    const forced = planExport(project(), settings({ mode: 'lossless' }), { a: [0, 1.5, 4, 6] })
    expect(forced.mode).toBe('lossless')
    expect(forced.warnings.join()).toMatch(/0\.50s/)
  })
})

describe('encoder args', () => {
  it('matches the source codec and keeps 10-bit for HEVC', () => {
    const p = project({ media: [media('a', {}, { codec: 'hevc', pixFmt: 'yuv420p10le', bitDepth: 10, colorTransfer: 'smpte2084', colorPrimaries: 'bt2020', colorSpace: 'bt2020nc' })] })
    expect(resolveCodec(p, settings())).toBe('hevc')
    const v = videoEncodeArgs('hevc', settings(), sourceColor(p))
    expect(v.pixFmt).toBe('yuv420p10le')
    expect(v.args.join(' ')).toMatch(/libx265 -preset slow -crf 17/)
    expect(v.args.join(' ')).toMatch(/hdr10-opt=1/)
  })
  it('uses NVENC constant-quality for the GPU preset', () => {
    const v = videoEncodeArgs('h264', settings({ preset: 'gpu', encoder: 'nvenc' }), sourceColor(project()))
    expect(v.args.join(' ')).toMatch(/h264_nvenc -preset p7 -tune hq -rc vbr -cq 18/)
  })
})

describe('filter graph', () => {
  it('escapes values for both parser levels', () => {
    expect(fval('C:/Windows/Fonts/a.ttf')).toBe("'C\\:/Windows/Fonts/a.ttf'")
    expect(fval('between(t,1,2)')).toBe("'between(t,1,2)'")
    expect(fval("it's")).toBe("'it\\'\\''s'")
  })
  it('chains atempo within its 0.5..2 range', () => {
    expect(atempoChain(4)).toEqual(['atempo=2', 'atempo=2'])
    expect(atempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5'])
    expect(atempoChain(1)).toEqual([])
  })
  it('builds a single-clip graph with per-clip seeking inputs', () => {
    const g = buildExportGraph(project(), gopts)
    expect(g.inputs).toEqual([{ path: 'C:/videos/a.mp4', ss: 2, t: 6 }])
    expect(g.duration).toBe(6)
    expect(g.filter).toContain('[0:v:0]setpts=PTS-STARTPTS,fps=30,scale=1920:1080:force_original_aspect_ratio=decrease')
    expect(g.filter).toContain('[vout]')
    expect(g.filter).toContain('[aout]')
  })
  it('uses concat for cuts and xfade for transitions', () => {
    const p = project()
    p.clips = [newVideoClip('a', 4), newVideoClip('a', 4), { ...newVideoClip('a', 4), transitionIn: { type: 'wipeleft', duration: 1 } }]
    const g = buildExportGraph(p, gopts)
    expect(g.filter).toMatch(/\[v0\]\[a0\]\[v1\]\[a1\]concat=n=2:v=1:a=1/)
    expect(g.filter).toMatch(/xfade=transition=wipeleft:duration=1:offset=7/)
    expect(g.filter).toMatch(/acrossfade=d=1/)
    expect(g.duration).toBe(11)
  })
  it('applies crop, rotation and cover fit in order', () => {
    const p = project()
    p.clips[0] = { ...p.clips[0], crop: { x: 0.25, y: 0, w: 0.5, h: 1 }, rotate: 90, fit: 'cover' }
    const g = buildExportGraph(p, gopts)
    expect(g.filter).toMatch(/crop=960:1080:480:0,transpose=clock,scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080/)
  })
  it('draws text with a textfile and timed enable', () => {
    const g = buildExportGraph(project({ texts: [text()] }), gopts)
    expect(g.filter).toContain("fontfile='C\\:/Windows/Fonts/segoeuib.ttf'")
    expect(g.filter).toContain("textfile='C\\:/tmp/t1.txt'")
    expect(g.filter).toContain("enable='between(t,1,3)'")
    expect(g.filter).toContain('fontsize=86')
  })
  it('stamps colour metadata on the output frames', () => {
    const g = buildExportGraph(project(), { ...gopts, color: { primaries: 'bt2020', transfer: 'smpte2084', space: 'bt2020nc' } })
    expect(g.filter).toContain('setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc[vout]')
    expect(buildExportGraph(project(), gopts).filter).toContain('null[vout]')
  })
  it('mixes music over the main audio with a delay', () => {
    const p = project({ media: [media('a'), media('m', { video: undefined })] })
    p.audioClips = [{ id: 'x', mediaId: 'm', track: 0, start: 1.5, in: 0, out: 10, volume: 0.5, fadeIn: 0, fadeOut: 1 }]
    const g = buildExportGraph(p, gopts)
    expect(g.inputs).toHaveLength(2)
    expect(g.filter).toMatch(/adelay=delays=1500:all=1/)
    expect(g.filter).toMatch(/amix=inputs=2:duration=first:dropout_transition=0:normalize=0/)
  })
  it('makes silent audio for clips without sound and skips audio when nothing has any', () => {
    const silent = project({ media: [media('a', { audio: undefined })] })
    expect(buildExportGraph(silent, gopts).audioLabel).toBeNull()
    const mixed = project({ media: [media('a'), media('b', { audio: undefined })] })
    mixed.clips.push(newVideoClip('b', 3))
    expect(buildExportGraph(mixed, gopts).filter).toMatch(/anullsrc=channel_layout=stereo:sample_rate=48000/)
  })
})

describe('export target', () => {
  it('refuses to export over one of the source files', async () => {
    const { runExport, sourceAt } = await import('../src/main/export/exporter')
    const m = media('m1', { path: 'C:\\Videos\\NVIDIA\\doublejump.mp4' })
    const p = project({ media: [m] })
    expect(sourceAt(p, 'c:/videos/nvidia/DoubleJump.mp4')).toBe(m.path)
    expect(sourceAt(p, 'C:\\Videos\\NVIDIA\\doublejump (edit).mp4')).toBeUndefined()
    await expect(runExport(p, settings({ outputPath: 'C:/Videos/NVIDIA/doublejump.mp4' }), { tempDir: 'C:/tmp' })).rejects.toThrow(/one of the videos you're editing/)
  })
})

describe('replace original', () => {
  it('writes next to the source under a temporary name with the same extension', async () => {
    const { replaceTempPath, editName } = await import('../src/main/export/exporter')
    expect(replaceTempPath('C:\\Videos\\doublejump.mp4')).toMatch(/[\\/]doublejump\.clipnship-tmp\.mp4$/)
    expect(replaceTempPath('C:\\Videos\\doublejump.mp4').startsWith('C:\\Videos')).toBe(true)
    expect(editName('C:\\Videos\\doublejump.mp4')).toBe('C:\\Videos\\doublejump (edit).mp4')
  })

  it('trashes the original, then moves the export into its place', async () => {
    const { mkdtempSync, writeFileSync, readFileSync, existsSync, renameSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { swapIn, replaceTempPath } = await import('../src/main/export/exporter')
    const dir = mkdtempSync(join(tmpdir(), 'cns-swap-'))
    const target = join(dir, 'clip.mp4')
    const tmp = replaceTempPath(target)
    writeFileSync(target, 'original')
    writeFileSync(tmp, 'export')
    const bin = join(dir, 'bin.mp4')
    const r = await swapIn(tmp, target, async (p) => renameSync(p, bin))
    expect(r.ok).toBe(true)
    expect(readFileSync(target, 'utf8')).toBe('export')
    expect(readFileSync(bin, 'utf8')).toBe('original')
    expect(existsSync(tmp)).toBe(false)
  })

  it('keeps the original and saves the export under another name if the original cannot be trashed', async () => {
    const { mkdtempSync, writeFileSync, readFileSync, existsSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { swapIn, replaceTempPath } = await import('../src/main/export/exporter')
    const dir = mkdtempSync(join(tmpdir(), 'cns-swap-'))
    const target = join(dir, 'clip.mp4')
    const tmp = replaceTempPath(target)
    writeFileSync(target, 'original')
    writeFileSync(join(dir, 'clip (edit).mp4'), 'older edit')
    writeFileSync(tmp, 'export')
    const r = await swapIn(tmp, target, async () => {
      throw new Error('file in use')
    })
    expect(r.ok).toBe(false)
    expect(readFileSync(target, 'utf8')).toBe('original')
    expect(readFileSync(join(dir, 'clip (edit 2).mp4'), 'utf8')).toBe('export')
    expect(readFileSync(join(dir, 'clip (edit).mp4'), 'utf8')).toBe('older edit')
    expect(existsSync(tmp)).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/clip \(edit 2\)\.mp4/)
  })
})
