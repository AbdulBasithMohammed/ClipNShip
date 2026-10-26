import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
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
 * Dev-only test hooks:
 *  - renderer console warnings/errors are echoed to the terminal
 *  - CLIPNSHIP_SCREENSHOT=<file.png> saves a screenshot after load (CLIPNSHIP_IMPORT=<path> imports media first)
 */
function devHooks(win: BrowserWindow) {
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 2) console.log(`[renderer ${level === 3 ? 'error' : 'warn'}] ${message} (${source}:${line})`)
  })
  win.webContents.on('render-process-gone', (_e, d) => console.log(`[renderer gone] ${d.reason}`))
  const shot = process.env.CLIPNSHIP_SCREENSHOT
  if (!shot) return
  win.webContents.once('did-finish-load', async () => {
    const imports = (process.env.CLIPNSHIP_IMPORT ?? '').split(';').filter(Boolean)
    if (imports.length)
      await win.webContents.executeJavaScript(`window.__importForTest(${JSON.stringify(imports)})`).catch((e) => console.log(`[import failed] ${e}`))
    const delay = Number(process.env.CLIPNSHIP_SCREENSHOT_DELAY ?? 3000)
    setTimeout(async () => {
      const img = await win.webContents.capturePage()
      writeFileSync(shot, img.toPNG())
      console.log(`[screenshot] ${shot}`)
      if (process.env.CLIPNSHIP_QUIT !== '0') app.quit()
    }, delay)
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
