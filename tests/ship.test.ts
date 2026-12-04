import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, createHash } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { buildAuthUrl, pkcePair, signIn } from '../src/main/youtube/oauth'
import { cleanMeta, uploadVideo } from '../src/main/youtube/upload'
import { isWebhookUrl, postToWebhook } from '../src/main/discord/webhook'

const dir = mkdtempSync(join(tmpdir(), 'clipnship-ship-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

describe('YouTube OAuth', () => {
  it('builds a PKCE consent URL asking for offline upload access', () => {
    const { verifier, challenge } = pkcePair()
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'))
    const u = new URL(buildAuthUrl({ clientId: 'id.apps.googleusercontent.com', clientSecret: 's' }, 'http://127.0.0.1:5000', challenge, 'st'))
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('access_type')).toBe('offline')
    expect(u.searchParams.get('scope')).toContain('youtube.upload')
    expect(u.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:5000')
  })

  it('signs in through the loopback redirect and exchanges the code', async () => {
    let tokenBody = ''
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      tokenBody = String(init.body)
      return json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 })
    }) as typeof fetch
    // the "browser": follow Google's redirect back to the loopback server
    const openUrl = async (url: string) => {
      const u = new URL(url)
      await fetch(`${u.searchParams.get('redirect_uri')}/?code=abc&state=${u.searchParams.get('state')}`)
    }
    const t = await signIn({ clientId: 'id', clientSecret: 'sec' }, openUrl, { fetchImpl: fakeFetch })
    expect(t).toMatchObject({ accessToken: 'at', refreshToken: 'rt' })
    const body = new URLSearchParams(tokenBody)
    expect(body.get('code')).toBe('abc')
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code_verifier')?.length).toBeGreaterThan(40)
  })

  it('rejects a redirect with the wrong state', async () => {
    const openUrl = async (url: string) => {
      const u = new URL(url)
      await fetch(`${u.searchParams.get('redirect_uri')}/?code=abc&state=forged`)
    }
    await expect(signIn({ clientId: 'id', clientSecret: 'sec' }, openUrl, { fetchImpl: fetch })).rejects.toThrow(/sign-in failed/)
  })
})

describe('YouTube upload', () => {
  it('cleans titles and descriptions YouTube would refuse', () => {
    const m = cleanMeta({ title: '<b>' + 'x'.repeat(150), description: 'a<b>c', privacy: 'unlisted' })
    expect(m.title).toHaveLength(100)
    expect(m.title).not.toMatch(/[<>]/)
    expect(m.description).toBe('abc')
    expect(cleanMeta({ title: '  ', privacy: 'public' }).title).toBe('Untitled clip')
  })

  /** A fake resumable-upload server that drops a connection, returns a 503 and expires a token along the way. */
  function fakeYouTube(opts: { lockPrivate?: boolean } = {}) {
    const received: Buffer[] = []
    let got = 0
    let total = 0
    let puts = 0
    let meta: { snippet: { title: string }; status: { privacyStatus: string } } | null = null
    const tokensSeen: string[] = []
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      const h = init.headers as Record<string, string>
      tokensSeen.push(h.Authorization)
      if (h.Authorization === 'Bearer expired') return new Response(null, { status: 401 })
      if (init.method === 'POST') {
        total = Number(h['X-Upload-Content-Length'])
        meta = JSON.parse(String(init.body))
        return new Response(null, { status: 200, headers: { Location: 'https://upload.example/session1' } })
      }
      expect(url).toBe('https://upload.example/session1')
      const range = h['Content-Range']
      const done = () =>
        got >= total
          ? json({ id: 'vid123', status: { privacyStatus: opts.lockPrivate ? 'private' : meta!.status.privacyStatus } }, 201)
          : new Response(null, { status: 308, headers: got ? { Range: `bytes=0-${got - 1}` } : {} })
      if (range.startsWith('bytes */')) return done()
      puts++
      if (puts === 2) throw new TypeError('fetch failed') // connection drop, nothing stored
      if (puts === 4) return new Response(null, { status: 503 })
      const [, start] = /bytes (\d+)-(\d+)\//.exec(range)!.map(Number)
      expect(start).toBe(got) // client resumes exactly where the server is
      const body = Buffer.from(init.body as Uint8Array)
      received.push(body)
      got += body.length
      return done()
    }) as typeof fetch
    return { fetchImpl, received: () => Buffer.concat(received), meta: () => meta, tokensSeen }
  }

  it('uploads in chunks, resumes after a dropped connection and a 503, and refreshes an expired token', async () => {
    const data = randomBytes(256 * 1024 * 3 + 1234)
    const path = join(dir, 'clip.mp4')
    writeFileSync(path, data)
    const yt = fakeYouTube()
    let calls = 0
    const token = async (force?: boolean) => (force ? 'fresh' : calls++ === 0 ? 'expired' : 'fresh')
    const progress: number[] = []
    const v = await uploadVideo(path, { title: 'My clip', privacy: 'unlisted' }, token, {
      fetchImpl: yt.fetchImpl,
      chunkSize: 256 * 1024,
      onProgress: (f) => progress.push(f)
    })
    expect(v).toEqual({ id: 'vid123', url: 'https://youtu.be/vid123', privacy: 'unlisted', requestedPrivacy: 'unlisted' })
    expect(yt.received().equals(data)).toBe(true)
    expect(yt.meta()).toMatchObject({ snippet: { title: 'My clip' }, status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false } })
    expect(yt.tokensSeen).toContain('Bearer expired')
    expect(progress.at(-1)).toBe(1)
  }, 20_000)

  it('reports when YouTube locks the upload to private', async () => {
    const path = join(dir, 'small.mp4')
    writeFileSync(path, randomBytes(1000))
    const v = await uploadVideo(path, { title: 't', privacy: 'unlisted' }, async () => 'tok', { fetchImpl: fakeYouTube({ lockPrivate: true }).fetchImpl })
    expect(v.privacy).toBe('private')
    expect(v.requestedPrivacy).toBe('unlisted')
  })

  it('explains quota errors', async () => {
    const path = join(dir, 'q.mp4')
    writeFileSync(path, randomBytes(10))
    const fetchImpl = (async () => json({ error: { message: 'quota', errors: [{ reason: 'quotaExceeded' }] } }, 403)) as unknown as typeof fetch
    await expect(uploadVideo(path, { title: 't', privacy: 'unlisted' }, async () => 'tok', { fetchImpl })).rejects.toThrow(/daily quota/)
  })
})

describe('Discord webhooks', () => {
  const url = 'https://discord.com/api/webhooks/123456789/abcDEF-_ghi'
  it('recognises webhook links', () => {
    expect(isWebhookUrl(url)).toBe(true)
    expect(isWebhookUrl('https://canary.discord.com/api/v10/webhooks/1/x')).toBe(true)
    expect(isWebhookUrl('https://discord.com.evil.io/api/webhooks/1/x')).toBe(false)
    expect(isWebhookUrl('http://discord.com/api/webhooks/1/x')).toBe(false)
  })

  it('posts the link without pinging anyone', async () => {
    let sent: { url: string; body: { content: string; allowed_mentions: unknown } } | null = null
    const fetchImpl = (async (u: string, init: RequestInit) => {
      sent = { url: u, body: JSON.parse(String(init.body)) }
      return json({ id: '1' })
    }) as typeof fetch
    await postToWebhook(url, 'gg @everyone\nhttps://youtu.be/vid123', fetchImpl)
    expect(sent!.url).toBe(`${url}?wait=true`)
    expect(sent!.body.allowed_mentions).toEqual({ parse: [] })
    expect(sent!.body.content).toContain('https://youtu.be/vid123')
  })

  it('explains a deleted webhook', async () => {
    const fetchImpl = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch
    await expect(postToWebhook(url, 'x', fetchImpl)).rejects.toThrow(/doesn’t exist/)
  })
})
