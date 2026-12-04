// Saved connections: the YouTube account (refresh token) and Discord webhooks.
// Secrets are encrypted with Windows' safeStorage and stored in %APPDATA%\clipnship\connections.json.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { app, safeStorage, shell } from 'electron'
import type { DiscordChannel, YouTubeChannel, YouTubeStatus } from '@shared/types'
import { refreshTokens, revokeToken, signIn, type OAuthClient } from './youtube/oauth'
import { getMyChannel, type TokenProvider } from './youtube/upload'
import { webhookInfo } from './discord/webhook'

interface Stored {
  google: { clientId: string; clientSecretEnc: string | null }
  youtube: { refreshTokenEnc: string; channel: YouTubeChannel | null } | null
  discord: { id: string; label: string; urlEnc: string }[]
}

const file = () => join(app.getPath('userData'), 'connections.json')
const EMPTY: Stored = { google: { clientId: '', clientSecretEnc: null }, youtube: null, discord: [] }

function load(): Stored {
  if (!existsSync(file())) return structuredClone(EMPTY)
  try {
    return { ...structuredClone(EMPTY), ...JSON.parse(readFileSync(file(), 'utf8')) }
  } catch {
    return structuredClone(EMPTY)
  }
}
const save = (s: Stored) => writeFileSync(file(), JSON.stringify(s, null, 2), 'utf8')

function encrypt(v: string): string {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is unavailable, so this can’t be stored safely.')
  return safeStorage.encryptString(v).toString('base64')
}
const decrypt = (v: string) => safeStorage.decryptString(Buffer.from(v, 'base64'))

// ---------- Google client ----------

const BUILT_IN: OAuthClient | null =
  import.meta.env.MAIN_VITE_YT_CLIENT_ID && import.meta.env.MAIN_VITE_YT_CLIENT_SECRET
    ? { clientId: import.meta.env.MAIN_VITE_YT_CLIENT_ID, clientSecret: import.meta.env.MAIN_VITE_YT_CLIENT_SECRET }
    : null

/** The client entered in settings wins over the built-in one. */
function client(s = load()): OAuthClient | null {
  if (s.google.clientId && s.google.clientSecretEnc) return { clientId: s.google.clientId, clientSecret: decrypt(s.google.clientSecretEnc) }
  return BUILT_IN
}

export function youtubeStatus(): YouTubeStatus {
  const s = load()
  const own = !!(s.google.clientId && s.google.clientSecretEnc)
  return {
    hasClient: own || !!BUILT_IN,
    clientBuiltIn: !own && !!BUILT_IN,
    clientId: s.google.clientId,
    connected: !!s.youtube,
    channel: s.youtube?.channel ?? null
  }
}

export function setGoogleClient(clientId: string, clientSecret: string): YouTubeStatus {
  const id = clientId.trim()
  const secret = clientSecret.trim()
  if (id && !/\.apps\.googleusercontent\.com$/.test(id)) throw new Error('That doesn’t look like a Google OAuth client ID (it ends in .apps.googleusercontent.com).')
  const s = load()
  const changed = id !== s.google.clientId
  s.google = id && secret ? { clientId: id, clientSecretEnc: encrypt(secret) } : { clientId: '', clientSecretEnc: null }
  // a token from another client won't refresh with this one
  if (changed) s.youtube = null
  save(s)
  cached = null
  return youtubeStatus()
}

// ---------- YouTube account ----------

let cached: { token: string; expiresAt: number } | null = null
let signInCtrl: AbortController | null = null

export const getAccessToken: TokenProvider = async (force = false) => {
  if (!force && cached && cached.expiresAt - Date.now() > 60_000) return cached.token
  const s = load()
  const c = client(s)
  if (!s.youtube || !c) throw new Error('Connect YouTube first.')
  try {
    const t = await refreshTokens(c, decrypt(s.youtube.refreshTokenEnc))
    cached = { token: t.accessToken, expiresAt: t.expiresAt }
    return t.accessToken
  } catch (e) {
    if (/revoked or expired/.test((e as Error).message)) {
      const s2 = load()
      s2.youtube = null
      save(s2)
    }
    throw e
  }
}

export async function connectYouTube(): Promise<YouTubeStatus> {
  const c = client()
  if (!c) throw new Error('Add your Google OAuth client in Settings first.')
  signInCtrl?.abort()
  signInCtrl = new AbortController()
  const t = await signIn(c, (url) => shell.openExternal(url), { signal: signInCtrl.signal })
  if (!t.refreshToken) throw new Error('Google didn’t grant offline access. Try connecting again.')
  cached = { token: t.accessToken, expiresAt: t.expiresAt }
  const s = load()
  s.youtube = { refreshTokenEnc: encrypt(t.refreshToken), channel: null }
  save(s)
  try {
    s.youtube.channel = await getMyChannel(getAccessToken)
    save(s)
  } catch {
    /* the account works; the channel name is just for display */
  }
  return youtubeStatus()
}

export function cancelConnect(): void {
  signInCtrl?.abort()
}

export async function disconnectYouTube(): Promise<YouTubeStatus> {
  const s = load()
  if (s.youtube) await revokeToken(decrypt(s.youtube.refreshTokenEnc))
  s.youtube = null
  save(s)
  cached = null
  return youtubeStatus()
}

// ---------- Discord ----------

export function discordChannels(): DiscordChannel[] {
  return load().discord.map(({ id, label }) => ({ id, label }))
}

export async function addDiscordChannel(url: string, label: string): Promise<DiscordChannel[]> {
  const info = await webhookInfo(url) // validates the link and that the webhook exists
  const s = load()
  s.discord.push({ id: randomUUID(), label: label.trim() || info.name, urlEnc: encrypt(url.trim()) })
  save(s)
  return discordChannels()
}

export function removeDiscordChannel(id: string): DiscordChannel[] {
  const s = load()
  s.discord = s.discord.filter((d) => d.id !== id)
  save(s)
  return discordChannels()
}

export function discordUrl(id: string): string {
  const d = load().discord.find((x) => x.id === id)
  if (!d) throw new Error('That Discord channel was removed.')
  return decrypt(d.urlEnc)
}
