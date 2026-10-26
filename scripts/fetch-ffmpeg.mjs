// Downloads a pinned FFmpeg release build for Windows (gyan.dev, via its GitHub mirror)
// into resources/ffmpeg. The "full" build includes libx264, libx265, SVT-AV1, NVENC, QSV,
// AMF and libvmaf.
//
// A fixed, widely downloaded release (instead of a daily build) matters on Windows 11:
// Smart App Control blocks unsigned programs that have no download reputation.
//
//   npm run setup                         -> default version
//   npm run setup -- --version 8.1.2      -> another release
//   npm run setup -- --force              -> re-download
import { existsSync, mkdirSync, rmSync, readdirSync, copyFileSync, statSync, readFileSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'

const DEFAULT_VERSION = '9.0.2'
const argVersion = process.argv.indexOf('--version')
const VERSION = argVersion > 0 ? process.argv[argVersion + 1] : DEFAULT_VERSION
const URL = `https://github.com/GyanD/codexffmpeg/releases/download/${VERSION}/ffmpeg-${VERSION}-full_build.zip`

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dest = join(root, 'resources', 'ffmpeg')
const force = process.argv.includes('--force')

const versionFile = join(dest, 'VERSION.txt')
const installed = existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : null
if (!force && installed === VERSION && existsSync(join(dest, 'ffmpeg.exe')) && existsSync(join(dest, 'ffprobe.exe'))) {
  console.log(`FFmpeg ${VERSION} already installed (use --force to re-download).`)
  checkRuns()
  process.exit(0)
}

/** Run the installed ffmpeg once and explain clearly if Windows blocks it. */
function checkRuns() {
  const r = spawnSync(join(dest, 'ffmpeg.exe'), ['-hide_banner', '-version'], { encoding: 'utf8' })
  if (r.status === 0) {
    console.log(`Check passed: ${r.stdout.split('\n')[0]}`)
    return
  }
  console.error(
    [
      '',
      `FFmpeg was installed but Windows would not run it (${r.error?.code ?? `exit ${r.status}`}).`,
      'This is usually Smart App Control blocking an unsigned program. Try an older, more widely',
      'downloaded release:   npm run setup -- --version 8.1.2',
      'or turn Smart App Control off in Windows Security > App & browser control.'
    ].join('\n')
  )
  process.exitCode = 1
}

const work = join(tmpdir(), `clipnship-ffmpeg-${Date.now()}`)
mkdirSync(work, { recursive: true })
const zipPath = join(work, 'ffmpeg.zip')

try {
  console.log(`Downloading ${URL}`)
  const res = await fetch(URL)
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`)
  await writeFile(zipPath, Buffer.from(await res.arrayBuffer()))
  console.log(`Downloaded ${(statSync(zipPath).size / 1e6).toFixed(1)} MB, extracting...`)

  const extractDir = join(work, 'x')
  mkdirSync(extractDir)
  // Windows 10+ ships bsdtar, which reads zip files.
  // Use the Windows copy explicitly: GNU tar from Git Bash cannot parse "C:\" paths.
  const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  execFileSync(existsSync(tar) ? tar : 'tar', ['-xf', zipPath, '-C', extractDir], { stdio: 'inherit' })

  function find(dir, name) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) {
        const hit = find(p, name)
        if (hit) return hit
      } else if (entry.name.toLowerCase() === name) return p
    }
    return null
  }

  mkdirSync(dest, { recursive: true })
  for (const exe of ['ffmpeg.exe', 'ffprobe.exe']) {
    const src = find(extractDir, exe)
    if (!src) throw new Error(`${exe} not found in archive`)
    copyFileSync(src, join(dest, exe))
  }
  const license = find(extractDir, 'license.txt')
  if (license) copyFileSync(license, join(dest, 'LICENSE.txt'))
  writeFileSync(versionFile, VERSION)

} finally {
  // remove the ~200 MB download even if extraction fails
  rmSync(work, { recursive: true, force: true })
}
console.log(`FFmpeg ${VERSION} installed to ${dest}`)
checkRuns()
