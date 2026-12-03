// Renders build/icon.png (512x512) from an inline SVG using Electron. Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

// The ClipNShip mark: a play triangle split by a diagonal cut (see LogoMark in Icons.tsx).
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="512" height="512">
  <rect x="0.35" y="0.35" width="23.3" height="23.3" rx="5.4" fill="#C8F53C"/>
  <path d="M7.86 5.7v12.6l3.69-2.16 1.35-7.5z" fill="#0F1404"/>
  <path d="M15.06 9.48l-1.35 5.83L19.38 12z" fill="#0F1404"/>
</svg>`

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, useContentSize: true })
  await win.loadURL(`data:text/html,<html><body style="margin:0;background:transparent">${encodeURIComponent(svg)}</body></html>`)
  await new Promise((r) => setTimeout(r, 300))
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 })
  writeFileSync(join(__dirname, '..', 'build', 'icon.png'), img.resize({ width: 512, height: 512 }).toPNG())
  console.log('wrote build/icon.png', img.getSize())
  app.exit(0)
})
