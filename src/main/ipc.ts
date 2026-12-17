import { readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import type { ExportSettings, MediaInfo, Project } from '@shared/types'
import { ffmpegAvailable } from './ffmpeg/paths'
import { probeMedia } from './ffmpeg/probe'
import { detectEncoders } from './ffmpeg/encoders'
import { ensureProxy } from './ffmpeg/proxy'
import { makeThumbnails, makeWaveform } from './ffmpeg/thumbnails'
import { CancelledError } from './ffmpeg/runner'
import { keyframesFor, keyframesForProject, runExport, sourceAt } from './export/exporter'
import { planExport } from './export/planner'

// Only files the user picked (or proxies we made) can be streamed to the renderer.
const allowed = new Set<string>()
const norm = (p: string) => resolve(p).toLowerCase()
const allow = (p: string) => allowed.add(norm(p))
export const isAllowedPath = (p: string): boolean => allowed.has(norm(p))

const MEDIA_EXT = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', 'mts', 'm2ts', 'ts', 'flv', 'mpg', 'mpeg', '3gp', 'mxf', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma']

const jobs = new Map<string, AbortController>()
const proxyDir = () => join(app.getPath('userData'), 'proxies')
const winOf = (e: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender)!

export function registerIpc(): void {
  ipcMain.handle('app:status', () => ({ ffmpeg: ffmpegAvailable(), version: app.getVersion() }))

  ipcMain.handle('dialog:openMedia', async (e) => {
    const r = await dialog.showOpenDialog(winOf(e), {
      title: 'Import media',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Video and audio', extensions: MEDIA_EXT }, { name: 'All files', extensions: ['*'] }]
    })
    return r.canceled ? [] : r.filePaths
  })

  ipcMain.handle('media:probe', async (_e, path: string): Promise<MediaInfo> => {
    const info = await probeMedia(path)
    allow(path)
    return info
  })

  ipcMain.handle('media:proxy', async (_e, m: MediaInfo) => {
    const p = await ensureProxy(m, proxyDir())
    allow(p)
    return p
  })
  ipcMain.handle('media:thumbnails', (_e, m: MediaInfo) => makeThumbnails(m))
  ipcMain.handle('media:waveform', (_e, m: MediaInfo) => makeWaveform(m))
  ipcMain.handle('media:keyframes', (_e, path: string) => keyframesFor(path))
  ipcMain.handle('encoders:detect', () => detectEncoders())

  ipcMain.handle('export:plan', async (_e, project: Project, s: ExportSettings) =>
    planExport(project, s, await keyframesForProject(project))
  )

  ipcMain.handle('dialog:saveExport', async (e, defaultName: string, container: string, project: Project) => {
    let defaultPath = join(app.getPath('videos'), defaultName)
    for (;;) {
      const r = await dialog.showSaveDialog(winOf(e), {
        title: 'Export video',
        defaultPath,
        filters: [{ name: container.toUpperCase(), extensions: [container] }]
      })
      if (r.canceled || !r.filePath) return null
      // Saving over a source would make FFmpeg read and write the same file: ask for another name.
      if (!sourceAt(project, r.filePath)) return r.filePath
      await dialog.showMessageBox(winOf(e), {
        type: 'warning',
        title: 'Choose another name',
        message: `${basename(r.filePath)} is one of the videos you're editing.`,
        detail: 'The export can’t replace its own source file. Pick a different name or folder.'
      })
      defaultPath = r.filePath.replace(/(\.[^.\\/]+)?$/, ' (edit)$1')
    }
  })

  ipcMain.handle('export:start', async (e, jobId: string, project: Project, s: ExportSettings) => {
    const ctrl = new AbortController()
    jobs.set(jobId, ctrl)
    const started = Date.now()
    try {
      const plan = await runExport(project, s, {
        tempDir: join(app.getPath('temp'), 'clipnship'),
        signal: ctrl.signal,
        onProgress: (stage, fraction, speed) => {
          const elapsed = (Date.now() - started) / 1000
          const eta = fraction > 0.01 ? (elapsed / fraction) * (1 - fraction) : undefined
          e.sender.send('export:progress', { jobId, stage, percent: fraction * 100, speed, etaSeconds: eta })
        }
      })
      return { ok: true as const, plan, seconds: (Date.now() - started) / 1000 }
    } catch (err) {
      if (err instanceof CancelledError) return { ok: false as const, cancelled: true, error: 'Cancelled' }
      return { ok: false as const, cancelled: false, error: (err as Error).message }
    } finally {
      jobs.delete(jobId)
    }
  })
  ipcMain.handle('export:cancel', (_e, jobId: string) => jobs.get(jobId)?.abort())

  ipcMain.handle('shell:showItem', (_e, p: string) => shell.showItemInFolder(p))

  ipcMain.handle('project:save', async (e, project: Project, path: string | null) => {
    let target = path
    if (!target) {
      const r = await dialog.showSaveDialog(winOf(e), {
        title: 'Save project',
        defaultPath: join(app.getPath('documents'), `${project.name || 'Untitled'}.clipnship`),
        filters: [{ name: 'ClipNShip project', extensions: ['clipnship'] }]
      })
      if (r.canceled || !r.filePath) return null
      target = r.filePath
    }
    writeFileSync(target, JSON.stringify(project, null, 2), 'utf8')
    return target
  })

  ipcMain.handle('project:open', async (e) => {
    const r = await dialog.showOpenDialog(winOf(e), {
      title: 'Open project',
      properties: ['openFile'],
      filters: [{ name: 'ClipNShip project', extensions: ['clipnship'] }]
    })
    if (r.canceled || !r.filePaths[0]) return null
    return readProject(r.filePaths[0])
  })
  // Opening a specific project file (double-clicked in Explorer, or dropped on the window).
  ipcMain.handle('project:openPath', (_e, path: string) => readProject(path))
  ipcMain.handle('project:takePending', () => {
    const p = pendingProject
    pendingProject = null
    return p
  })
}

let pendingProject: string | null = null
/** Remember a project file passed on the command line until the renderer asks for it. */
export function setPendingProject(path: string | null): void {
  pendingProject = path
}

function readProject(path: string): { path: string; project: Project } {
  if (!path.toLowerCase().endsWith('.clipnship')) throw new Error('Not a ClipNShip project file')
  let project: Project
  try {
    // Strip a byte-order mark, which editors like Notepad can add.
    project = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as Project
  } catch {
    throw new Error(`${path} is damaged or isn't a ClipNShip project.`)
  }
  if (project.version !== 1) throw new Error('This project was made by a newer version of ClipNShip.')
  for (const m of project.media) allow(m.path)
  return { path, project }
}
