// Google OAuth for an installed (desktop) app: system browser + loopback redirect + PKCE.
// Electron-free so it can be tested under Vitest; the caller passes in how to open a URL.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const YT_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  // channels.list?mine=true, to show which channel is connected
  'https://www.googleapis.com/auth/youtube.readonly'
]

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'

export interface OAuthClient {
  clientId: string
  clientSecret: string
}

export interface Tokens {
  accessToken: string
  /** Epoch ms when the access token stops working. */
  expiresAt: number
  refreshToken?: string
}

type Fetch = typeof fetch

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(48))
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) }
}

export function buildAuthUrl(client: OAuthClient, redirectUri: string, challenge: string, state: string): string {
  const q = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: YT_SCOPES.join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    access_type: 'offline', // we want a refresh token
    prompt: 'consent' // and Google only sends one on a fresh consent
  })
  return `${AUTH_URL}?${q}`
}

async function tokenRequest(body: Record<string, string>, fetchImpl: Fetch): Promise<Tokens> {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString()
  })
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string; error_description?: string }
  if (!res.ok || !j.access_token) {
    if (j.error === 'invalid_grant') throw new Error('YouTube access was revoked or expired. Connect YouTube again.')
    throw new Error(`Google sign-in failed: ${j.error_description ?? j.error ?? res.status}`)
  }
  return { accessToken: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000, refreshToken: j.refresh_token }
}

export function refreshTokens(client: OAuthClient, refreshToken: string, fetchImpl: Fetch = fetch): Promise<Tokens> {
  return tokenRequest({ client_id: client.clientId, client_secret: client.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }, fetchImpl)
}

export async function revokeToken(token: string, fetchImpl: Fetch = fetch): Promise<void> {
  await fetchImpl(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => {})
}

const DONE_PAGE = (ok: boolean, msg: string) => `<!doctype html><meta charset="utf-8"><title>ClipNShip</title>
<body style="font:15px system-ui;background:#0b0b0a;color:#e8e8e2;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><div style="font-size:20px;font-weight:600;color:${ok ? '#d4ff3a' : '#ff6b5a'}">${ok ? 'YouTube connected' : 'Couldn’t connect'}</div>
<p style="color:#8a8a82">${msg}</p></div>`

/**
 * Full sign-in: start a loopback server, open Google's consent page, wait for the redirect,
 * exchange the code. Resolves with tokens (including a refresh token).
 */
export async function signIn(
  client: OAuthClient,
  openUrl: (url: string) => void | Promise<void>,
  opts: { signal?: AbortSignal; timeoutMs?: number; fetchImpl?: Fetch } = {}
): Promise<Tokens> {
  const { verifier, challenge } = pkcePair()
  const state = b64url(randomBytes(16))
  let server: Server | undefined
  try {
    const code = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
      let redirectUri = ''
      server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (url.pathname !== '/') return void res.writeHead(404).end()
        const err = url.searchParams.get('error')
        const got = url.searchParams.get('code')
        const okState = url.searchParams.get('state') === state
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        if (got && okState) {
          res.end(DONE_PAGE(true, 'You can close this tab and go back to ClipNShip.'))
          resolve({ code: got, redirectUri })
        } else {
          res.end(DONE_PAGE(false, err === 'access_denied' ? 'Access was denied.' : 'Something went wrong. Try again from ClipNShip.'))
          reject(new Error(err === 'access_denied' ? 'YouTube access was denied.' : `Google sign-in failed: ${err ?? 'bad response'}`))
        }
      })
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        redirectUri = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`
        Promise.resolve(openUrl(buildAuthUrl(client, redirectUri, challenge, state))).catch(reject)
      })
      const t = setTimeout(() => reject(new Error('Timed out waiting for Google sign-in.')), opts.timeoutMs ?? 5 * 60_000)
      opts.signal?.addEventListener('abort', () => reject(new Error('Cancelled')))
      server.on('close', () => clearTimeout(t))
    })
    return await tokenRequest(
      {
        code: code.code,
        client_id: client.clientId,
        client_secret: client.clientSecret,
        redirect_uri: code.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier
      },
      opts.fetchImpl ?? fetch
    )
  } finally {
    server?.close()
  }
}
