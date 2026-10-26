import { statSync } from 'node:fs'
import { basename, extname } from 'node:path'
import type { AudioStreamInfo, MediaInfo, VideoStreamInfo } from '@shared/types'
import { uid } from '@shared/timeline'
import { runFfprobe } from './runner'

/* eslint-disable @typescript-eslint/no-explicit-any */

function parseRate(r?: string): number {
  if (!r) return 0
  const [n, d] = r.split('/').map(Number)
  if (!d) return n || 0
  return n / d
}

function bitDepthOf(pixFmt: string, bitsPerRaw?: string): number {
  const raw = Number(bitsPerRaw)
  if (raw > 0) return raw
  const m = pixFmt.match(/p(\d{2})(le|be)?$/) || pixFmt.match(/(\d{2})(le|be)$/)
  if (m) return Number(m[1])
  return 8
}

function rotationOf(s: any): number {
  const side = (s.side_data_list ?? []).find((d: any) => d.rotation !== undefined)
  const r = side ? Number(side.rotation) : Number(s.tags?.rotate ?? 0)
  return ((Math.round(r) % 360) + 360) % 360
}

// What Chromium (Electron) can play without a proxy.
const PLAYABLE_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1'])
const PLAYABLE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac'])
const PLAYABLE_CONTAINERS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mp3', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.flac'])

export async function probeMedia(path: string): Promise<MediaInfo> {
  const r = await runFfprobe(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path])
  if (r.code !== 0) throw new Error(`Can't read ${basename(path)}: ${r.stderr.trim() || 'unknown format'}`)
  const j = JSON.parse(r.stdout)
  const streams: any[] = j.streams ?? []
  // Skip cover-art "video" streams in audio files.
  const vs = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const as = streams.find((s) => s.codec_type === 'audio')

  let video: VideoStreamInfo | undefined
  if (vs) {
    const rotation = rotationOf(vs)
    const swap = rotation === 90 || rotation === 270
    const pixFmt: string = vs.pix_fmt ?? 'yuv420p'
    video = {
      codec: vs.codec_name,
      profile: vs.profile,
      width: swap ? vs.height : vs.width,
      height: swap ? vs.width : vs.height,
      fps: parseRate(vs.avg_frame_rate) || parseRate(vs.r_frame_rate) || 30,
      pixFmt,
      bitDepth: bitDepthOf(pixFmt, vs.bits_per_raw_sample),
      colorPrimaries: vs.color_primaries,
      colorTransfer: vs.color_transfer,
      colorSpace: vs.color_space,
      colorRange: vs.color_range,
      bitrate: Number(vs.bit_rate) || undefined,
      rotation
    }
  }
  let audio: AudioStreamInfo | undefined
  if (as) {
    audio = {
      codec: as.codec_name,
      sampleRate: Number(as.sample_rate) || 48000,
      channels: Number(as.channels) || 2,
      channelLayout: as.channel_layout,
      bitrate: Number(as.bit_rate) || undefined
    }
  }
  if (!video && !audio) throw new Error(`${basename(path)} has no audio or video streams`)

  const ext = extname(path).toLowerCase()
  const needsProxy =
    !PLAYABLE_CONTAINERS.has(ext) ||
    (!!video && (!PLAYABLE_VIDEO.has(video.codec) || video.bitDepth > 8 || !/^yuvj?420p$/.test(video.pixFmt))) ||
    (!!audio && !PLAYABLE_AUDIO.has(audio.codec) && !audio.codec.startsWith('pcm_'))

  return {
    id: uid('media'),
    path,
    name: basename(path),
    container: ext.slice(1),
    duration: Number(j.format?.duration) || Number(vs?.duration) || Number(as?.duration) || 0,
    size: Number(j.format?.size) || statSync(path).size,
    video,
    audio,
    needsProxy
  }
}

/** Keyframe timestamps of the first video stream (reads packets only, no decoding). */
export async function probeKeyframes(path: string): Promise<number[]> {
  const r = await runFfprobe([
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'packet=pts_time,flags',
    '-of', 'csv=p=0',
    path
  ])
  if (r.code !== 0) return []
  const out: number[] = []
  for (const line of r.stdout.split('\n')) {
    const [t, flags] = line.trim().split(',')
    if (flags?.includes('K')) {
      const n = Number(t)
      if (isFinite(n)) out.push(n)
    }
  }
  return out.sort((a, b) => a - b)
}
