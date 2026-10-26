import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import type { ExportSettings, Project, SharedClip, ShareOptions } from '@shared/types'
import { CancelledError } from './ffmpeg/runner'
import { runExport } from './export/exporter'
import { deleteClip, listClips, renewClip, uploadClip } from './cloud/share'
import { getB2, getCloudSettings, saveCloudSettings } from './cloudSettings'

const jobs = new Map<string, AbortController>()

/** Export settings used when sharing straight from the timeline. */
function shareExportSettings(outputPath: string, quality: ShareOptions['quality']): ExportSettings {
  return {
    outputPath,
    mode: 'auto', // lossless copy when the edit allows it
    resolution: 'source',
    fps: 'source',
    preset: quality === 'original' ? 'max' : 'custom',
    videoCodec: 'h264', // plays in every browser and in Discord
    encoder: 'cpu',
    crf: 21,
    speedPreset: 'medium',
    container: 'mp4',
    audioCodec: 'aac',
    audioBitrate: quality === 'original' ? 320 : 192,
    keep10bit: false
  }
}

type ShareResult = { ok: true; clip: SharedClip } | { ok: false; cancelled: boolean; error: string }

export function registerShareIpc(): void {
  ipcMain.handle('cloud:getSettings', () => getCloudSettings())
  ipcMain.handle('cloud:saveSettings', (_e, patch: { keyId?: string; appKey?: string; defaultExpiryDays?: number }) =>
    saveCloudSettings(patch)
  )
  ipcMain.handle('cloud:list', async () => listClips(await getB2()))
  ipcMain.handle('cloud:renew', async (_e, id: string, days: number) => renewClip(await getB2(), id, days))
  ipcMain.handle('cloud:delete', async (_e, id: string) => deleteClip(await getB2(), id))

  ipcMain.handle('dialog:pickShareFile', async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, {
      title: 'Upload a video',
      properties: ['openFile'],
      filters: [{ name: 'Videos', extensions: ['mp4', 'm4v', 'mov', 'webm'] }]
    })
    return r.canceled ? null : r.filePaths[0]
  })

  /** Export the timeline (or take a file) and upload it. Progress: export 0-60%, upload 60-100%. */
  ipcMain.handle(
    'share:start',
    async (e, jobId: string, source: { project: Project } | { filePath: string }, o: ShareOptions): Promise<ShareResult> => {
      const ctrl = new AbortController()
      jobs.set(jobId, ctrl)
      const send = (stage: string, percent: number) => e.sender.send('share:progress', { jobId, stage, percent })
      const tmpDir = join(app.getPath('temp'), 'clipnship', `share-${Date.now()}`)
      try {
        const b2 = await getB2()
        let path: string
        let uploadFrom = 0
        if ('project' in source) {
          mkdirSync(tmpDir, { recursive: true })
          path = join(tmpDir, 'clip.mp4')
          send('export', 0)
          await runExport(source.project, shareExportSettings(path, o.quality), {
            tempDir: tmpDir,
            signal: ctrl.signal,
            onProgress: (_s, f) => send('export', f * 60)
          })
          uploadFrom = 60
        } else path = source.filePath
        send('upload', uploadFrom)
        const clip = await uploadClip(b2, path, {
          title: o.title,
          expiryDays: o.expiryDays,
          signal: ctrl.signal,
          onProgress: (p) => send(p.stage, uploadFrom + p.fraction * (100 - uploadFrom) * 0.98)
        })
        send('finish', 100)
        return { ok: true, clip }
      } catch (err) {
        if (err instanceof CancelledError || ctrl.signal.aborted) return { ok: false, cancelled: true, error: 'Cancelled' }
        return { ok: false, cancelled: false, error: (err as Error).message }
      } finally {
        jobs.delete(jobId)
        rmSync(tmpDir, { recursive: true, force: true })
      }
    }
  )
  ipcMain.handle('share:cancel', (_e, jobId: string) => jobs.get(jobId)?.abort())

  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(text))
  ipcMain.handle('shell:openUrl', (_e, url: string) => {
    if (/^https:\/\//.test(url)) return shell.openExternal(url)
  })
}
