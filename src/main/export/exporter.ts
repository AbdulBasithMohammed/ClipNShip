import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type { ExportPlan, ExportSettings, Project } from '@shared/types'
import { ffmpegOrThrow } from '../ffmpeg/runner'
import { probeKeyframes } from '../ffmpeg/probe'
import { audioEncodeArgs, containerArgs, resolveCodec, sourceColor, usedMedia, videoEncodeArgs } from './encodeSettings'
import { buildExportGraph } from './filterGraph'
import { exportLossless } from './losslessExport'
import { planExport } from './planner'

export interface ExportRunOptions {
  tempDir: string
  fontDir?: string
  signal?: AbortSignal
  onProgress?: (stage: string, fraction: number, speed?: number) => void
}

const keyframeCache = new Map<string, Promise<number[]>>()
export function keyframesFor(path: string): Promise<number[]> {
  if (!keyframeCache.has(path)) keyframeCache.set(path, probeKeyframes(path))
  return keyframeCache.get(path)!
}

export async function keyframesForProject(project: Project): Promise<Record<string, number[]>> {
  const out: Record<string, number[]> = {}
  await Promise.all(
    usedMedia(project).map(async (m) => {
      if (m.video) out[m.id] = await keyframesFor(m.path)
    })
  )
  return out
}

/** Build the full ffmpeg argument list for a re-encode. Exposed for tests and debugging. */
export function reencodeArgs(project: Project, s: ExportSettings, plan: ExportPlan, work: string, fontDir: string) {
  const codec = resolveCodec(project, s)
  const color = sourceColor(project)
  const v = videoEncodeArgs(codec, s, color)
  const textFiles: Record<string, string> = {}
  project.texts.forEach((t, i) => {
    const p = join(work, `text${i}.txt`)
    writeFileSync(p, t.text, 'utf8')
    textFiles[t.id] = p
  })
  const firstAudio = usedMedia(project).find((m) => m.audio)?.audio
  const sampleRate = firstAudio && firstAudio.sampleRate >= 44100 ? firstAudio.sampleRate : 48000
  // Filters run in the 8/10-bit planar format the encoder wants.
  const graphFmt = v.tenBit ? 'yuv420p10le' : 'yuv420p'
  const g = buildExportGraph(project, {
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    sampleRate,
    pixFmt: graphFmt,
    fontDir,
    textFiles,
    color: { primaries: color.primaries, transfer: color.transfer, space: color.space }
  })
  const script = join(work, 'graph.txt')
  writeFileSync(script, g.filter, 'utf8')

  const args: string[] = []
  for (const inp of g.inputs) args.push('-ss', inp.ss.toFixed(6), '-t', inp.t.toFixed(6), '-i', inp.path)
  args.push('-/filter_complex', script, '-map', g.videoLabel)
  if (g.audioLabel) args.push('-map', g.audioLabel)
  args.push(...v.args, '-r', String(plan.fps))
  if (g.audioLabel) args.push(...audioEncodeArgs(s.audioCodec, s.audioBitrate))
  args.push('-t', g.duration.toFixed(6), ...containerArgs(s.container), s.outputPath)
  return { args, duration: g.duration, warnings: v.warnings, codec }
}

/** The project's source file that `outputPath` points at, if any. FFmpeg can't write over a file it is reading. */
export function sourceAt(project: Project, outputPath: string): string | undefined {
  const norm = (p: string) => resolve(p).toLowerCase()
  return project.media.find((m) => norm(m.path) === norm(outputPath))?.path
}

/** "clip.mp4" → "clip (edit).mp4", in the same folder. */
export const editName = (p: string): string => p.replace(/(\.[^.\\/]+)?$/, ' (edit)$1')

/** Where a replace export is written before it takes the original's place: same folder (so the swap is a rename), same extension (so FFmpeg picks the same container). */
export function replaceTempPath(target: string): string {
  const ext = extname(target)
  return join(dirname(target), `${basename(target, ext)}.clipnship-tmp${ext}`)
}

export type SwapResult = { ok: true } | { ok: false; error: string; savedAs?: string }

/**
 * Put a finished export (`tmp`) in place of `target`. The original is moved with `trash`
 * (the Recycle Bin in the app) rather than deleted. If it can't be moved, the export is kept
 * under an "(edit)" name so the render isn't lost.
 */
export async function swapIn(tmp: string, target: string, trash: (p: string) => Promise<void>): Promise<SwapResult> {
  if (!existsSync(tmp)) return { ok: false, error: 'The exported file is missing, so the original was left alone.' }
  try {
    await trash(target)
  } catch (e) {
    let savedAs = editName(target)
    for (let n = 2; existsSync(savedAs); n++) savedAs = target.replace(/(\.[^.\\/]+)?$/, ` (edit ${n})$1`)
    try {
      renameSync(tmp, savedAs)
    } catch {
      return { ok: false, error: `Couldn't move ${basename(target)} to the Recycle Bin (${(e as Error).message}). The export is at ${tmp}.`, savedAs: tmp }
    }
    return { ok: false, error: `Couldn't move ${basename(target)} to the Recycle Bin (${(e as Error).message}), so the original was kept. The export was saved as ${basename(savedAs)}.`, savedAs }
  }
  keyframeCache.delete(target)
  try {
    renameSync(tmp, target)
  } catch (e) {
    return { ok: false, error: `The original is in the Recycle Bin, but the export couldn't take its place (${(e as Error).message}). It's at ${tmp}.`, savedAs: tmp }
  }
  return { ok: true }
}

export async function runExport(project: Project, s: ExportSettings, o: ExportRunOptions): Promise<ExportPlan> {
  const src = sourceAt(project, s.outputPath)
  if (src) throw new Error(`Can't save the export as ${basename(src)}: that's one of the videos you're editing. Pick a different name or folder.`)
  const keyframes = await keyframesForProject(project)
  const plan = planExport(project, s, keyframes)
  if (s.mode === 'lossless' && !plan.losslessPossible)
    throw new Error(`Lossless export isn't possible: ${plan.reasons.join('; ')}`)
  if (plan.mode === 'reencode' && plan.reasons.some((r) => r.includes("can't go in")))
    throw new Error(plan.reasons.find((r) => r.includes("can't go in")))

  if (plan.mode === 'lossless') {
    await exportLossless(project, s, {
      tempDir: o.tempDir,
      keyframes,
      signal: o.signal,
      onStage: (stage, f) => o.onProgress?.(stage, f)
    })
    return plan
  }

  const work = join(o.tempDir, `encode-${Date.now()}`)
  mkdirSync(work, { recursive: true })
  try {
    const fontDir = o.fontDir ?? join(process.env.WINDIR || 'C:\\Windows', 'Fonts')
    const { args, duration, warnings } = reencodeArgs(project, s, plan, work, fontDir)
    plan.warnings.push(...warnings)
    o.onProgress?.('Encoding', 0)
    await ffmpegOrThrow(args, {
      signal: o.signal,
      onProgress: (p) => o.onProgress?.('Encoding', Math.min(1, p.outTime / Math.max(0.001, duration)), p.speed)
    })
    return plan
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
