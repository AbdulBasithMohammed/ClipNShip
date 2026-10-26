// Minimal Backblaze B2 native API client (v3). No Electron imports, so it can be tested directly.
import { createHash, randomBytes } from 'node:crypto'
import { open, stat } from 'node:fs/promises'

const API = 'https://api.backblazeb2.com/b2api/v3'
const SINGLE_UPLOAD_MAX = 25 * 1024 * 1024
const PART_SIZE = 16 * 1024 * 1024
const PART_WORKERS = 4
const RETRIES = 5

export class B2Error extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message)
  }
}

interface Auth {
  accountId: string
  apiUrl: string
  downloadUrl: string
  token: string
}

export interface B2File {
  fileName: string
  fileId: string
  contentLength: number
  uploadTimestamp: number
  /** Custom metadata stored with the file (returned by listings, so no download is needed). */
  fileInfo: Record<string, string>
}

/** Friendly text for B2's daily free download limit. */
export const DOWNLOAD_CAP_MESSAGE =
  "Backblaze's free daily download limit is used up, so clips can't be viewed or listed until it resets (00:00 UTC). Your clips are safe. To raise the limit, add a payment method in Backblaze under Caps & Alerts."

export const isDownloadCap = (e: unknown): boolean => e instanceof B2Error && e.code === 'download_cap_exceeded'

export interface UploadOptions {
  contentType: string
  /** Extra B2 file info, e.g. { 'b2-cache-control': 'no-cache' }. */
  info?: Record<string, string>
  onProgress?: (sentBytes: number, totalBytes: number) => void
  signal?: AbortSignal
}

/** Percent-encode a B2 file name (UTF-8), keeping slashes. */
export const encodeName = (name: string): string => encodeURIComponent(name).replace(/%2F/g, '/')
const sha1 = (b: Buffer) => createHash('sha1').update(b).digest('hex')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const retryable = (e: unknown) =>
  e instanceof B2Error ? e.status >= 500 || e.status === 408 || e.status === 429 || e.code === 'expired_auth_token' : !(e as Error)?.name?.includes('Abort')

export class B2Client {
  private auth: Auth | null = null
  bucketId: string | null = null
  bucketName: string | null = null

  constructor(
    private keyId: string,
    private appKey: string
  ) {}

  async authorize(): Promise<Auth> {
    const res = await fetch(`${API}/b2_authorize_account`, {
      headers: { Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.appKey}`).toString('base64')}` }
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) throw new B2Error(res.status, j.code ?? 'unauthorized', j.message ?? `B2 sign-in failed (HTTP ${res.status})`)
    const s = j.apiInfo.storageApi
    this.auth = { accountId: j.accountId, apiUrl: s.apiUrl, downloadUrl: s.downloadUrl, token: j.authorizationToken }
    return this.auth
  }

  get downloadUrl(): string {
    if (!this.auth) throw new Error('Not signed in to B2')
    return this.auth.downloadUrl
  }

  /** POST to a B2 API call, signing in (again) when needed. */
  private async call<T>(name: string, body: unknown, signal?: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const auth = this.auth ?? (await this.authorize())
      const res = await fetch(`${auth.apiUrl}/b2api/v3/${name}`, {
        method: 'POST',
        headers: { Authorization: auth.token },
        body: JSON.stringify(body),
        signal
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) return j as T
      const err = new B2Error(res.status, j.code ?? 'error', j.message ?? `${name} failed (HTTP ${res.status})`)
      if (res.status === 401 && (j.code === 'expired_auth_token' || j.code === 'bad_auth_token') && attempt === 0) {
        this.auth = null
        continue
      }
      if (attempt < 2 && (res.status >= 500 || res.status === 429)) {
        await sleep(1000 * (attempt + 1))
        continue
      }
      throw err
    }
  }

  /**
   * Use the named bucket, or the first "clipnship-…" bucket, or create a private one.
   * Returns the bucket name.
   */
  async ensureBucket(preferred?: string | null): Promise<string> {
    const auth = this.auth ?? (await this.authorize())
    const { buckets } = await this.call<{ buckets: { bucketId: string; bucketName: string }[] }>('b2_list_buckets', {
      accountId: auth.accountId
    })
    let b = preferred ? buckets.find((x) => x.bucketName === preferred) : buckets.find((x) => x.bucketName.startsWith('clipnship-'))
    if (!b && preferred) throw new Error(`Bucket "${preferred}" wasn't found in this B2 account.`)
    if (!b) {
      b = await this.call<{ bucketId: string; bucketName: string }>('b2_create_bucket', {
        accountId: auth.accountId,
        bucketName: `clipnship-${randomBytes(4).toString('hex')}`,
        bucketType: 'allPrivate'
      })
    }
    this.bucketId = b.bucketId
    this.bucketName = b.bucketName
    return b.bucketName
  }

  private requireBucket(): string {
    if (!this.bucketId) throw new Error('No B2 bucket selected')
    return this.bucketId
  }

  /** Upload a file from disk or memory. Large files are sent in parallel parts. */
  async upload(fileName: string, source: string | Buffer, o: UploadOptions): Promise<void> {
    const total = typeof source === 'string' ? (await stat(source)).size : source.length
    if (total <= SINGLE_UPLOAD_MAX) {
      const data = typeof source === 'string' ? await readRange(source, 0, total) : source
      await this.withRetry(async () => {
        const up = await this.call<{ uploadUrl: string; authorizationToken: string }>('b2_get_upload_url', { bucketId: this.requireBucket() }, o.signal)
        await this.post(up.uploadUrl, up.authorizationToken, data, {
          'X-Bz-File-Name': encodeName(fileName),
          'Content-Type': o.contentType,
          ...infoHeaders(o.info)
        }, o.signal)
      }, o.signal)
      o.onProgress?.(total, total)
      return
    }
    if (typeof source !== 'string') throw new Error('Large uploads must come from a file')
    await this.uploadLarge(fileName, source, total, o)
  }

  private async uploadLarge(fileName: string, path: string, total: number, o: UploadOptions): Promise<void> {
    const { fileId } = await this.call<{ fileId: string }>('b2_start_large_file', {
      bucketId: this.requireBucket(),
      fileName,
      contentType: o.contentType,
      fileInfo: o.info ?? {}
    }, o.signal)
    const parts = Math.ceil(total / PART_SIZE)
    const shas: string[] = new Array(parts)
    let next = 0
    let sent = 0
    const worker = async () => {
      let up: { uploadUrl: string; authorizationToken: string } | null = null
      while (next < parts) {
        const i = next++
        const start = i * PART_SIZE
        const data = await readRange(path, start, Math.min(PART_SIZE, total - start))
        shas[i] = sha1(data)
        await this.withRetry(async (attempt) => {
          if (!up || attempt > 0) up = await this.call('b2_get_upload_part_url', { fileId }, o.signal)
          await this.post(up!.uploadUrl, up!.authorizationToken, data, { 'X-Bz-Part-Number': String(i + 1) }, o.signal, shas[i])
        }, o.signal)
        sent += data.length
        o.onProgress?.(sent, total)
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(PART_WORKERS, parts) }, worker))
      await this.call('b2_finish_large_file', { fileId, partSha1Array: shas }, o.signal)
    } catch (e) {
      await this.call('b2_cancel_large_file', { fileId }).catch(() => {})
      throw e
    }
  }

  private async post(url: string, token: string, data: Buffer, headers: Record<string, string>, signal?: AbortSignal, hash?: string) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: token, 'Content-Length': String(data.length), 'X-Bz-Content-Sha1': hash ?? sha1(data), ...headers },
      body: new Uint8Array(data), // copy into a plain ArrayBuffer for fetch's types
      signal
    })
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      throw new B2Error(res.status, j.code ?? 'error', j.message ?? `Upload failed (HTTP ${res.status})`)
    }
  }

  private async withRetry(fn: (attempt: number) => Promise<void>, signal?: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(attempt)
      } catch (e) {
        if (signal?.aborted || attempt >= RETRIES || !retryable(e)) throw e
        await sleep(Math.min(8000, 500 * 2 ** attempt))
      }
    }
  }

  /** Token that lets anyone download files starting with `prefix` for `seconds` (max 7 days). */
  async downloadAuthorization(prefix: string, seconds: number): Promise<string> {
    const r = await this.call<{ authorizationToken: string }>('b2_get_download_authorization', {
      bucketId: this.requireBucket(),
      fileNamePrefix: prefix,
      validDurationInSeconds: Math.max(1, Math.min(604800, Math.round(seconds)))
    })
    return r.authorizationToken
  }

  /** Public-style URL for a file, signed with a download authorization token. */
  fileUrl(fileName: string, token: string): string {
    return `${this.downloadUrl}/file/${this.bucketName}/${encodeName(fileName)}?Authorization=${encodeURIComponent(token)}`
  }

  async listFiles(prefix = ''): Promise<B2File[]> {
    const out: B2File[] = []
    let startFileName: string | null = null
    do {
      const r: { files: B2File[]; nextFileName: string | null } = await this.call('b2_list_file_names', {
        bucketId: this.requireBucket(),
        prefix,
        maxFileCount: 1000,
        ...(startFileName ? { startFileName } : {})
      })
      out.push(...r.files)
      startFileName = r.nextFileName
    } while (startFileName)
    return out
  }

  async downloadText(fileName: string): Promise<string> {
    const auth = this.auth ?? (await this.authorize())
    const res = await fetch(`${auth.downloadUrl}/file/${this.bucketName}/${encodeName(fileName)}`, {
      headers: { Authorization: auth.token }
    })
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      const code = j.code ?? 'download_failed'
      throw new B2Error(res.status, code, code === 'download_cap_exceeded' ? DOWNLOAD_CAP_MESSAGE : `Couldn't download ${fileName} (HTTP ${res.status})`)
    }
    return res.text()
  }

  /** Delete every version of every file under a prefix. */
  async deletePrefix(prefix: string): Promise<number> {
    const r = await this.call<{ files: { fileName: string; fileId: string }[] }>('b2_list_file_versions', {
      bucketId: this.requireBucket(),
      prefix,
      maxFileCount: 1000
    })
    await Promise.all(r.files.map((f) => this.call('b2_delete_file_version', { fileName: f.fileName, fileId: f.fileId })))
    return r.files.length
  }
}

function infoHeaders(info?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = {}
  for (const [k, v] of Object.entries(info ?? {})) h[`X-Bz-Info-${k}`] = encodeURIComponent(v)
  return h
}

async function readRange(path: string, start: number, length: number): Promise<Buffer> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(length)
    let off = 0
    while (off < length) {
      const { bytesRead } = await fh.read(buf, off, length - off, start + off)
      if (!bytesRead) break
      off += bytesRead
    }
    return buf.subarray(0, off)
  } finally {
    await fh.close()
  }
}
