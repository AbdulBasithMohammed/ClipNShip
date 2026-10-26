import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { setFfmpegDir } from './ffmpeg/paths'
import { registerIpc, isAllowedPath } from './ipc'
import { handleMediaProtocol, registerMediaScheme } from './mediaProtocol'

registerMediaScheme()

setFfmpegDir(app.isPackaged ? join(process.resourcesPath, 'ffmpeg') : join(app.getAppPath(), 'resources', 'ffmpeg'))

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0d0f14',
    title: 'ClipNShip',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  win.once('ready-to-show', () => win.show())
  // The renderer blocks unload while there are unsaved changes; ask instead of silently refusing to close.
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['Discard changes', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Unsaved changes',
      message: 'This project has unsaved changes.',
      detail: 'Close anyway and discard them?'
    })
    if (choice === 0) e.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  if (!app.isPackaged) devHooks(win)
  return win
}

/**
 * Dev-only test hooks (unpackaged builds only):
 *  - renderer console warnings/errors are echoed to the terminal
 *  - CLIPNSHIP_STEPS=<steps.json> runs scripted steps after load, then quits.
 *    Each step: { "js"?: string (awaited in the renderer), "wait"?: ms, "shot"?: "name" }
 *    Screenshots go to CLIPNSHIP_SHOT_DIR as <name>.png. The renderer exposes window.__test.
 */
function devHooks(win: BrowserWindow) {
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 2) console.log(`[renderer ${level === 3 ? 'error' : 'warn'}] ${message} (${source}:${line})`)
  })
  win.webContents.on('render-process-gone', (_e, d) => console.log(`[renderer gone] ${d.reason}`))
  const stepsFile = process.env.CLIPNSHIP_STEPS
  if (!stepsFile) return
  const shotDir = process.env.CLIPNSHIP_SHOT_DIR ?? '.'
  win.webContents.once('did-finish-load', async () => {
    const steps: { js?: string; wait?: number; shot?: string }[] = JSON.parse(readFileSync(stepsFile, 'utf8'))
    for (const [i, step] of steps.entries()) {
      try {
        if (step.js) {
          const out = await win.webContents.executeJavaScript(`(async () => { ${step.js} })()`)
          if (out !== undefined) console.log(`[step ${i}] ${typeof out === 'string' ? out : JSON.stringify(out)}`)
        }
        if (step.wait) await new Promise((r) => setTimeout(r, step.wait))
        if (step.shot) {
          const img = await win.webContents.capturePage()
          const file = join(shotDir, `${step.shot}.png`)
          writeFileSync(file, img.toPNG())
          console.log(`[shot] ${file}`)
        }
      } catch (e) {
        console.log(`[step ${i} failed] ${(e as Error).message}`)
      }
    }
    app.exit(0)
  })
}

app.whenReady().then(() => {
  handleMediaProtocol(isAllowedPath)
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
