// YouTube Data API v3: resumable video upload and channel lookup. Electron-free.
import { open, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import type { UploadedVideo, YouTubeChannel as Channel, YouTubePrivacy as Privacy } from '@shared/types'

const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'
const API = 'https://www.googleapis.com/youtube/v3'
/** Chunks must be a multiple of 256 KiB. */
export const CHUNK = 8 * 1024 * 1024

type Fetch = typeof fetch
/** Returns a valid access token; force=true means the last one was rejected, so refresh it. */
export type TokenProvider = (force?: boolean) => Promise<string>

export interface VideoMeta {
  title: string
  description?: string
  privacy: Privacy
  /** YouTube category id. 20 = Gaming, 22 = People & Blogs. */
  categoryId?: string
  tags?: string[]
}

/** YouTube refuses titles over 100 characters and angle brackets anywhere in title or description. */
export function cleanMeta(m: VideoMeta): VideoMeta {
  const strip = (s: string) => s.replace(/[<>]/g, '')
  const title = [...strip(m.title).trim()].slice(0, 100).join('') || 'Untitled clip'
  let description = strip(m.description ?? '')
  while (Buffer.byteLength(description) > 5000) description = description.slice(0, -1)
  return { ...m, title, description }
}

const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.webm': 'video/webm' }

/** Turn a Google API error response into a sentence a person can act on. */
export async function apiError(res: Response, what: string): Promise<Error> {
  const j = (await res.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null
  const reason = j?.error?.errors?.[0]?.reason
  const msg = j?.error?.message ?? `HTTP ${res.status}`
  if (reason === 'quotaExceeded') return new Error('The YouTube API daily quota for your Google project is used up. It resets at midnight Pacific time.')
  if (reason === 'uploadLimitExceeded') return new Error('YouTube says this channel has hit its upload limit for now. Try again later.')
  if (reason === 'youtubeSignupRequired') return new Error('This Google account has no YouTube channel yet. Create one on youtube.com first.')
  if (res.status === 403 && /has not been used|is disabled/i.test(msg)) return new Error('The YouTube Data API is not enabled for your Google Cloud project. Enable it in the Google Cloud console.')
  return new Error(`${what}: ${msg}`)
}

/** fetch with one automatic token refresh on 401. */
async function authed(fetchImpl: Fetch, token: TokenProvider, url: string, init: RequestInit = {}): Promise<Response> {
  const go = async (force: boolean) =>
    fetchImpl(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${await token(force)}` } })
  const res = await go(false)
  return res.status === 401 ? go(true) : res
}

export async function getMyChannel(token: TokenProvider, fetchImpl: Fetch = fetch): Promise<Channel | null> {
  const res = await authed(fetchImpl, token, `${API}/channels?part=snippet&mine=true`)
  if (!res.ok) throw await apiError(res, 'Couldn’t read your YouTube channel')
  const j = (await res.json()) as { items?: { id: string; snippet: { title: string; thumbnails?: { default?: { url: string } } } }[] }
  const c = j.items?.[0]
  return c ? { id: c.id, title: c.snippet.title, thumbnail: c.snippet.thumbnails?.default?.url } : null
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(new Error('Cancelled'))))
  })

/** Next byte to send, from a 308 response's Range header ("bytes=0-1234"). */
const nextOffset = (res: Response) => {
  const m = /bytes=\d+-(\d+)/.exec(res.headers.get('range') ?? '')
  return m ? Number(m[1]) + 1 : 0
}

/**
 * Upload a file with YouTube's resumable protocol. Survives dropped connections and 5xx errors
 * by asking the server how much it has and carrying on from there.
 */
export async function uploadVideo(
  path: string,
  meta: VideoMeta,
  token: TokenProvider,
  opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal; fetchImpl?: Fetch; chunkSize?: number } = {}
): Promise<UploadedVideo> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const chunkSize = opts.chunkSize ?? CHUNK
  const m = cleanMeta(meta)
  const total = (await stat(path)).size
  if (!total) throw new Error('The video file is empty.')

  const init = await authed(fetchImpl, token, UPLOAD_URL, {
    method: 'POST',
    signal: opts.signal,
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(total),
      'X-Upload-Content-Type': MIME[extname(path).toLowerCase()] ?? 'video/*'
    },
    body: JSON.stringify({
      snippet: { title: m.title, description: m.description, categoryId: m.categoryId ?? '20', tags: m.tags },
      status: { privacyStatus: m.privacy, selfDeclaredMadeForKids: false }
    })
  })
  if (!init.ok) throw await apiError(init, 'YouTube refused the upload')
  const session = init.headers.get('location')
  if (!session) throw new Error('YouTube didn’t return an upload address.')

  const fh = await open(path, 'r')
  try {
    let offset = 0
    let failures = 0
    const buf = Buffer.alloc(Math.min(chunkSize, total))
    for (;;) {
      if (opts.signal?.aborted) throw new Error('Cancelled')
      let res: Response
      if (offset < total) {
        const len = Math.min(chunkSize, total - offset)
        const { bytesRead } = await fh.read(buf, 0, len, offset)
        try {
          res = await authed(fetchImpl, token, session, {
            method: 'PUT',
            signal: opts.signal,
            headers: { 'Content-Length': String(bytesRead), 'Content-Range': `bytes ${offset}-${offset + bytesRead - 1}/${total}` },
            body: buf.subarray(0, bytesRead)
          })
        } catch (e) {
          if (opts.signal?.aborted) throw new Error('Cancelled')
          res = new Response(null, { status: 599 }) // network drop: treat like a server error
          void e
        }
      } else {
        // everything sent but no final answer yet: ask for the status
        res = await authed(fetchImpl, token, session, { method: 'PUT', signal: opts.signal, headers: { 'Content-Length': '0', 'Content-Range': `bytes */${total}` } })
      }

      if (res.status === 200 || res.status === 201) {
        const v = (await res.json()) as { id: string; status?: { privacyStatus?: Privacy } }
        opts.onProgress?.(1)
        return { id: v.id, url: `https://youtu.be/${v.id}`, privacy: v.status?.privacyStatus ?? m.privacy, requestedPrivacy: m.privacy }
      }
      if (res.status === 308) {
        offset = nextOffset(res)
        failures = 0
        opts.onProgress?.(offset / total)
        continue
      }
      if (res.status >= 500 || res.status === 429) {
        if (++failures > 8) throw new Error('The upload kept failing. Check your connection and try again.')
        await sleep(Math.min(30_000, 1000 * 2 ** failures), opts.signal)
        // find out how much arrived before carrying on
        const probe = await authed(fetchImpl, token, session, { method: 'PUT', signal: opts.signal, headers: { 'Content-Length': '0', 'Content-Range': `bytes */${total}` } }).catch(() => null)
        if (probe?.status === 308) offset = nextOffset(probe)
        else if (probe && (probe.status === 200 || probe.status === 201)) {
          const v = (await probe.json()) as { id: string; status?: { privacyStatus?: Privacy } }
          return { id: v.id, url: `https://youtu.be/${v.id}`, privacy: v.status?.privacyStatus ?? m.privacy, requestedPrivacy: m.privacy }
        }
        continue
      }
      if (res.status === 404 || res.status === 410) throw new Error('The upload session expired. Start the upload again.')
      throw await apiError(res, 'Upload failed')
    }
  } finally {
    await fh.close()
  }
}
