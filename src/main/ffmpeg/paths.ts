import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

let ffmpegDir: string | null = null

/** Set where ffmpeg.exe / ffprobe.exe live (packaged: resources/ffmpeg). */
export function setFfmpegDir(dir: string): void {
  ffmpegDir = dir
}

function dir(): string {
  if (ffmpegDir) return ffmpegDir
  if (process.env.CLIPNSHIP_FFMPEG_DIR) return process.env.CLIPNSHIP_FFMPEG_DIR
  return resolve(process.cwd(), 'resources', 'ffmpeg')
}

const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name)

export const ffmpegPath = (): string => join(dir(), exe('ffmpeg'))
export const ffprobePath = (): string => join(dir(), exe('ffprobe'))

export function ffmpegAvailable(): boolean {
  return existsSync(ffmpegPath()) && existsSync(ffprobePath())
}
