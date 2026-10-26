import type { EncoderBackend, EncoderSupport } from '@shared/types'
import { runFfmpeg } from './runner'

const GPU: Exclude<EncoderBackend, 'cpu'>[] = ['nvenc', 'qsv', 'amf']
const CODECS = ['h264', 'hevc', 'av1'] as const

let cached: Promise<EncoderSupport> | null = null

/** Encode one tiny frame with each GPU encoder to see which ones this PC actually supports. */
export function detectEncoders(): Promise<EncoderSupport> {
  if (!cached) cached = detect()
  return cached
}

async function works(encoder: string): Promise<boolean> {
  const r = await runFfmpeg([
    '-v', 'error',
    '-f', 'lavfi', '-i', 'color=black:s=320x240:r=30:d=0.2',
    '-frames:v', '3',
    '-c:v', encoder,
    '-f', 'null', '-'
  ]).catch(() => null)
  return !!r && r.code === 0
}

async function detect(): Promise<EncoderSupport> {
  const support: EncoderSupport = { h264: ['cpu'], hevc: ['cpu'], av1: ['cpu'] }
  await Promise.all(
    CODECS.flatMap((codec) =>
      GPU.map(async (gpu) => {
        if (await works(`${codec}_${gpu}`)) support[codec].push(gpu)
      })
    )
  )
  for (const c of CODECS) support[c].sort((a, b) => ['cpu', ...GPU].indexOf(a) - ['cpu', ...GPU].indexOf(b))
  return support
}
