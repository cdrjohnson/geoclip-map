// Render docs/USER_GUIDE.md to docs/USER_GUIDE.pdf with headless Chrome (playwright-core). Run: npm run docs:pdf
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { marked } from 'marked'
import { chromium } from 'playwright-core'

const docs = new URL('../docs/', import.meta.url)
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const md = readFileSync(new URL('USER_GUIDE.md', docs), 'utf8')
const body = marked.parse(md.replace(/\(DROPBOX_SETUP\.md\)/g, '(https://github.com/cdrjohnson/geoclip-map/blob/main/docs/DROPBOX_SETUP.md)'))
const html = `<!doctype html><html><head><meta charset="utf-8"><title>GeoClip Map — User Guide</title><style>
@page { size: A4; margin: 16mm 15mm 18mm; }
body { font: 10.5pt/1.5 "Segoe UI", "Noto Sans", Inter, Arial, sans-serif; color: #1d2230; }
h1 { font-size: 22pt; color: #3f3dbc; margin: 0 0 4pt; }
h2 { font-size: 14pt; color: #3f3dbc; border-bottom: 1px solid #d9dcea; padding-bottom: 3pt; margin-top: 18pt; break-after: avoid; }
h3 { font-size: 11.5pt; break-after: avoid; }
img { max-width: 100%; border: 1px solid #c9cde0; border-radius: 6px; margin: 6pt 0; break-inside: avoid; }
p:has(img) { break-inside: avoid; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0; font-size: 9.5pt; break-inside: avoid; }
th, td { border: 1px solid #d9dcea; padding: 4pt 6pt; text-align: left; vertical-align: top; }
th { background: #eef0fb; }
code { background: #f1f2f8; border: 1px solid #dfe2ef; border-radius: 3px; padding: 0 3px; font-size: 9pt; }
pre { background: #f1f2f8; padding: 8pt; border-radius: 6px; font-size: 9pt; }
blockquote { margin: 6pt 0; padding: 4pt 10pt; background: #fff8e6; border-left: 3px solid #f5b83d; }
a { color: #3f3dbc; }
hr { border: 0; border-top: 1px solid #d9dcea; }
</style></head><body>${body}</body></html>`
const tmp = new URL('.user-guide.html', docs)
writeFileSync(tmp, html)
const exe = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p))
const browser = await chromium.launch({ executablePath: exe, headless: true })
const page = await browser.newPage()
await page.goto(tmp.href, { waitUntil: 'load' })
await page.pdf({ path: new URL('USER_GUIDE.pdf', docs).pathname, format: 'A4', printBackground: true, displayHeaderFooter: true,
  headerTemplate: '<span></span>', footerTemplate: `<div style="font-size:8px;width:100%;text-align:center;color:#888">GeoClip Map User Guide · v${VERSION} · page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
  margin: { top: '16mm', bottom: '18mm', left: '15mm', right: '15mm' } })
await browser.close()
const { unlinkSync } = await import('node:fs'); unlinkSync(tmp)
console.log('wrote docs/USER_GUIDE.pdf')
