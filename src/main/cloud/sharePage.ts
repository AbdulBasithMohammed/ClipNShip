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
<meta name="theme-color" content="#0B0B0A">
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
  :root { color-scheme: dark; --bg: #0B0B0A; --panel: #161614; --line: #2C2C27; --text: #F2F2EA; --muted: #7A7A71; --accent: #C8F53C; --accent-ink: #0F1404; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--text); font: 15px/1.5 "Geist", "Inter", "Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif; -webkit-font-smoothing: antialiased; display: flex; flex-direction: column; align-items: center; }
  header { width: 100%; max-width: 1280px; padding: 16px; display: flex; align-items: center; gap: 10px; }
  .logo { display: block; }
  .brand { font-weight: 600; letter-spacing: -0.02em; }
  .brand span { color: var(--muted); }
  main { width: 100%; max-width: 1280px; padding: 0 16px 32px; }
  .player { background: #000; border-radius: 10px; overflow: hidden; border: 1px solid #21211E; box-shadow: 0 24px 64px -12px rgba(0,0,0,.7); }
  video { display: block; width: 100%; max-height: 78vh; background: #000; }
  h1 { font-size: 22px; font-weight: 600; letter-spacing: -0.025em; margin: 20px 0 6px; word-break: break-word; }
  .meta { color: var(--muted); font: 11px/1.6 ui-monospace, "Cascadia Mono", Consolas, monospace; text-transform: uppercase; letter-spacing: 0.04em; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
  button, .btn { appearance: none; border: 1px solid var(--line); background: var(--panel); color: var(--text); padding: 8px 14px; border-radius: 7px; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; text-decoration: none; }
  button:hover, .btn:hover { border-color: #3A3A34; background: #1C1C19; }
  .primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
  .primary:hover { background: #D9FF6B; border-color: #D9FF6B; }
  footer { color: var(--muted); font-size: 12px; margin-top: 28px; }
</style>
</head>
<body>
<header>
  <svg class="logo" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6.5" fill="#C8F53C"/><path d="M7.86 5.7v12.6l3.69-2.16 1.35-7.5z" fill="#0F1404"/><path d="M15.06 9.48l-1.35 5.83L19.38 12z" fill="#0F1404"/></svg>
  <span class="brand">Clip<span>N</span>Ship</span>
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
