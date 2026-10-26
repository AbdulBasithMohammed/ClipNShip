import type { MediaInfo } from '@shared/types'
import { runFfmpeg } from './runner'

/** N evenly spaced JPEG thumbnails (data URLs) using fast keyframe seeks. */
export async function makeThumbnails(m: MediaInfo, count = 8, height = 72): Promise<string[]> {
  if (!m.video) return []
  const times = Array.from({ length: count }, (_, i) => (m.duration * (i + 0.5)) / count)
  const shots = await Promise.all(
    times.map(async (t) => {
      const r = await runFfmpeg(
        ['-v', 'error', '-ss', t.toFixed(3), '-i', m.path, '-frames:v', '1', '-vf', `scale=-2:${height}`, '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '5', 'pipe:1'],
        { binaryStdout: true }
      ).catch(() => null)
      return r && r.code === 0 && r.raw?.length ? `data:image/jpeg;base64,${r.raw.toString('base64')}` : ''
    })
  )
  return shots.filter(Boolean)
}

/** Peak levels (0..1), `perSecond` buckets per second, for drawing audio waveforms. */
export async function makeWaveform(m: MediaInfo, perSecond = 20): Promise<number[]> {
  if (!m.audio) return []
  const rate = 4000
  const r = await runFfmpeg(['-v', 'error', '-i', m.path, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], {
    binaryStdout: true
  }).catch(() => null)
  if (!r || r.code !== 0 || !r.raw) return []
  const samples = new Int16Array(r.raw.buffer, r.raw.byteOffset, Math.floor(r.raw.length / 2))
  const bucket = Math.max(1, Math.floor(rate / perSecond))
  const peaks: number[] = []
  for (let i = 0; i < samples.length; i += bucket) {
    let max = 0
    const end = Math.min(samples.length, i + bucket)
    for (let j = i; j < end; j++) {
      const v = Math.abs(samples[j])
      if (v > max) max = v
    }
    peaks.push(Math.round((max / 32768) * 1000) / 1000)
  }
  return peaks
}
