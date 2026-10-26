// Renders the standalone page a share link opens: a video player plus the Open Graph tags
// Discord (and other chat apps) read to show an inline, playable embed.
import type { SharedClip } from '@shared/types'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function fmtDuration(s: number): string {
  const m = Math.floor(s / 60)
  const sec = Math.round(s % 60)
  return `${m}:${String(sec).padStart(2, '0')}`
}

function fmtSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`
}

export function renderSharePage(c: SharedClip): string {
  const title = esc(c.title || 'Clip')
  const res = c.height >= 2160 ? '4K' : c.height >= 1440 ? '1440p' : c.height >= 1080 ? '1080p' : `${c.height}p`
  const expires = new Date(c.expiresAt)
  const fileName = `${(c.title || 'clip').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)}.mp4`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ClipNShip</title>
<meta name="description" content="${esc(`${fmtDuration(c.duration)} · ${res} clip shared with ClipNShip`)}">
<meta name="theme-color" content="#7c5cff">
<meta property="og:site_name" content="ClipNShip">
<meta property="og:type" content="video.other">
<meta property="og:title" content="${title}">
<meta property="og:url" content="${esc(c.pageUrl)}">
<meta property="og:image" content="${esc(c.thumbUrl)}">
<meta property="og:image:width" content="${Math.min(1280, c.width)}">
<meta property="og:image:height" content="${Math.round((Math.min(1280, c.width) * c.height) / Math.max(1, c.width))}">
<meta property="og:video" content="${esc(c.videoUrl)}">
<meta property="og:video:url" content="${esc(c.videoUrl)}">
<meta property="og:video:secure_url" content="${esc(c.videoUrl)}">
<meta property="og:video:type" content="video/mp4">
<meta property="og:video:width" content="${c.width}">
<meta property="og:video:height" content="${c.height}">
<meta name="twitter:card" content="player">
<meta name="twitter:title" content="${title}">
<meta name="twitter:image" content="${esc(c.thumbUrl)}">
<meta name="twitter:player:stream" content="${esc(c.videoUrl)}">
<meta name="twitter:player:stream:content_type" content="video/mp4">
<meta name="twitter:player:width" content="${c.width}">
<meta name="twitter:player:height" content="${c.height}">
<style>
  :root { color-scheme: dark; --bg: #0d0f14; --panel: #161a23; --line: #2a3142; --text: #e8ebf2; --muted: #8791a8; --accent: #7c5cff; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--text); font: 15px/1.5 "Segoe UI", system-ui, -apple-system, sans-serif; display: flex; flex-direction: column; align-items: center; }
  header { width: 100%; max-width: 1280px; padding: 16px; display: flex; align-items: center; gap: 10px; }
  .logo { width: 28px; height: 28px; border-radius: 8px; background: linear-gradient(135deg, #7c5cff, #d946ef); display: grid; place-items: center; }
  .brand { font-weight: 600; }
  main { width: 100%; max-width: 1280px; padding: 0 16px 32px; }
  .player { background: #000; border-radius: 12px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
  video { display: block; width: 100%; max-height: 78vh; background: #000; }
  h1 { font-size: 20px; margin: 18px 0 4px; word-break: break-word; }
  .meta { color: var(--muted); font-size: 13px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
  button, .btn { appearance: none; border: 1px solid var(--line); background: var(--panel); color: var(--text); padding: 8px 14px; border-radius: 8px; font: inherit; font-size: 13px; cursor: pointer; text-decoration: none; }
  button:hover, .btn:hover { border-color: var(--accent); }
  .primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  footer { color: var(--muted); font-size: 12px; margin-top: 28px; }
</style>
</head>
<body>
<header>
  <div class="logo"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20M8.1 15.9 20 4"/></svg></div>
  <span class="brand">ClipNShip</span>
</header>
<main>
  <div class="player">
    <video src="${esc(c.videoUrl)}" poster="${esc(c.thumbUrl)}" controls autoplay muted playsinline preload="metadata"></video>
  </div>
  <h1>${title}</h1>
  <div class="meta">${fmtDuration(c.duration)} · ${c.width}×${c.height} (${res}) · ${fmtSize(c.size)} · link expires <time datetime="${esc(c.expiresAt)}">${esc(expires.toUTCString())}</time></div>
  <div class="actions">
    <button class="primary" id="copy">Copy link</button>
    <button id="copyVideo">Copy video link</button>
    <a class="btn" href="${esc(c.videoUrl)}" download="${esc(fileName)}">Download</a>
  </div>
  <footer>Shared with ClipNShip</footer>
</main>
<script>
  const t = document.querySelector('time');
  t.textContent = new Date(t.dateTime).toLocaleString();
  const copy = (text, btn) => navigator.clipboard.writeText(text).then(() => { const o = btn.textContent; btn.textContent = 'Copied!'; setTimeout(() => (btn.textContent = o), 1500); });
  document.getElementById('copy').onclick = (e) => copy(location.href, e.target);
  document.getElementById('copyVideo').onclick = (e) => copy(document.querySelector('video').src, e.target);
</script>
</body>
</html>
`
}
