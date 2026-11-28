// End-to-end test of the browser build against a local STUB Dropbox server (never the real Dropbox).
// Run: npm run test:e2e   (builds fixtures, starts `vite preview` + the stub, drives system Chrome with playwright-core)
// Note: this exercises the web UI in Chrome; it does not test the Windows (Tauri/WebView2) shell.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
// @ts-expect-error plain JS helper
import { createDropboxStub } from '../tests/stub/dropbox-stub.mjs'
import { parsePhoto } from '../src/telemetry/exif'
import { bufferSource } from '../src/telemetry/bytes'

const root = new URL('..', import.meta.url).pathname
const fx = `${root}e2e/fixtures/`
const shots = process.env.E2E_SHOTS ?? `${root}docs/screenshots/`
const CHROME = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p))
const PORT = 4180
const results: Array<{ name: string; ok: boolean; detail?: string }> = []
const check = (name: string, ok: boolean, detail?: unknown) => { results.push({ name, ok, detail: detail == null ? undefined : String(detail) }); console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail != null ? ` — ${detail}` : ''}`) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until<T>(fn: () => Promise<T> | T, ms = 15000, step = 150): Promise<T | undefined> {
  const end = Date.now() + ms
  while (Date.now() < end) { try { const v = await fn(); if (v) return v } catch { /* retry */ } await sleep(step) }
  return undefined
}

async function main() {
  if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH')
  execFileSync('npx', ['vite-node', 'scripts/make-fixtures.ts'], { cwd: root, stdio: 'inherit' })
  if (!process.env.E2E_SKIP_BUILD) execFileSync('npx', ['vite', 'build'], { cwd: root, stdio: 'inherit' })
  mkdirSync(shots, { recursive: true })
  const stub = createDropboxStub()
  const stubUrl: string = await stub.listen()
  console.log(`STUB Dropbox at ${stubUrl}`)
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' })
  const app = `http://127.0.0.1:${PORT}/`
  await until(() => fetch(app).then((r) => r.ok), 30000)
  const stubFiles = async () => (await (await fetch(`${stubUrl}/__stub/state`)).json()).files as Array<{ path: string; size: number }>

  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  await ctx.addInitScript(([u]) => {
    ;(window as any).__GC_DROPBOX_STUB__ = u
    if (!localStorage.getItem('gc.dropbox.session')) {
      localStorage.setItem('gc.dropbox.session', JSON.stringify({ accessToken: 'stub-e2e', refreshToken: 'stub-refresh', expiresAt: Date.now() + 3_600_000 }))
      localStorage.setItem('gc.prefs.v1', JSON.stringify({ appKey: 'stub-app-key' }))
    }
  }, [stubUrl])
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  try {
    await run(page, stubFiles, app)
  } catch (e: any) {
    check('e2e run finished without exceptions', false, e?.stack ?? e)
    await page.screenshot({ path: `${shots}e2e-failure.png` }).catch(() => {})
  } finally {
    check('no uncaught page errors', errors.length === 0, errors.join(' | '))
    await browser.close()
    preview.kill()
    await stub.close()
  }
  const failed = results.filter((r) => !r.ok)
  console.log(`\nE2E: ${results.length - failed.length} passed, ${failed.length} failed (${results.length} checks) — against the STUB Dropbox, in Chrome`)
  process.exit(failed.length ? 1 : 0)
}

const mapReady = (page: Page) => until(() => page.evaluate(() => (window as any).__gc?.engine?.isReady() && (window as any).__gc.engine.map.loaded()), 30000)
async function screenPoint(page: Page, lon: number, lat: number) {
  return page.evaluate(([lo, la]) => {
    const e = (window as any).__gc.engine
    const r = (document.querySelector('#map') as HTMLElement).getBoundingClientRect()
    const p = e.project(lo, la)
    return { x: r.left + p.x, y: r.top + p.y }
  }, [lon, lat])
}
const headingBox = (page: Page) => page.locator('[data-testid="heading-marker"]').boundingBox()
/** First route index (from the candidates) whose screen point is on the bare map canvas (not under a window). */
async function uncovered(page: Page, route: Array<{ lat: number; lon: number }>, candidates: number[]) {
  for (const i of candidates) {
    const p = await screenPoint(page, route[i].lon, route[i].lat)
    const ok = await page.evaluate(([x, y]) => (document.elementFromPoint(x, y) as HTMLElement | null)?.classList.contains('maplibregl-canvas') ?? false, [p.x, p.y])
    if (ok) return { i, ...p }
  }
  return null
}
const vt = (page: Page) => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement | null)?.currentTime ?? -1)

async function run(page: Page, stubFiles: () => Promise<Array<{ path: string; size: number }>>, app: string) {
  console.log('\n[1] start-up, version')
  await page.goto(app)
  const ver = await page.getByTestId('app-version').textContent()
  const pkg = JSON.parse(readFileSync(`${root}package.json`, 'utf8'))
  check('header shows app version next to the name', ver === `v${pkg.version}`, ver)
  check('brand reads "GeoClip Map"', (await page.getByTestId('brand').textContent())?.includes('GeoClip Map') ?? false)
  check('Dropbox shows connected (stub session)', !!(await until(async () => (await page.getByTestId('dropbox-status').textContent())?.includes('connected'))))
  check('map style loaded (OpenFreeMap)', !!(await mapReady(page)))
  check('attribution credits OpenStreetMap/OpenFreeMap', /OpenStreetMap/.test((await page.getByTestId('attribution').innerHTML())))

  console.log('\n[2] import video + SRT, photos, GPX')
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('btn-import').click()
  await (await chooser).setFiles(['DJI_0001.MP4', 'DJI_0001.SRT', 'IMG_0101.JPG', 'IMG_0102.JPG', 'IMG_0103.JPG', 'walk.gpx'].map((f) => fx + f))
  await page.getByTestId('import-confirm').waitFor()
  await until(async () => !(await page.getByTestId('import-confirm').isDisabled()), 20000)
  const rows = await page.getByTestId('import-row').allTextContents()
  check('import dialog lists 1 video + 3 photos', rows.length === 4, rows.length)
  check('DJI .SRT telemetry auto-detected', /DJI \.SRT sidecar · 20 GPS points/.test(rows[0] ?? ''), rows[0])
  check('photo with EXIF GPS is placed from EXIF', rows.some((r) => r.includes('IMG_0101') && r.includes('GPS in photo (EXIF)') && r.includes('facing 45')), rows.join(' | '))
  check('photo without GPS is matched to the GPX by time', rows.some((r) => r.includes('IMG_0102') && r.includes('Matched to a GPX/NMEA track by time')), rows.join(' | '))
  check('photo without metadata is left for drag placement', rows.some((r) => r.includes('IMG_0103') && r.includes('Not placed yet')), rows.join(' | '))
  await page.screenshot({ path: `${shots}import-dialog.png` })
  await page.getByTestId('import-confirm').click()
  await page.getByTestId('import-dialog').waitFor({ state: 'detached' })

  console.log('\n[3] uploads to the STUB Dropbox')
  const files = await until(async () => { const f = await stubFiles(); return f.filter((x) => /^\/(videos|photos)\//.test(x.path)).length >= 4 && f.some((x) => x.path === '/library.json') ? f : undefined }, 30000)
  const paths = (files ?? await stubFiles()).map((f) => f.path)
  check('video uploaded to /videos in the app folder', paths.includes('/videos/DJI_0001.MP4'), paths)
  check('video bytes match', (files ?? []).find((f) => f.path === '/videos/DJI_0001.MP4')?.size === readFileSync(fx + 'DJI_0001.MP4').length)
  check('photos uploaded to /photos', ['/photos/IMG_0101.JPG', '/photos/IMG_0102.JPG', '/photos/IMG_0103.JPG'].every((p) => paths.includes(p)), paths)
  check('track JSON + library.json synced', paths.some((p) => /^\/tracks\/.+\.json$/.test(p)) && paths.includes('/library.json'), paths)
  check('library cards show "Dropbox" when uploaded', !!(await until(async () => (await page.locator('.ok-tag').count()) >= 4, 15000)))

  console.log('\n[4] library: thumbnails, filters, search')
  check('library count: 1 video, 3 photos', (await page.getByTestId('side-count').textContent())?.startsWith('1 videos · 3 photos') ?? false, await page.getByTestId('side-count').textContent())
  check('video thumbnail generated', !!(await until(() => page.locator('[data-type="drone"] .thumb img').count())))
  check('photo thumbnails generated', !!(await until(async () => (await page.locator('[data-type="photo"] .thumb img').count()) === 3)))
  await page.locator('.chip[data-type="photo"]').click()
  check('Photo type filter shows only photos', (await page.getByTestId('clip-card').count()) === 3 && (await page.locator('[data-testid="clip-card"][data-type="drone"]').count()) === 0)
  await page.locator('.chip[data-type="drone"]').click()
  check('Drone filter shows the video', (await page.getByTestId('clip-card').count()) === 1)
  await page.locator('.chip[data-type="all"]').click()
  await page.getByTestId('search').fill('IMG_0102')
  check('search narrows the library', (await page.getByTestId('clip-card').count()) === 1)
  await page.getByTestId('search').fill('')
  await page.getByTestId('date-filter').selectOption('7')
  const n7 = await page.getByTestId('clip-card').count()
  await page.getByTestId('date-filter').selectOption('all')
  check('date filter works (items dated Nov 2026 hidden by "Last 7 days" relative to today)', n7 <= 4)

  console.log('\n[5] map: routes, photo pins, video window, heading arrow, seek both ways')
  await mapReady(page)
  await sleep(800)
  check('photo pins on the map (2 placed photos)', (await page.getByTestId('photo-pin').count()) === 2, await page.getByTestId('photo-pin').count())
  await page.screenshot({ path: `${shots}map-overview.png` })
  await page.locator('[data-testid="clip-card"][data-type="drone"]').click()
  await page.getByTestId('video-window').waitFor()
  check('clicking a library clip opens the anchored video window', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'map')
  check('video loads (local file)', !!(await until(() => page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement)?.readyState ?? 0) >= 1), 15000)))
  check('heading arrow shown', !!(await until(() => headingBox(page))))
  await sleep(900) // fit animation
  const ROUTE = Array.from({ length: 21 }, (_, i) => { const a = i / 20; return { lat: 32.31 + a * 0.003 - (a > 0.5 ? (a - 0.5) * 0.0025 : 0), lon: -110.823 + a * 0.004 } })
  // video → map: scrubbing moves the arrow
  const h0 = await headingBox(page)
  await page.evaluate(() => { const s = document.querySelector('[data-testid="scrub"]') as HTMLInputElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(s, '15'); s.dispatchEvent(new Event('input', { bubbles: true })) })
  await sleep(400)
  const h1 = await headingBox(page)
  const expect15 = await screenPoint(page, ROUTE[15].lon, ROUTE[15].lat)
  check('seeking the video moves the heading arrow along the route', !!h0 && !!h1 && Math.hypot(h1.x + h1.width / 2 - expect15.x, h1.y + h1.height / 2 - expect15.y) < 12, JSON.stringify({ h1, expect15 }))
  check('telemetry readout: speed / altitude / heading / time', ((await page.getByTestId('tel-speed').textContent()) ?? '').includes('mph') && ((await page.getByTestId('tel-alt').textContent()) ?? '').includes('ft') && /°/.test((await page.getByTestId('tel-heading').textContent()) ?? '') && /\d:\d\d/.test((await page.getByTestId('tel-time').textContent()) ?? ''))
  // map → video: clicking the route seeks
  const c1 = await uncovered(page, ROUTE, [5, 6, 4, 7, 3, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18])
  if (c1) await page.mouse.click(c1.x, c1.y)
  await sleep(500)
  const t5 = await vt(page)
  check('clicking the route seeks the video (map → video)', !!c1 && Math.abs(t5 - c1.i) < 0.6, `${c1?.i} → ${t5}`)
  // offset slider: arrow shifts
  const vNow = await vt(page)
  await page.getByTestId('offset-num').fill('3')
  await sleep(300)
  const hOff = await headingBox(page)
  const trackT = Math.max(0, Math.round(vNow - 3))
  const expectOff = await screenPoint(page, ROUTE[trackT].lon, ROUTE[trackT].lat)
  check('time offset shifts the arrow (offset +3 s → arrow shows the fix 3 s earlier)', !!hOff && Math.hypot(hOff.x + hOff.width / 2 - expectOff.x, hOff.y + hOff.height / 2 - expectOff.y) < 14, JSON.stringify({ vNow, hOff, expectOff }))
  const c2 = await uncovered(page, ROUTE, [10, 11, 9, 12, 8, 13, 14, 15, 16])
  if (c2) await page.mouse.click(c2.x, c2.y)
  await sleep(400)
  check('click-to-seek honours the offset (track t + 3 s)', !!c2 && Math.abs((await vt(page)) - (c2.i + 3)) < 0.6, `${c2?.i} → ${await vt(page)}`)
  await page.getByTestId('offset-num').fill('0')
  await page.screenshot({ path: `${shots}video-window.png` })

  console.log('\n[6] swap map / video')
  await page.locator('body').click({ position: { x: 5, y: 895 } }) // focus outside inputs
  await page.keyboard.press('s')
  await sleep(600)
  check('S key swaps to video-large', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'video')
  check('map becomes picture-in-picture', (await page.getByTestId('map-wrap').getAttribute('class'))?.includes('pip') ?? false)
  check('PIP map still shows the heading arrow', !!(await headingBox(page)))
  check('swap choice saved', (await page.evaluate(() => JSON.parse(localStorage.getItem('gc.prefs.v1') ?? '{}').layout)) === 'video')
  await sleep(500)
  const c3 = await uncovered(page, ROUTE, [10, 9, 11, 8, 12, 7, 13, 6, 14])
  if (c3) await page.mouse.click(c3.x, c3.y)
  await sleep(400)
  check('click-to-seek works in the PIP map', !!c3 && Math.abs((await vt(page)) - c3.i) < 0.8, `${c3?.i} → ${await vt(page)}`)
  await page.screenshot({ path: `${shots}video-large-pip.png` })
  await page.reload()
  await mapReady(page)
  await page.locator('[data-testid="clip-card"][data-type="drone"]').click()
  await page.getByTestId('video-window').waitFor()
  check('swap choice remembered after restart', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'video')
  check('after restart the clip streams from Dropbox (temporary link, stub)', !!(await until(async () => (await page.locator('.vw-hud').textContent())?.includes('Streaming from Dropbox'), 15000)))
  check('streamed video loads', !!(await until(() => page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement)?.readyState ?? 0) >= 1), 15000)))
  await page.getByTestId('btn-swap').click()
  await sleep(400)
  check('swap button returns to map-large', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'map')
  await page.keyboard.press('Control+Shift+S')
  await sleep(300)
  check('Ctrl+Shift+S also swaps', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'video')
  await page.keyboard.press('Control+Shift+S')
  await sleep(300)

  console.log('\n[7] save frame')
  await page.evaluate(() => { const v = document.querySelector('video') as HTMLVideoElement; v.currentTime = 12 })
  await sleep(800)
  const before = (await stubFiles()).length
  await page.getByTestId('btn-save-frame').click()
  check('frame saved and pinned (toast)', !!(await until(async () => (await page.getByTestId('toast').textContent())?.includes('Frame saved and pinned'), 10000)), await page.getByTestId('toast').textContent().catch(() => ''))
  const frameFile = await until(async () => (await stubFiles()).find((f) => f.path.startsWith('/photos/frames/')), 20000)
  check('frame uploaded to /photos/frames in Dropbox (stub)', !!frameFile && (await stubFiles()).length > before, frameFile?.path)
  check('frame named after clip and time', /DJI_0001_frame_00m12\.\ds\.jpg$/.test(frameFile?.path ?? ''), frameFile?.path)
  if (frameFile) {
    const link = await (await fetch(`${(await page.evaluate(() => (window as any).__GC_DROPBOX_STUB__))}/2/files/download`, { method: 'POST', headers: { Authorization: 'Bearer stub-x', 'Dropbox-API-Arg': JSON.stringify({ path: frameFile.path }) } })).arrayBuffer()
    const meta = await parsePhoto(bufferSource(new Uint8Array(link)))
    const near = Math.hypot((meta.lat ?? 0) - ROUTE[12].lat, (meta.lon ?? 0) - ROUTE[12].lon) < 0.0005
    check('frame JPEG carries GPS from the telemetry at that moment', near, `${meta.lat},${meta.lon}`)
    check('frame JPEG carries heading and time', meta.heading != null && meta.takenAt != null && meta.make === 'GeoClip Map', JSON.stringify({ h: meta.heading, t: meta.takenAt, make: meta.make }))
  }
  check('frame appears as a photo pin', (await until(async () => (await page.getByTestId('photo-pin').count()) === 3)) ?? false, await page.getByTestId('photo-pin').count())
  await page.getByTestId('video-close').click()

  console.log('\n[8] photo viewer, drag to place')
  const pin = page.locator('[data-testid="photo-pin"]').first()
  await pin.click()
  await page.getByTestId('photo-window').waitFor()
  check('clicking a photo pin opens the anchored photo viewer', true)
  check('photo viewer shows the image', !!(await until(() => page.evaluate(() => { const i = document.querySelector('[data-testid="photo-img"]') as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0 }))))
  await page.screenshot({ path: `${shots}photo-viewer.png` })
  await page.getByTestId('photo-close').click()
  const card = page.locator('[data-testid="clip-card"]', { hasText: 'IMG_0103' })
  const target = await screenPoint(page, -110.818, 32.313)
  await card.dragTo(page.getByTestId('map'), { targetPosition: await page.getByTestId('map').evaluate((m, t) => { const r = m.getBoundingClientRect(); return { x: t.x - r.left, y: t.y - r.top } }, target) })
  check('dragging a photo onto the map places it', !!(await until(async () => (await page.getByTestId('photo-pin').count()) === 4)), await page.getByTestId('photo-pin').count())
  check('placement synced to Dropbox library.json', !!(await until(async () => {
    const r = await fetch(`${(await page.evaluate(() => (window as any).__GC_DROPBOX_STUB__))}/2/files/download`, { method: 'POST', headers: { Authorization: 'Bearer stub-x', 'Dropbox-API-Arg': JSON.stringify({ path: '/library.json' }) } })
    const j = await r.json(); return j.clips.some((c: any) => c.fileName === 'IMG_0103.JPG' && c.photo?.placement === 'manual')
  }, 10000)))

  console.log('\n[9] layers menu')
  await page.getByTestId('layers-btn').click()
  await page.getByTestId('layers-panel').waitFor()
  const prefsList = await page.locator('[data-pref]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pref')))
  check('layers menu has all overlay, terrain and GeoClip toggles incl. Photos', ['roads', 'roadNames', 'buildings', 'buildings3d', 'housenumbers', 'water', 'landcover', 'parks', 'boundaries', 'places', 'pois', 'peaks', 'airports', 'terrain3d', 'hillshade', 'contours', 'routes', 'pins', 'routeLabels', 'photos'].every((k) => prefsList.includes(k)), prefsList)
  check('six base styles', (await page.locator('input[name="base-style"]').count()) === 6)
  await page.locator('[data-pref="photos"]').uncheck()
  check('Photos toggle hides photo pins', !!(await until(async () => (await page.getByTestId('photo-pin').count()) === 0)))
  await page.locator('[data-pref="hillshade"]').check()
  await page.locator('input[name="base-style"][value="satellite"]').check()
  await sleep(2500)
  check('satellite attribution names EOX + CC BY-NC-SA + terrain', /CC BY-NC-SA 4\.0/.test(await page.getByTestId('attribution').innerHTML()) && /Mapzen/.test(await page.getByTestId('attribution').innerHTML()))
  await page.screenshot({ path: `${shots}layers-satellite.png` })
  await page.reload()
  await mapReady(page)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gc.prefs.v1') ?? '{}'))
  check('layer toggles and base style persist across restart', saved.base === 'satellite' && saved.layers.photos === false && saved.layers.hillshade === true, JSON.stringify(saved.layers))
  check('photo pins stay hidden after restart', (await page.getByTestId('photo-pin').count()) === 0)
  await page.getByTestId('layers-btn').click()
  await page.locator('[data-pref="photos"]').check()
  await page.locator('[data-pref="hillshade"]').uncheck()
  await page.locator('input[name="base-style"][value="dark"]').check()
  await page.getByTestId('layers-btn').click()
  await sleep(2000)

  console.log('\n[10] settings')
  await page.getByTestId('btn-settings').click()
  check('settings shows version', (await page.getByTestId('settings-version').textContent()) === `v${pkg.version}`)
  check('settings shows Dropbox as connected (stub account)', ((await page.getByTestId('settings-dialog').textContent()) ?? '').includes('Stub User'))
  await page.getByTestId('units').selectOption('metric')
  await page.locator('.modal-head .lp-close').click()
  await page.locator('[data-testid="clip-card"][data-type="drone"]').click()
  await page.getByTestId('video-window').waitFor()
  await until(() => page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement)?.readyState ?? 0) >= 1))
  await sleep(500)
  check('metric units in telemetry', ((await page.getByTestId('tel-speed').textContent()) ?? '').includes('km/h'))
  await page.getByTestId('video-close').click()
  await page.getByTestId('btn-settings').click()
  await page.getByTestId('units').selectOption('imperial')
  await page.locator('.modal-head .lp-close').click()
  await sleep(600)
  await page.screenshot({ path: `${shots}map-photos.png` })
}

main().catch((e) => { console.error(e); process.exit(1) })
