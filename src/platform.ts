/** Runtime detection: Tauri desktop vs a plain browser (dev / tests). */
export function isDesktop(): boolean {
  if (typeof window === 'undefined') return false
  return '__TAURI_INTERNALS__' in window || '__TAURI__' in window
}
export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0'
/** "v1.1.0" as shown next to the app name. */
export const versionLabel = (v: string = APP_VERSION) => `v${v.replace(/^v/i, '')}`
