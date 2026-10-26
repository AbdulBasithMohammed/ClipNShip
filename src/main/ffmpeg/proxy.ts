import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { MediaInfo } from '@shared/types'
import { ffmpegOrThrow, type RunOptions } from './runner'

const hashOf = (m: MediaInfo) => {
  const st = statSync(m.path)
  return createHash('sha1').update(`${m.path}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16)
}

/**
 * Low-res H.264/AAC copy for editing preview only. Exports always read the original file.
 * Keyframe every 0.5 s keeps timeline scrubbing snappy.
 */
export async function ensureProxy(m: MediaInfo, cacheDir: string, opts?: RunOptions): Promise<string> {
  mkdirSync(cacheDir, { recursive: true })
  const out = join(cacheDir, `${hashOf(m)}.mp4`)
  if (existsSync(out)) return out
  const tmp = `${out}.part.mp4`
  const args = ['-i', m.path]
  if (m.video) {
    const fps = Math.min(60, Math.round(m.video.fps) || 30)
    args.push(
      '-map', '0:v:0',
      '-vf', `scale=-2:'min(720,ih)':flags=bicubic,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
      '-g', String(Math.max(1, Math.round(fps / 2))), '-keyint_min', '1'
    )
  }
  if (m.audio) args.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', '160k', '-ac', '2')
  args.push('-movflags', '+faststart', tmp)
  await ffmpegOrThrow(args, opts)
  renameSync(tmp, out)
  return out
}
