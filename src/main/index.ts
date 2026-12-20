import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { setFfmpegDir } from './ffmpeg/paths'
import { registerIpc, isAllowedPath, isMediaFile, setPendingProject } from './ipc'
import { handleMediaProtocol, registerMediaScheme } from './mediaProtocol'

registerMediaScheme()

/** A project or video passed on the command line (double-click, Open with, or the right-click "Edit in ClipNShip"). */
const projectArg = (argv: string[]) =>
  argv.slice(1).find((a) => !a.startsWith('-') && (a.toLowerCase().endsWith('.clipnship') || isMediaFile(a))) ?? null

// One window: launching again (or double-clicking a project) focuses the running app.
// Scripted dev test runs skip the lock so they can run next to a normal instance.
const singleInstance = !process.env.CLIPNSHIP_STEPS
if (singleInstance && !app.requestSingleInstanceLock()) {
  app.exit(0)
}
let mainWindow: BrowserWindow | null = null
app.on('second-instance', (_e, argv) => {
  let win = mainWindow
  if (!win || win.isDestroyed()) win = mainWindow = createWindow()
  // show() too: a window still waiting for its first paint is hidden, and focus() alone
  // would leave it that way while the file goes to it.
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  const file = projectArg(argv)
  if (file) win.webContents.send('project:openFile', file)
})
setPendingProject(projectArg(process.argv))

setFfmpegDir(app.isPackaged ? join(process.resourcesPath, 'ffmpeg') : join(app.getAppPath(), 'resources', 'ffmpeg'))

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0B0B0A',
    title: 'ClipNShip',
    autoHideMenuBar: true,
    // The app draws its own top bar (40px, see TitleBar in the renderer); Windows keeps
    // its min / max / close buttons and snap layouts on top of it.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0B0B0A', symbolColor: '#B0B0A6', height: 40 },
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  // Show on first paint, but never stay hidden: if the GPU stalls (seen opening a 3.6 GB
  // 120 fps recording from Explorer) ready-to-show may never fire, and a hidden window
  // swallows every later launch through the single-instance lock.
  const reveal = () => {
    if (!win.isDestroyed() && !win.isVisible()) win.show()
  }
  win.once('ready-to-show', reveal)
  win.webContents.once('did-finish-load', () => setTimeout(reveal, 1500))
  setTimeout(reveal, 5000)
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
  mainWindow = createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
