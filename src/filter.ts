import { SOURCE_LABEL, TYPE_LABEL, type Clip, type ClipType } from './types'
import { inFolderView, type FolderSel } from './folders'

export type DateFilter = 'all' | '7' | '30' | '365' | `month:${number}-${number}`
export type TypeFilter = 'all' | ClipType
export interface Filters { search: string; date: DateFilter; type: TypeFilter; folder?: FolderSel }
export const DEFAULT_FILTERS: Filters = { search: '', date: 'all', type: 'all', folder: 'all' }

export function filterClips(clips: Clip[], f: Filters, now = Date.now()): Clip[] {
  const q = f.search.trim().toLowerCase()
  const words = q ? q.split(/\s+/) : []
  return clips.filter((c) => {
    if (f.type !== 'all' && c.type !== f.type) return false
    if (f.folder != null && !inFolderView(c, f.folder)) return false
    if (f.date !== 'all') {
      if (f.date.startsWith('month:')) {
        const [y, m] = f.date.slice(6).split('-').map(Number)
        const d = new Date(c.recordedAt)
        if (d.getFullYear() !== y || d.getMonth() + 1 !== m) return false
      } else if (c.recordedAt < now - Number(f.date) * 86_400_000) return false
    }
    if (words.length) {
      const hay = [c.title, c.fileName, TYPE_LABEL[c.type], c.type === 'photo' ? '' : SOURCE_LABEL[c.source], c.photo?.make, c.photo?.model, new Date(c.recordedAt).toLocaleDateString()].join(' ').toLowerCase()
      if (!words.every((w) => hay.includes(w))) return false
    }
    return true
  }).sort((a, b) => b.recordedAt - a.recordedAt)
}

/** Month options for the date filter, newest first. */
export function monthOptions(clips: Clip[]): Array<{ value: DateFilter; label: string }> {
  const seen = new Map<string, number>()
  for (const c of clips) { const d = new Date(c.recordedAt); seen.set(`${d.getFullYear()}-${d.getMonth() + 1}`, c.recordedAt) }
  return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([k, t]) => ({ value: `month:${k}` as DateFilter, label: new Date(t).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) }))
}
