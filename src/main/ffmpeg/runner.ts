import { spawn, type ChildProcess } from 'node:child_process'
import { ffmpegPath, ffprobePath } from './paths'

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled')
  }
}

export interface FfmpegProgress {
  outTime: number // seconds of output written
  speed?: number
}

export interface RunOptions {
  onProgress?: (p: FfmpegProgress) => void
  signal?: AbortSignal
  /** Keep stdout as a Buffer (for raw PCM etc.). */
  binaryStdout?: boolean
}

function run(bin: string, args: string[], opts: RunOptions = {}): Promise<RunResult & { raw?: Buffer }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new CancelledError())
    const child: ChildProcess = spawn(bin, args, { windowsHide: true })
    const out: Buffer[] = []
    let stderr = ''
    let progressBuf = ''

    child.stdout!.on('data', (d: Buffer) => {
      if (opts.onProgress) {
        progressBuf += d.toString()
        let nl: number
        let block: Record<string, string> = {}
        while ((nl = progressBuf.indexOf('\n')) >= 0) {
          const line = progressBuf.slice(0, nl).trim()
          progressBuf = progressBuf.slice(nl + 1)
          const eq = line.indexOf('=')
          if (eq < 0) continue
          block[line.slice(0, eq)] = line.slice(eq + 1)
          if (line.startsWith('progress=')) {
            const us = Number(block.out_time_us ?? block.out_time_ms)
            const speed = parseFloat(block.speed ?? '')
            if (isFinite(us)) opts.onProgress({ outTime: us / 1e6, speed: isFinite(speed) ? speed : undefined })
            block = {}
          }
        }
      } else out.push(d)
    })
    child.stderr!.on('data', (d: Buffer) => {
      stderr += d.toString()
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000)
    })

    const onAbort = () => child.kill('SIGKILL')
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.on('error', reject)
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.signal?.aborted) return reject(new CancelledError())
      const raw = Buffer.concat(out)
      resolve({ code: code ?? -1, stdout: opts.binaryStdout ? '' : raw.toString(), stderr, raw })
    })
  })
}

export function runFfmpeg(args: string[], opts?: RunOptions) {
  const base = ['-hide_banner', '-nostdin', '-y']
  const progress = opts?.onProgress ? ['-progress', 'pipe:1', '-nostats'] : []
  return run(ffmpegPath(), [...base, ...progress, ...args], opts)
}

export function runFfprobe(args: string[], opts?: RunOptions) {
  return run(ffprobePath(), ['-hide_banner', ...args], opts)
}

/** Run ffmpeg and throw a readable error on failure. */
export async function ffmpegOrThrow(args: string[], opts?: RunOptions): Promise<RunResult & { raw?: Buffer }> {
  const r = await runFfmpeg(args, opts)
  if (r.code !== 0) {
    const tail = r.stderr.trim().split('\n').slice(-12).join('\n')
    throw new Error(`FFmpeg failed (exit ${r.code}):\n${tail}`)
  }
  return r
}
