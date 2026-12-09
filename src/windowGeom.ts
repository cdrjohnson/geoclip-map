// Geometry for the floating video/photo windows and the picture-in-picture map: aspect-locked resizing from any
// edge or corner, min/max sizes, keeping windows inside the map, and the remembered size/position (localStorage).
export type Dir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
export const DIRS: Dir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
export interface Rect { left: number; top: number; w: number; h: number }
export interface Size { w: number; h: number }
/** ratio = media height / width; chrome = fixed height of title bar and controls around the media. */
export interface Spec { ratio: number; chrome: number; minW: number; maxW: number }
export const MARGIN = 8

export const heightFor = (w: number, s: Spec) => Math.round(w * s.ratio + s.chrome)
/** Largest width that still fits the stage (both directions) and the spec's max. */
export function maxWidth(s: Spec, stage: Size, margin = MARGIN) {
  return Math.max(0, Math.min(s.maxW, stage.w - 2 * margin, (stage.h - 2 * margin - s.chrome) / s.ratio))
}
export function clampWidth(w: number, s: Spec, stage: Size, margin = MARGIN) {
  const hi = maxWidth(s, stage, margin)
  const lo = Math.min(s.minW, hi)
  return Math.round(Math.max(lo, Math.min(hi, w)))
}
/** Keep a rectangle inside the stage (with a margin); a window larger than the stage sticks to the top-left. */
export function clampRect(r: Rect, stage: Size, margin = MARGIN): Rect {
  const left = Math.max(margin, Math.min(stage.w - r.w - margin, r.left))
  const top = Math.max(margin, Math.min(stage.h - r.h - margin, r.top))
  return { ...r, left: Math.round(left), top: Math.round(top) }
}
/** Size a window to width w (clamped), keeping its aspect ratio, then keep it inside the stage. */
export function sized(r: Pick<Rect, 'left' | 'top'>, w: number, s: Spec, stage: Size): Rect {
  const cw = clampWidth(w, s, stage)
  return clampRect({ left: r.left, top: r.top, w: cw, h: heightFor(cw, s) }, stage)
}

/**
 * Resize by dragging handle `dir` by (dx, dy) from the start rectangle. The aspect ratio is kept: edges change the
 * width (e/w) or the media height (n/s); corners follow whichever direction moved more. The opposite edge or corner
 * stays put; for a single edge the window grows symmetrically along the other axis.
 */
export function resizeRect(r: Rect, dir: Dir, dx: number, dy: number, s: Spec, stage: Size): Rect {
  const fromX = dir.includes('e') ? r.w + dx : dir.includes('w') ? r.w - dx : null
  const fromY = dir.includes('s') ? (r.h + dy - s.chrome) / s.ratio : dir.includes('n') ? (r.h - dy - s.chrome) / s.ratio : null
  let w: number
  if (fromX != null && fromY != null) w = Math.abs(fromX - r.w) >= Math.abs(fromY - r.w) ? fromX : fromY
  else w = (fromX ?? fromY)!
  // the edge or corner opposite the handle stays put, so the window may only grow into the room on the dragged side
  const m = MARGIN
  const roomW = dir.includes('w') ? r.left + r.w - m : dir.includes('e') ? stage.w - m - r.left : stage.w - 2 * m
  const roomH = dir.includes('n') ? r.top + r.h - m : dir.includes('s') ? stage.h - m - r.top : stage.h - 2 * m
  const room = Math.min(roomW, (roomH - s.chrome) / s.ratio)
  w = clampWidth(Math.min(w, Math.max(room, Math.min(r.w, s.minW))), s, stage)
  const h = heightFor(w, s)
  const left = dir.includes('w') ? r.left + r.w - w : dir === 'n' || dir === 's' ? r.left + (r.w - w) / 2 : r.left
  const top = dir.includes('n') ? r.top + r.h - h : dir === 'e' || dir === 'w' ? r.top + (r.h - h) / 2 : r.top
  return clampRect({ left, top, w, h }, stage)
}
export function moveRect(r: Rect, dx: number, dy: number, stage: Size): Rect {
  return clampRect({ ...r, left: r.left + dx, top: r.top + dy }, stage)
}

// ---------- remembered geometry ----------
export type WinKind = 'video' | 'photo' | 'pip'
/** user: the size (and position) the user chose; useDefault: showing the default size/placement right now. */
export interface WinState { user?: { w: number; left?: number; top?: number }; useDefault?: boolean }
export type WinPrefs = Partial<Record<WinKind, WinState>>
export const WIN_KEY = 'gc.windows.v1'
type Store = Pick<Storage, 'getItem' | 'setItem'>
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
export function loadWinPrefs(store: Store | undefined = globalThis.localStorage): WinPrefs {
  let raw: any
  try { raw = JSON.parse(store?.getItem(WIN_KEY) ?? 'null') } catch { raw = null }
  const out: WinPrefs = {}
  if (!raw || typeof raw !== 'object') return out
  for (const k of ['video', 'photo', 'pip'] as WinKind[]) {
    const v = raw[k]
    if (!v || typeof v !== 'object') continue
    const w = num(v.user?.w)
    out[k] = { useDefault: !!v.useDefault, user: w ? { w, left: num(v.user.left), top: num(v.user.top) } : undefined }
  }
  return out
}
export function saveWinPrefs(p: WinPrefs, store: Store | undefined = globalThis.localStorage) {
  try { store?.setItem(WIN_KEY, JSON.stringify(p)) } catch { /* storage unavailable */ }
}
/** Double-click on the title bar: switch between the user's size/position and the default (no-op without a user size). */
export function toggleDefault(s: WinState): WinState {
  if (!s.user) return { ...s, useDefault: false }
  return { ...s, useDefault: !s.useDefault }
}
/**
 * The rectangle to show: the user's size/position when set (and not toggled to default), else the default size at
 * the automatic placement. Always clamped to the stage and the spec's limits.
 */
export function resolveRect(state: WinState | undefined, defaultW: number, auto: (w: number, h: number) => { left: number; top: number }, s: Spec, stage: Size): Rect {
  const useUser = !!state?.user && !state.useDefault
  const w = clampWidth(useUser ? state!.user!.w : defaultW, s, stage)
  const h = heightFor(w, s)
  const a = auto(w, h)
  const left = useUser && state!.user!.left != null ? state!.user!.left! : a.left
  const top = useUser && state!.user!.top != null ? state!.user!.top! : a.top
  return clampRect({ left, top, w, h }, stage)
}
