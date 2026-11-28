import { useEffect, useState } from 'react'
import type { MapEngine } from './map/engine'

/** Screen position (relative to the map container) of a geo point, kept up to date as the map moves. */
export function useAnchor(engine: MapEngine | null, lat?: number, lon?: number): { x: number; y: number } | null {
  const [pt, setPt] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!engine || lat == null || lon == null) { setPt(null); return }
    let raf = 0
    const upd = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { const p = engine.project(lon, lat); setPt({ x: p.x, y: p.y }) }) }
    upd()
    engine.map.on('move', upd); engine.map.on('resize', upd)
    return () => { cancelAnimationFrame(raf); engine.map.off('move', upd); engine.map.off('resize', upd) }
  }, [engine, lat, lon])
  return pt
}

/** Drag a floating window by its title bar; returns an offset added to its anchored position. */
export function useDragOffset(resetKey: unknown) {
  const [off, setOff] = useState({ x: 0, y: 0 })
  useEffect(() => { setOff({ x: 0, y: 0 }) }, [resetKey])
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input, select, a')) return
    const sx = e.clientX, sy = e.clientY, start = off
    const move = (m: PointerEvent) => setOff({ x: start.x + m.clientX - sx, y: start.y + m.clientY - sy })
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  return { off, onPointerDown }
}

/** Place a floating window of size w×h next to an anchor point, inside a w0×h0 container. */
export function placeNear(anchor: { x: number; y: number } | null, w: number, h: number, cw: number, ch: number, off: { x: number; y: number }) {
  let x = anchor ? anchor.x + 28 : cw - w - 24
  let y = anchor ? anchor.y - h / 2 : 80
  if (anchor && x + w > cw - 12) x = anchor.x - w - 28
  x += off.x; y += off.y
  return { left: Math.max(8, Math.min(cw - w - 8, x)), top: Math.max(8, Math.min(ch - h - 8, y)) }
}

/** Screen rectangle of a geographic bbox (w,s,e,n), kept up to date as the map moves. */
export function useScreenRect(engine: MapEngine | null, bbox?: [number, number, number, number]) {
  const [r, setR] = useState<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null)
  const key = bbox?.join(',')
  useEffect(() => {
    if (!engine || !bbox) { setR(null); return }
    let raf = 0
    const upd = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
      const a = engine.project(bbox[0], bbox[1]), b = engine.project(bbox[2], bbox[3])
      setR({ minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) })
    }) }
    upd()
    engine.map.on('move', upd); engine.map.on('resize', upd)
    return () => { cancelAnimationFrame(raf); engine.map.off('move', upd); engine.map.off('resize', upd) }
  }, [engine, key]) // eslint-disable-line react-hooks/exhaustive-deps
  return r
}

/** Put the window beside the route (right, left, below, above) so it does not cover it; fall back to the anchor. */
export function placeBeside(rect: { minX: number; minY: number; maxX: number; maxY: number } | null, anchor: { x: number; y: number } | null, w: number, h: number, cw: number, ch: number, off: { x: number; y: number }) {
  if (rect) {
    const cy = Math.max(8, Math.min(ch - h - 8, (rect.minY + rect.maxY) / 2 - h / 2))
    const cx = Math.max(8, Math.min(cw - w - 8, (rect.minX + rect.maxX) / 2 - w / 2))
    const opts = [
      { left: rect.maxX + 28, top: cy, ok: rect.maxX + 28 + w <= cw - 8 },
      { left: rect.minX - 28 - w, top: cy, ok: rect.minX - 28 - w >= 8 },
      { left: cx, top: rect.maxY + 28, ok: rect.maxY + 28 + h <= ch - 8 },
      { left: cx, top: rect.minY - 28 - h, ok: rect.minY - 28 - h >= 8 },
    ]
    const o = opts.find((x) => x.ok)
    if (o) return { left: Math.max(8, Math.min(cw - w - 8, o.left + off.x)), top: Math.max(8, Math.min(ch - h - 8, o.top + off.y)) }
  }
  return placeNear(anchor, w, h, cw, ch, off)
}
