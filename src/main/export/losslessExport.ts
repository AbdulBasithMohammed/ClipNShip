import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExportSettings, Project } from '@shared/types'
import { ffmpegOrThrow, type RunOptions } from '../ffmpeg/runner'
import { containerArgs } from './encodeSettings'
import { keyframeBefore } from './planner'

export interface LosslessOptions extends RunOptions {
  tempDir: string
  keyframes: Record<string, number[]>
  onStage?: (stage: string, fraction: number) => void
}

/**
 * Stream-copy export: no decoding or encoding, so every frame is bit-identical to the source.
 * Each clip is copied out starting on the keyframe at/before its in-point, then the
 * segments are joined with the concat demuxer.
 */
export async function exportLossless(project: Project, s: ExportSettings, o: LosslessOptions): Promise<void> {
  const media = new Map(project.media.map((m) => [m.id, m]))
  const ext = s.container
  const work = join(o.tempDir, `lossless-${Date.now()}`)
  mkdirSync(work, { recursive: true })
  try {
    const segs: string[] = []
    const total = project.clips.reduce((t, c) => t + (c.out - c.in), 0)
    let done = 0
    for (const [i, c] of project.clips.entries()) {
      const m = media.get(c.mediaId)!
      const start = keyframeBefore(o.keyframes[c.mediaId], c.in)
      const seg = project.clips.length === 1 ? s.outputPath : join(work, `seg${i}.${ext}`)
      const args = ['-ss', start.toFixed(6), '-i', m.path, '-t', (c.out - start).toFixed(6), '-map', '0:v:0']
      if (m.audio) args.push('-map', '0:a:0')
      args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero', '-map_metadata', '0', ...containerArgs(s.container), seg)
      const base = done
      await ffmpegOrThrow(args, {
        signal: o.signal,
        onProgress: (p) => o.onStage?.(`Copying clip ${i + 1}/${project.clips.length}`, Math.min(1, (base + p.outTime) / total))
      })
      done += c.out - c.in
      segs.push(seg)
    }
    if (segs.length > 1) {
      o.onStage?.('Joining clips', 0.98)
      const list = join(work, 'list.txt')
      writeFileSync(list, segs.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'))
      await ffmpegOrThrow(
        ['-f', 'concat', '-safe', '0', '-i', list, '-map', '0', '-c', 'copy', ...containerArgs(s.container), s.outputPath],
        { signal: o.signal }
      )
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
