// IPC for shipping: connect YouTube, manage Discord webhooks, upload (export first when needed).
import { mkdirSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import type { ExportSettings, Project, UploadRequest, UploadResult } from '@shared/types'
import { CancelledError } from './ffmpeg/runner'
import { runExport } from './export/exporter'
import { uploadVideo } from './youtube/upload'
import { postToWebhook } from './discord/webhook'
import {
  addDiscordChannel,
  cancelConnect,
  connectYouTube,
  disconnectYouTube,
  discordChannels,
  discordUrl,
  getAccessToken,
  removeDiscordChannel,
  setGoogleClient,
  youtubeStatus
} from './connections'

const jobs = new Map<string, AbortController>()

/** YouTube re-encodes everything, so give it the best we have: lossless copy when the edit allows, else max quality. */
function uploadExportSettings(outputPath: string): ExportSettings {
  return {
    outputPath,
    mode: 'auto',
    resolution: 'source',
    fps: 'source',
    preset: 'max',
    videoCodec: 'auto',
    encoder: 'cpu',
    crf: 16,
    speedPreset: 'slow',
    container: 'mp4',
    audioCodec: 'aac',
    audioBitrate: 320,
    keep10bit: true
  }
}

const cleanName = (s: string) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'clip'

export function registerShipIpc(): void {
  ipcMain.handle('yt:status', () => youtubeStatus())
  ipcMain.handle('yt:setClient', (_e, clientId: string, clientSecret: string) => setGoogleClient(clientId, clientSecret))
  ipcMain.handle('yt:connect', () => connectYouTube())
  ipcMain.handle('yt:cancelConnect', () => cancelConnect())
  ipcMain.handle('yt:disconnect', () => disconnectYouTube())

  ipcMain.handle('discord:list', () => discordChannels())
  ipcMain.handle('discord:add', (_e, url: string, label: string) => addDiscordChannel(url, label))
  ipcMain.handle('discord:remove', (_e, id: string) => removeDiscordChannel(id))
  ipcMain.handle('discord:post', (_e, id: string, content: string) => postToWebhook(discordUrl(id), content))

  ipcMain.handle('dialog:pickVideo', async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, {
      title: 'Upload a video to YouTube',
      properties: ['openFile'],
      filters: [{ name: 'Videos', extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm'] }]
    })
    return r.canceled ? null : r.filePaths[0]
  })

  /** Export the timeline (or take a finished file), upload it, then post the link to Discord. */
  ipcMain.handle('upload:start', async (e, jobId: string, source: { project: Project } | { filePath: string }, req: UploadRequest): Promise<UploadResult> => {
    const ctrl = new AbortController()
    jobs.set(jobId, ctrl)
    const send = (stage: string, percent: number) => e.sender.send('upload:progress', { jobId, stage, percent })
    const tmpDir = join(app.getPath('temp'), 'clipnship', `upload-${Date.now()}`)
    try {
      await getAccessToken() // fail fast if the account is gone, before a long export
      let path: string
      let from = 0
      if ('project' in source) {
        mkdirSync(tmpDir, { recursive: true })
        path = join(tmpDir, `${cleanName(req.title)}.mp4`)
        send('export', 0)
        await runExport(source.project, uploadExportSettings(path), { tempDir: tmpDir, signal: ctrl.signal, onProgress: (_s, f) => send('export', f * 40) })
        from = 40
      } else path = source.filePath
      send('upload', from)
      const video = await uploadVideo(
        path,
        { title: req.title || basename(path).replace(/\.[^.]+$/, ''), description: req.description, privacy: req.privacy, categoryId: req.categoryId },
        getAccessToken,
        { signal: ctrl.signal, onProgress: (f) => send('upload', from + f * (100 - from)) }
      )
      const discord: { channelId: string; error?: string }[] = []
      if (req.discordChannelIds.length) send('discord', 100)
      for (const id of req.discordChannelIds) {
        try {
          await postToWebhook(discordUrl(id), [req.discordMessage.trim(), video.url].filter(Boolean).join('\n'))
          discord.push({ channelId: id })
        } catch (err) {
          discord.push({ channelId: id, error: (err as Error).message })
        }
      }
      return { ok: true, video, discord }
    } catch (err) {
      if (err instanceof CancelledError || ctrl.signal.aborted) return { ok: false, cancelled: true, error: 'Cancelled' }
      return { ok: false, cancelled: false, error: (err as Error).message }
    } finally {
      jobs.delete(jobId)
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
  ipcMain.handle('upload:cancel', (_e, jobId: string) => jobs.get(jobId)?.abort())

  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(text))
  ipcMain.handle('shell:openUrl', (_e, url: string) => {
    if (/^https:\/\//.test(url)) return shell.openExternal(url)
  })
}
