#!/usr/bin/env node
/**
 * Pack a portable Windows zip from a finished `tauri build`.
 * Layout:
 *   GeoClip Map.exe
 *   portable.txt          (keeps the video cache beside the exe)
 *   README-portable.txt
 *   data/                 (the video cache is kept in data/cache)
 *   + any sibling .dll next to the release binary
 *
 * Output: src-tauri/target/release/bundle/portable/GeoClip.Map_<ver>_x64_portable.zip
 * (also copied beside NSIS artifacts so release globs can pick it up)
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version || '1.0.0'
const productName = 'GeoClip Map'
const cargoExe = 'geoclip-map.exe' // Cargo package name
const releaseDir = path.join(root, 'src-tauri', 'target', 'release')
const exeSrc = path.join(releaseDir, cargoExe)

if (!fs.existsSync(exeSrc)) {
  console.error(`[portable] missing ${exeSrc} — run tauri build first`)
  process.exit(1)
}

const stagingRoot = path.join(releaseDir, 'portable-staging')
const folderName = `GeoClip.Map_${version}_x64_portable`
const staging = path.join(stagingRoot, folderName)
fs.rmSync(stagingRoot, { recursive: true, force: true })
fs.mkdirSync(staging, { recursive: true })
fs.mkdirSync(path.join(staging, 'data'), { recursive: true })

fs.copyFileSync(exeSrc, path.join(staging, `${productName}.exe`))

// Sibling DLLs (WebView2Loader etc. if present)
for (const name of fs.readdirSync(releaseDir)) {
  if (name.toLowerCase().endsWith('.dll')) {
    fs.copyFileSync(path.join(releaseDir, name), path.join(staging, name))
  }
}

// resources/ if the bundle created one beside the exe
const res = path.join(releaseDir, 'resources')
if (fs.existsSync(res)) {
  fs.cpSync(res, path.join(staging, 'resources'), { recursive: true })
}

fs.writeFileSync(path.join(staging, 'portable.txt'), 'GeoClip Map portable mode\n', 'utf8')
fs.writeFileSync(
  path.join(staging, 'README-portable.txt'),
  `${productName} — portable Windows build
====================================

Unzip this folder anywhere (USB drive, Documents, Desktop) and run
"${productName}.exe". No installer and no admin rights required.

Requirements
- Windows 10 or 11 with Microsoft Edge WebView2 Runtime
  (built into Windows 11 and most Windows 10 PCs).
- Unsigned builds may show SmartScreen: More info → Run anyway.

Portable behaviour
- portable.txt tells the app to keep its optional video cache in the
  data/ folder beside this executable instead of %LOCALAPPDATA%.
- Your library (clip list, tracks, settings) is stored by the app's
  web view, and your videos and photos live in your Dropbox app folder,
  so a second PC picks up the same library after you connect Dropbox.

First run
- Settings → paste your Dropbox App key → Connect. See
  docs/DROPBOX_SETUP.md in the GitHub repository.

Upgrading
- Download a newer portable zip and replace this folder (keep data/
  to keep the video cache).
`,
  'utf8',
)

const outDir = path.join(releaseDir, 'bundle', 'portable')
fs.mkdirSync(outDir, { recursive: true })
const zipPath = path.join(outDir, `${folderName}.zip`)
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath)

const isWin = process.platform === 'win32'
let status
if (isWin) {
  // Compress contents so unzipping yields the folder with the exe at the top level of the named folder
  const ps = `Compress-Archive -Path '${staging.replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
  status = spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'inherit' }).status
} else {
  status = spawnSync('zip', ['-r', zipPath, folderName], { cwd: stagingRoot, stdio: 'inherit' }).status
  if (status !== 0) {
    // fallback: tar.gz if zip missing (CI Windows uses powershell)
    const tar = path.join(outDir, `${folderName}.tar.gz`)
    status = spawnSync('tar', ['-czf', tar, folderName], { cwd: stagingRoot, stdio: 'inherit' }).status
    if (status === 0) {
      console.log(`[portable] wrote ${tar} (zip unavailable on this host)`)
      process.exit(0)
    }
  }
}

if (status !== 0) {
  console.error('[portable] compress failed')
  process.exit(status || 1)
}

// Also copy next to nsis so some release globs find it
const nsisDir = path.join(releaseDir, 'bundle', 'nsis')
if (fs.existsSync(nsisDir)) {
  fs.copyFileSync(zipPath, path.join(nsisDir, path.basename(zipPath)))
}

const mb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)
console.log(`[portable] wrote ${zipPath} (${mb} MB)`)
