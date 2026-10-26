// Backblaze settings, stored in the user's app data folder. The application key is encrypted
// with Windows DPAPI (Electron safeStorage) and never sent to the renderer.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import type { CloudSettings } from '@shared/types'
import { B2Client } from './cloud/b2'

interface Stored {
  keyId: string
  appKeyEnc: string | null // base64 of safeStorage-encrypted key
  bucketName: string | null
  defaultExpiryDays: number
}

const file = () => join(app.getPath('userData'), 'cloud.json')
let client: { c: B2Client; keyId: string; bucket: string | null } | null = null

function load(): Stored {
  const empty: Stored = { keyId: '', appKeyEnc: null, bucketName: null, defaultExpiryDays: 7 }
  if (existsSync(file())) {
    try {
      return { ...empty, ...JSON.parse(readFileSync(file(), 'utf8')) }
    } catch {
      return empty
    }
  }
  // Dev convenience: pick up credentials from the git-ignored .env.local.
  const envFile = join(app.getAppPath(), '.env.local')
  if (!app.isPackaged && existsSync(envFile)) {
    const env = Object.fromEntries(readFileSync(envFile, 'utf8').trim().split(/\r?\n/).map((l) => l.split(/=(.*)/s).slice(0, 2)))
    if (env.B2_KEY_ID && env.B2_APP_KEY) return { ...empty, keyId: env.B2_KEY_ID, appKeyEnc: encrypt(env.B2_APP_KEY) }
  }
  return empty
}

function save(s: Stored) {
  writeFileSync(file(), JSON.stringify(s, null, 2), 'utf8')
}

function encrypt(key: string): string {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is unavailable, so the key can’t be stored safely.')
  return safeStorage.encryptString(key).toString('base64')
}

export function getCloudSettings(): CloudSettings {
  const s = load()
  return { keyId: s.keyId, hasKey: !!s.appKeyEnc, bucketName: s.bucketName, defaultExpiryDays: s.defaultExpiryDays }
}

/** Check the credentials (sign in + find/create the bucket), then save them. */
export async function saveCloudSettings(patch: { keyId?: string; appKey?: string; defaultExpiryDays?: number }): Promise<CloudSettings> {
  const s = load()
  const keyId = (patch.keyId ?? s.keyId).trim()
  const appKey = patch.appKey?.trim() || (s.appKeyEnc ? safeStorage.decryptString(Buffer.from(s.appKeyEnc, 'base64')) : '')
  if (!keyId || !appKey) throw new Error('Enter both the keyID and the application key.')
  const credsChanged = keyId !== s.keyId || !!patch.appKey
  const c = new B2Client(keyId, appKey)
  const bucketName = await c.ensureBucket(credsChanged ? null : s.bucketName)
  const next: Stored = {
    keyId,
    appKeyEnc: encrypt(appKey),
    bucketName,
    defaultExpiryDays: Math.max(1, Math.min(7, patch.defaultExpiryDays ?? s.defaultExpiryDays))
  }
  save(next)
  client = { c, keyId, bucket: bucketName }
  return getCloudSettings()
}

/** Signed-in client for the configured bucket. */
export async function getB2(): Promise<B2Client> {
  const s = load()
  if (!s.keyId || !s.appKeyEnc) throw new Error('Set up Backblaze in Cloud settings first.')
  if (client && client.keyId === s.keyId && client.bucket === s.bucketName && client.c.bucketId) return client.c
  const c = new B2Client(s.keyId, safeStorage.decryptString(Buffer.from(s.appKeyEnc, 'base64')))
  const bucket = await c.ensureBucket(s.bucketName)
  if (bucket !== s.bucketName) save({ ...s, bucketName: bucket })
  client = { c, keyId: s.keyId, bucket }
  return c
}
