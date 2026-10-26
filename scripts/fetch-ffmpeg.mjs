// Downloads a GPL FFmpeg build for Windows (BtbN/FFmpeg-Builds) into resources/ffmpeg.
// The build includes libx264, libx265, SVT-AV1, NVENC, QSV, AMF and libvmaf.
import { existsSync, mkdirSync, rmSync, readdirSync, copyFileSync, statSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'

const URL =
  'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dest = join(root, 'resources', 'ffmpeg')
const force = process.argv.includes('--force')

if (!force && existsSync(join(dest, 'ffmpeg.exe')) && existsSync(join(dest, 'ffprobe.exe'))) {
  console.log('FFmpeg already present in resources/ffmpeg (use --force to re-download).')
  process.exit(0)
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

} finally {
  // remove the ~200 MB download even if extraction fails
  rmSync(work, { recursive: true, force: true })
}
console.log(`FFmpeg installed to ${dest}`)
