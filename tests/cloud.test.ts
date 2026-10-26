// Live Backblaze B2 test. Runs only when .env.local has B2_KEY_ID / B2_APP_KEY and FFmpeg is installed.
// It uses (or creates) the account's private "clipnship-…" bucket and deletes everything it uploads.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ffmpegAvailable, setFfmpegDir } from '../src/main/ffmpeg/paths'
import { ffmpegOrThrow } from '../src/main/ffmpeg/runner'
import { B2Client } from '../src/main/cloud/b2'
import { deleteClip, listClips, renewClip, uploadClip } from '../src/main/cloud/share'
import type { SharedClip } from '../src/shared/types'

setFfmpegDir(resolve(__dirname, '..', 'resources', 'ffmpeg'))
const envFile = resolve(__dirname, '..', '.env.local')
const env: Record<string, string> = existsSync(envFile)
  ? Object.fromEntries(readFileSync(envFile, 'utf8').trim().split(/\r?\n/).map((l) => l.split(/=(.*)/s).slice(0, 2) as [string, string]))
  : {}
const enabled = !!env.B2_KEY_ID && !!env.B2_APP_KEY && ffmpegAvailable()

const work = join(tmpdir(), `clipnship-cloud-${Date.now()}`)
const uploaded: string[] = []

describe.skipIf(!enabled)('Backblaze B2 sharing (live)', () => {
  let b2: B2Client
  let small: SharedClip
  let big: SharedClip

  beforeAll(async () => {
    mkdirSync(work, { recursive: true })
    await Promise.all([
      ffmpegOrThrow(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', join(work, 'small.mp4')]),
      // noisy picture at high quality -> roughly 40-80 MB, which forces a multi-part upload
      ffmpegOrThrow(['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=6,noise=alls=60:allf=t', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '8', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(work, 'big.mp4')])
    ])
    b2 = new B2Client(env.B2_KEY_ID, env.B2_APP_KEY)
    await b2.ensureBucket()
  })

  afterAll(async () => {
    for (const id of uploaded) await deleteClip(b2, id).catch(() => {})
    rmSync(work, { recursive: true, force: true })
  })

  it('uses a private bucket', () => {
    expect(b2.bucketName).toMatch(/^clipnship-/)
  })

  it('uploads a clip and serves a share page with Discord embed tags', async () => {
    small = await uploadClip(b2, join(work, 'small.mp4'), { title: 'Test <clip> & "quotes"', expiryDays: 1 })
    uploaded.push(small.id)
    expect(small).toMatchObject({ width: 1280, height: 720 })

    const page = await fetch(small.pageUrl)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toMatch(/text\/html/)
    const html = await page.text()
    expect(html).toContain('<meta property="og:video" content="')
    expect(html).toContain('<meta property="og:video:type" content="video/mp4">')
    expect(html).toContain('Test &lt;clip&gt; &amp; &quot;quotes&quot;')

    const video = await fetch(small.videoUrl, { headers: { Range: 'bytes=0-99' } })
    expect(video.status).toBe(206) // seeking works
    expect(video.headers.get('content-type')).toBe('video/mp4')
    const thumb = await fetch(small.thumbUrl)
    expect(thumb.headers.get('content-type')).toBe('image/jpeg')
  })

  it('refuses files without a signed link', async () => {
    const unsigned = small.videoUrl.replace(/\?Authorization=.*/, '')
    expect((await fetch(unsigned)).status).toBe(401)
  })

  it('uploads a large file in parts, byte-for-byte', async () => {
    const path = join(work, 'big.mp4')
    const size = statSync(path).size
    expect(size).toBeGreaterThan(25 * 1024 * 1024)
    const fractions: number[] = []
    big = await uploadClip(b2, path, { title: 'Big', expiryDays: 1, onProgress: (p) => p.stage === 'upload' && fractions.push(p.fraction) })
    uploaded.push(big.id)
    expect(fractions.length).toBeGreaterThan(1)
    // Check the size plus the first and last 2 MB (spanning the first/last parts) instead of
    // downloading everything: B2's free tier only allows 1 GB of downloads per day.
    const local = readFileSync(path)
    const span = 2 * 1024 * 1024
    const head = await fetch(big.videoUrl, { headers: { Range: `bytes=0-${span - 1}` } })
    expect(head.headers.get('content-range')).toBe(`bytes 0-${span - 1}/${size}`)
    expect(Buffer.from(await head.arrayBuffer()).equals(local.subarray(0, span))).toBe(true)
    const tail = await fetch(big.videoUrl, { headers: { Range: `bytes=${size - span}-${size - 1}` } })
    expect(Buffer.from(await tail.arrayBuffer()).equals(local.subarray(size - span))).toBe(true)
  })

  it('lists and renews clips without any downloads (they count against the daily cap)', async () => {
    const clip = await uploadClip(b2, join(work, 'small.mp4'), { title: 'No-download listing', expiryDays: 1 })
    uploaded.push(clip.id)
    const realFetch = globalThis.fetch
    const downloads: string[] = []
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url.startsWith(b2.downloadUrl)) downloads.push(url)
      return realFetch(input, init)
    }) as typeof fetch
    try {
      const list = await listClips(b2)
      expect(list.find((c) => c.id === clip.id)?.title).toBe('No-download listing')
      const renewed = await renewClip(b2, clip.id, 2)
      expect(renewed.title).toBe('No-download listing')
      expect(downloads.filter((u) => u.includes(`/${clip.id}/`))).toEqual([])
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('lists, renews and deletes clips', async () => {
    const list = await listClips(b2)
    expect(list.map((c) => c.id)).toEqual(expect.arrayContaining([small.id, big.id]))

    const renewed = await renewClip(b2, small.id, 7)
    expect(new Date(renewed.expiresAt).getTime()).toBeGreaterThan(new Date(small.expiresAt).getTime())
    expect(renewed.pageUrl).not.toBe(small.pageUrl)
    expect((await fetch(renewed.pageUrl)).status).toBe(200)

    await deleteClip(b2, small.id)
    await deleteClip(b2, big.id)
    uploaded.length = 0
    const after = await listClips(b2)
    expect(after.map((c) => c.id)).not.toContain(small.id)
    expect(after.map((c) => c.id)).not.toContain(big.id)
  })
})
