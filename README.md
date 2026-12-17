# ClipNShip

A free Windows video editor for trimming and cutting clips without losing quality. Edit your recordings and export them at source quality or higher, up to 4K or 8K. There's no paywall, no watermark and no account.

Built with Electron, React and TypeScript. All encoding is done by [FFmpeg](https://ffmpeg.org/).

## Features

- **Lossless export.** If your edit is only cuts, ClipNShip copies the original video and audio untouched. The result is identical to your source and saves almost instantly.
- **High-quality re-encode** when you need it: H.264, HEVC or AV1, with Max quality, Visually lossless, Fast (GPU) and Custom presets.
- **GPU encoding** with NVIDIA NVENC, Intel Quick Sync and AMD AMF, when your hardware supports it.
- **Any size up to 8K,** at any common frame rate. The canvas starts at your footage's own size, so nothing is downscaled behind your back.
- **10-bit and HDR** are kept through the edit when the source has them.
- **Timeline editing:** multiple clips, split, trim, speed changes, crop, rotate and flip, fades, and 12 transitions.
- **Text overlays and extra audio tracks** for music or voice-over.
- **Projects** save as `.clipnship` files. Double-click one in Explorer to open it.
- **Safe exports:** exporting over one of your source videos offers to replace it. The original goes to the Recycle Bin instead of being deleted.

## Getting started

You need Windows 10 or 11 and [Node.js](https://nodejs.org/) 20 or newer.

```powershell
git clone https://github.com/AbdulBasithMohammed/ClipNShip.git
cd ClipNShip
npm install
npm run setup   # downloads FFmpeg into resources/ffmpeg
npm run dev     # starts the app
```

`npm run setup` downloads a pinned release of the [gyan.dev FFmpeg full build](https://www.gyan.dev/ffmpeg/builds/) (9.0.2 by default). To use a different release, run `npm run setup -- --version 8.1.2`.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the app in development mode |
| `npm test` | Unit tests, plus real-FFmpeg export tests (skipped if FFmpeg isn't installed) |
| `npm run typecheck` | Type-check the main and renderer code |
| `npm run build:win` | Build the Windows installer into `dist/` |

The export tests check real output with ffprobe: resolution, frame rate, pixel format and duration. Lossless exports must match the source frame for frame. The max-quality preset must score at least 95 on VMAF.

## Project layout

```
src/main/       Electron main process: IPC, media protocol, FFmpeg runner, export pipeline
src/preload/    The window.api bridge between main and renderer
src/renderer/   React UI: media bin, preview, timeline, inspector, export dialog
src/shared/     Types and timeline helpers used by both sides
tests/          Vitest unit and integration tests
scripts/        FFmpeg download, installer build, icon generation
```

## License

ClipNShip is licensed under GPL-3.0-or-later. FFmpeg is not included in this repository. `npm run setup` downloads it separately, under its own GPL license.
