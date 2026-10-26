// Upload a finished video to B2 as a shareable clip: <id>/video.mp4, thumb.jpg, index.html, meta.json.
// Links are signed with a download authorization that lasts up to 7 days; renewing re-signs them.
import { randomBytes } from 'node:crypto'
import { extname } from 'node:path'
import type { SharedClip } from '@shared/types'
import { probeMedia } from '../ffmpeg/probe'
import { runFfmpeg } from '../ffmpeg/runner'
import { isDownloadCap, type B2Client, type B2File } from './b2'
import { renderSharePage } from './sharePage'

const ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function newClipId(length = 10): string {
  const bytes = randomBytes(length)
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('')
}

const DAY = 86400
const VIDEO_TYPES: Record<string, string> = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' }

export interface UploadProgress {
  stage: 'upload' | 'finish'
  fraction: number
}

async function thumbnail(path: string, duration: number): Promise<Buffer> {
  const t = Math.min(1, duration / 2)
  const r = await runFfmpeg(
    ['-v', 'error', '-ss', t.toFixed(3), '-i', path, '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '3', 'pipe:1'],
    { binaryStdout: true }
  )
  if (r.code !== 0 || !r.raw?.length) throw new Error(`Couldn't make a thumbnail: ${r.stderr.trim().split('\n').pop()}`)
  return r.raw
}

/** Sign the clip's files for `days` and (re)write its share page and metadata. */
async function publish(b2: B2Client, base: Omit<SharedClip, 'expiresAt' | 'pageUrl' | 'videoUrl' | 'thumbUrl'>, days: number): Promise<SharedClip> {
  const seconds = Math.max(1, Math.min(7, days)) * DAY
  const token = await b2.downloadAuthorization(`${base.id}/`, seconds)
  const clip: SharedClip = {
    ...base,
    expiresAt: new Date(Date.now() + seconds * 1000).toISOString(),
    pageUrl: b2.fileUrl(`${base.id}/index.html`, token),
    videoUrl: b2.fileUrl(`${base.id}/video.mp4`, token),
    thumbUrl: b2.fileUrl(`${base.id}/thumb.jpg`, token)
  }
  await b2.upload(`${base.id}/index.html`, Buffer.from(renderSharePage(clip), 'utf8'), {
    contentType: 'text/html; charset=utf-8',
    info: { 'b2-cache-control': 'no-cache' }
  })
  await writeMeta(b2, clip)
  return clip
}

/**
 * meta.json carries the clip details twice: as the file body, and in its B2 file info.
 * Listings return file info, so the dashboard and Renew never need a download (downloads
 * count against B2's free daily limit; listings don't).
 */
async function writeMeta(b2: B2Client, clip: SharedClip) {
  const { playUrl: _play, ...stored } = clip
  await b2.upload(`${clip.id}/meta.json`, Buffer.from(JSON.stringify(stored, null, 2), 'utf8'), {
    contentType: 'application/json',
    info: { clip: JSON.stringify(stored) }
  })
}

/** Clip details from a meta.json listing entry, downloading (and upgrading) older clips if needed. */
async function readMeta(b2: B2Client, f: B2File): Promise<SharedClip> {
  if (f.fileInfo?.clip) return JSON.parse(f.fileInfo.clip) as SharedClip
  const clip = JSON.parse(await b2.downloadText(f.fileName)) as SharedClip
  await writeMeta(b2, clip).catch(() => {}) // store details in file info from now on
  return clip
}

export async function uploadClip(
  b2: B2Client,
  path: string,
  o: { title: string; expiryDays: number; signal?: AbortSignal; onProgress?: (p: UploadProgress) => void }
): Promise<SharedClip> {
  const contentType = VIDEO_TYPES[extname(path).toLowerCase()]
  if (!contentType) throw new Error('Only MP4, MOV and WebM videos can be shared (browsers can’t play other formats).')
  const info = await probeMedia(path)
  if (!info.video) throw new Error('That file has no video.')
  const id = newClipId()
  const thumb = await thumbnail(path, info.duration)
  await b2.upload(`${id}/video.mp4`, path, {
    contentType,
    info: { 'b2-cache-control': 'public, max-age=604800, immutable' },
    signal: o.signal,
    onProgress: (sent, total) => o.onProgress?.({ stage: 'upload', fraction: sent / total })
  })
  o.onProgress?.({ stage: 'finish', fraction: 1 })
  await b2.upload(`${id}/thumb.jpg`, thumb, { contentType: 'image/jpeg' })
  return publish(
    b2,
    {
      id,
      title: o.title.trim() || info.name.replace(/\.[^.]+$/, ''),
      createdAt: new Date().toISOString(),
      size: info.size,
      width: info.video.width,
      height: info.video.height,
      duration: info.duration
    },
    o.expiryDays
  )
}

/** New link for an existing clip (old links keep working until they expire). */
export async function renewClip(b2: B2Client, id: string, days: number): Promise<SharedClip> {
  const f = (await b2.listFiles(`${id}/meta.json`)).find((x) => x.fileName === `${id}/meta.json`)
  if (!f) throw new Error('That clip no longer exists.')
  const old = await readMeta(b2, f)
  const { expiresAt: _e, pageUrl: _p, videoUrl: _v, thumbUrl: _t, ...base } = old
  return publish(b2, base, days)
}

/** All shared clips, newest first. Thumbnails and in-app playback get fresh 6-hour links. */
export async function listClips(b2: B2Client): Promise<SharedClip[]> {
  const files = await b2.listFiles()
  const metas = files.filter((f) => f.fileName.endsWith('/meta.json'))
  const clips: SharedClip[] = []
  let capped: unknown = null
  for (let i = 0; i < metas.length; i += 8) {
    const batch = await Promise.all(
      metas.slice(i, i + 8).map((f) =>
        readMeta(b2, f).catch((e) => {
          if (isDownloadCap(e)) capped = e
          return null
        })
      )
    )
    clips.push(...(batch.filter(Boolean) as SharedClip[]))
  }
  // Don't pretend the bucket is empty when we simply couldn't read older clips.
  if (capped && !clips.length) throw capped
  if (clips.length) {
    const token = await b2.downloadAuthorization('', 6 * 3600)
    for (const c of clips) {
      c.thumbUrl = b2.fileUrl(`${c.id}/thumb.jpg`, token)
      c.playUrl = b2.fileUrl(`${c.id}/video.mp4`, token)
    }
  }
  return clips.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function deleteClip(b2: B2Client, id: string): Promise<void> {
  if (!/^[A-Za-z0-9]+$/.test(id)) throw new Error('Bad clip id')
  await b2.deletePrefix(`${id}/`)
}
