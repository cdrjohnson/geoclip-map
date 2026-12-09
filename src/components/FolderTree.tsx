import { useEffect, useRef, useState } from 'react'
import { buildTree, canMoveFolder, childFolders, nameOf, parentOf, samePath, unfiledCount, validateName, type FolderSel, type TreeNode } from '../folders'
import type { Clip } from '../types'

export const ITEM_MIME = 'application/x-geoclip-item'
export const FOLDER_MIME = 'application/x-geoclip-folder'
const COLLAPSED_KEY = 'gc.folders.collapsed.v1'

interface Props {
  folders: string[]
  clips: Clip[]
  selected: FolderSel
  busy: string
  connected: boolean
  onSelect: (f: FolderSel) => void
  onCreate: (parent: string, name: string) => void
  onRename: (path: string, name: string) => void
  onMoveFolder: (from: string, toParent: string) => void
  onDelete: (path: string) => void
  onDropItems: (ids: string[], folder: string) => void
  onRescan: () => void
}
type Edit = { mode: 'new'; parent: string } | { mode: 'rename'; path: string } | null

const FolderGlyph = ({ open }: { open?: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    {open ? <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H7l-4 9V7z M3 19l3.5-8H23l-3.5 8z" /> : <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />}
  </svg>
)

/** Library folders: real folders in the Dropbox app folder. Drop clips/photos on a folder to move them there. */
export function FolderTree(p: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]')))
  const [edit, setEdit] = useState<Edit>(null)
  const [over, setOver] = useState<string | null>(null)
  useEffect(() => { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed])) }, [collapsed])
  const tree = buildTree(p.folders, p.clips)
  const toggle = (path: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(path.toLowerCase())) n.delete(path.toLowerCase()); else n.add(path.toLowerCase()); return n })

  const dropProps = (target: string, key: string) => ({
    onDragOver: (e: React.DragEvent) => {
      const t = e.dataTransfer.types
      if (t.includes(ITEM_MIME) || t.includes(FOLDER_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(key) }
    },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => {
      setOver(null)
      const ids = e.dataTransfer.getData(ITEM_MIME)
      const folder = e.dataTransfer.getData(FOLDER_MIME)
      if (ids) { e.preventDefault(); p.onDropItems(ids.split('\n').filter(Boolean), target) }
      else if (folder) { e.preventDefault(); if (canMoveFolder(folder, target)) p.onMoveFolder(folder, target) }
    },
  })

  const row = (n: TreeNode): JSX.Element => {
    const open = !collapsed.has(n.path.toLowerCase())
    const sel = p.selected !== 'all' && samePath(p.selected, n.path)
    const renaming = edit?.mode === 'rename' && samePath(edit.path, n.path)
    return (
      <div key={n.path} role="treeitem" aria-expanded={n.children.length ? open : undefined} aria-selected={sel}>
        <div className={`fr${sel ? ' on' : ''}${over === n.path ? ' over' : ''}`} style={{ paddingLeft: 6 + n.depth * 14 }} data-testid="folder-row" data-path={n.path}
          draggable={!renaming} onDragStart={(e) => { e.dataTransfer.setData(FOLDER_MIME, n.path); e.dataTransfer.effectAllowed = 'move' }}
          onClick={() => p.onSelect(n.path)} onDoubleClick={() => setEdit({ mode: 'rename', path: n.path })} {...dropProps(n.path, n.path)}>
          <button className={`fr-caret${n.children.length ? '' : ' none'}`} aria-label={open ? 'Collapse' : 'Expand'} data-testid="folder-caret" onClick={(e) => { e.stopPropagation(); toggle(n.path) }}>{n.children.length ? (open ? '▾' : '▸') : ''}</button>
          <FolderGlyph open={sel} />
          {renaming
            ? <NameInput initial={n.name} siblings={childFolders(p.folders, parentOf(n.path)).map(nameOf)} self={n.name} onDone={(v) => { setEdit(null); if (v != null && v !== n.name) p.onRename(n.path, v) }} />
            : <span className="fr-name" title={n.path}>{n.name}</span>}
          <span className="fr-count" data-testid="folder-count">{n.total}</span>
          {!renaming && (
            <span className="fr-acts">
              <button title="New subfolder" aria-label="New subfolder" data-testid="folder-add-sub" onClick={(e) => { e.stopPropagation(); setCollapsed((s) => { const x = new Set(s); x.delete(n.path.toLowerCase()); return x }); setEdit({ mode: 'new', parent: n.path }) }}>+</button>
              <button title="Rename" aria-label="Rename folder" data-testid="folder-rename" onClick={(e) => { e.stopPropagation(); setEdit({ mode: 'rename', path: n.path }) }}>✎</button>
              <button title="Delete folder…" aria-label="Delete folder" data-testid="folder-delete" onClick={(e) => { e.stopPropagation(); p.onDelete(n.path) }}>🗑</button>
            </span>
          )}
        </div>
        {edit?.mode === 'new' && samePath(edit.parent, n.path) && newRow(n.path, n.depth + 1)}
        {open && n.children.map(row)}
      </div>
    )
  }
  const newRow = (parent: string, depth: number) => (
    <div className="fr editing" style={{ paddingLeft: 6 + depth * 14 }}>
      <span className="fr-caret none" /><FolderGlyph />
      <NameInput initial="" siblings={childFolders(p.folders, parent).map(nameOf)} onDone={(v) => { setEdit(null); if (v) p.onCreate(parent, v) }} />
    </div>
  )

  return (
    <div className="folders" data-testid="folders">
      <div className="folders-head">
        <span className="filter-label">Folders</span>
        <span className="folders-busy" data-testid="folder-busy">{p.busy}</span>
        <button className="fh-btn" title="New folder" aria-label="New folder" data-testid="folder-new" onClick={() => setEdit({ mode: 'new', parent: '' })}>+ New</button>
        <button className="fh-btn" title={p.connected ? 'Rescan the Dropbox app folder (picks up folders and files moved in Dropbox)' : 'Connect Dropbox to rescan'} disabled={!p.connected || !!p.busy} data-testid="folder-rescan" onClick={p.onRescan}>⟳ Rescan</button>
      </div>
      <div className="folder-tree" role="tree" aria-label="Folders">
        <div className={`fr${p.selected === 'all' ? ' on' : ''}${over === '*all' ? ' over' : ''}`} data-testid="folder-all" onClick={() => p.onSelect('all')} {...dropProps('', '*all')}>
          <span className="fr-caret none" /><span className="fr-ico">◎</span><span className="fr-name">All clips</span><span className="fr-count">{p.clips.length}</span>
        </div>
        <div className={`fr${p.selected === '' ? ' on' : ''}${over === '*root' ? ' over' : ''}`} data-testid="folder-unfiled" title="Items not in any folder" onClick={() => p.onSelect('')} {...dropProps('', '*root')}>
          <span className="fr-caret none" /><span className="fr-ico">▢</span><span className="fr-name">Unfiled</span><span className="fr-count">{unfiledCount(p.clips)}</span>
        </div>
        {edit?.mode === 'new' && edit.parent === '' && newRow('', 0)}
        {tree.map(row)}
        {!tree.length && edit?.mode !== 'new' && <div className="folders-empty">No folders yet. Create one, then drag clips and photos onto it.</div>}
      </div>
    </div>
  )
}

function NameInput({ initial, siblings, self, onDone }: { initial: string; siblings: string[]; self?: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => { ref.current?.focus(); ref.current?.select() }, [])
  const err = v.trim() === (self ?? '') && self ? null : validateName(v, siblings, self)
  const finish = (val: string | null) => { if (done.current) return; done.current = true; onDone(val) }
  return (
    <span className="fr-edit" onClick={(e) => e.stopPropagation()}>
      <input ref={ref} className="field fr-input" value={v} maxLength={120} data-testid="folder-name-input" aria-label="Folder name" aria-invalid={!!err}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !err) finish(v.trim()); if (e.key === 'Escape') finish(null) }}
        onBlur={() => finish(err ? null : v.trim() || null)} />
      {err && v && <span className="fr-err" data-testid="folder-error">{err}</span>}
    </span>
  )
}

export function DeleteFolderDialog({ path, items, subfolders, connected, onCancel, onConfirm }: { path: string; items: number; subfolders: number; connected: boolean; onCancel: () => void; onConfirm: (mode: 'moveUp' | 'delete') => void }) {
  const [mode, setMode] = useState<'moveUp' | 'delete'>('moveUp')
  const parent = parentOf(path)
  const empty = !items && !subfolders
  return (
    <div className="modal-back" role="dialog" aria-label="Delete folder" data-testid="delete-folder-dialog">
      <div className="modal">
        <div className="modal-head"><h2>Delete folder “{nameOf(path)}”?</h2><button className="lp-close" onClick={onCancel} aria-label="Close">×</button></div>
        <div className="modal-body">
          <p>{empty ? 'This folder is empty.' : `It contains ${items} item${items === 1 ? '' : 's'}${subfolders ? ` and ${subfolders} subfolder${subfolders === 1 ? '' : 's'}` : ''}.`} The folder is also removed from your Dropbox app folder (<code>/folders/{path}</code>).</p>
          {!empty && (
            <div className="radio-list">
              <label className="radio-row"><input type="radio" name="dfmode" checked={mode === 'moveUp'} onChange={() => setMode('moveUp')} data-testid="delete-mode-moveup" />
                <span><b>Move the contents up</b> to {parent ? `“${nameOf(parent)}”` : 'the top level (Unfiled)'}, then delete the empty folder. Nothing is deleted.</span></label>
              <label className="radio-row"><input type="radio" name="dfmode" checked={mode === 'delete'} onChange={() => setMode('delete')} data-testid="delete-mode-delete" />
                <span><b>Delete the folder and everything in it</b>: the {items} item{items === 1 ? '' : 's'} leave{items === 1 ? 's' : ''} the library and the files go to Dropbox’s deleted files (restorable from dropbox.com for a limited time).</span></label>
            </div>
          )}
          {!connected && <div className="lp-note warn">Dropbox is not connected. Only folders created while offline (not in Dropbox yet) can be deleted until you connect.</div>}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onCancel} data-testid="delete-cancel">Cancel</button>
          <button className={`btn ${mode === 'delete' && !empty ? 'danger' : 'primary'}`} onClick={() => onConfirm(empty ? 'moveUp' : mode)} data-testid="delete-confirm">{mode === 'delete' && !empty ? 'Delete folder and contents' : 'Delete folder'}</button>
        </div>
      </div>
    </div>
  )
}
