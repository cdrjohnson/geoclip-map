// Render public/favicon.svg to the PNG the Tauri icon generator uses (npx tauri icon public/icon-512.png).
import sharp from 'sharp'
const svg = new URL('../public/favicon.svg', import.meta.url)
await sharp(svg.pathname, { density: 300 }).resize(512, 512).png().toFile(new URL('../public/icon-512.png', import.meta.url).pathname)
await sharp(svg.pathname, { density: 300 }).resize(1024, 1024).png().toFile(new URL('../src-tauri/app-icon.png', import.meta.url).pathname)
console.log('icons rendered')
