// Hook + handles that make a floating window movable (title bar), resizable (8 aspect-locked handles) and
// remembered (size/position per window kind). Double-click the title bar toggles the user's size and the default.
import { useCallback, useEffect, useRef, useState } from 'react'
import { DIRS, loadWinPrefs, moveRect, resizeRect, resolveRect, saveWinPrefs, toggleDefault, type Dir, type Rect, type Size, type Spec, type WinKind, type WinState } from './windowGeom'

const listeners = new Set<() => void>()
let cache = loadWinPrefs()
function update(kind: WinKind, s: WinState) { cache = { ...cache, [kind]: s }; saveWinPrefs(cache); listeners.forEach((l) => l()) }

export function useWinState(kind: WinKind): [WinState | undefined, (s: WinState) => void] {
  const [, force] = useState(0)
  useEffect(() => { const l = () => force((n) => n + 1); listeners.add(l); return () => { listeners.delete(l) } }, [])
  return [cache[kind], (s) => update(kind, s)]
}

interface Opts {
  kind: WinKind
  stage: Size
  spec: Spec
  defaultW: number
  /** automatic placement for a w×h window (anchored to the route / pin, or a fixed corner) */
  auto: (w: number, h: number) => { left: number; top: number }
  /** the window cannot move (only resize), e.g. the picture-in-picture map pinned to a corner */
  fixedPosition?: boolean
}
export function useFloating(o: Opts) {
  const [state, setState] = useWinState(o.kind)
  const [live, setLive] = useState<Rect | null>(null)
  const rect = live ?? resolveRect(state, o.defaultW, o.auto, o.spec, o.stage)
  const ref = useRef({ rect, o, state }); ref.current = { rect, o, state }

  const begin = useCallback((e: React.PointerEvent, mode: 'move' | Dir) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    const start = ref.current.rect, sx = e.clientX, sy = e.clientY
    let cur = start
    const move = (m: PointerEvent) => {
      const { o } = ref.current
      cur = mode === 'move' ? moveRect(start, m.clientX - sx, m.clientY - sy, o.stage) : resizeRect(start, mode, m.clientX - sx, m.clientY - sy, o.spec, o.stage)
      if (o.fixedPosition) { const a = o.auto(cur.w, cur.h); cur = { ...cur, left: a.left, top: a.top } }
      setLive(cur)
    }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up)
      const { o, state } = ref.current
      setLive(null)
      if (cur === start) return
      setState({ ...state, useDefault: false, user: o.fixedPosition ? { w: cur.w } : { w: cur.w, left: cur.left, top: cur.top } })
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const titleProps = {
    onPointerDown: (e: React.PointerEvent) => { if (o.fixedPosition || (e.target as HTMLElement).closest('button, input, select, a')) return; begin(e, 'move') },
    onDoubleClick: (e: React.MouseEvent) => { if ((e.target as HTMLElement).closest('button, input, select, a')) return; setState(toggleDefault(ref.current.state ?? {})) },
  }
  const isUser = !!state?.user && !state.useDefault
  return { rect, titleProps, begin, isUser, dragging: !!live }
}

/** Invisible edge/corner grips. `dirs` limits which ones exist (e.g. only the free sides of a docked panel). */
export function ResizeHandles({ begin, dirs = DIRS, testid, onDoubleClick }: { begin: (e: React.PointerEvent, d: Dir) => void; dirs?: Dir[]; testid: string; onDoubleClick?: (e: React.MouseEvent) => void }) {
  return (
    <>
      {dirs.map((d) => <div key={d} className={`rz rz-${d}`} data-testid={`${testid}-resize-${d}`} onPointerDown={(e) => begin(e, d)} onDoubleClick={onDoubleClick} title={onDoubleClick ? 'Drag to resize · double-click: default size' : undefined} aria-hidden="true" />)}
    </>
  )
}
