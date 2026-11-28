export const Logo = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
    <rect x="16" y="16" width="480" height="480" rx="108" fill="#818cf8" />
    <path d="M96 360 C 170 300, 200 390, 270 320 S 380 200, 420 150" fill="none" stroke="#22d3ee" strokeWidth="26" strokeLinecap="round" />
    <circle cx="256" cy="200" r="98" fill="#0f1117" />
    <path d="M256 128 L310 252 L256 222 L202 252 Z" fill="#f5b83d" stroke="#fff" strokeWidth="12" strokeLinejoin="round" />
  </svg>
)
export const DropboxGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="#3d9ae8" d="M7 3l5 3.2L7 9.4 2 6.2 7 3zm10 0l5 3.2-5 3.2-5-3.2L17 3zM7 14.8l5 3.2 5-3.2 5 3.2-5 3.2-5-3.2-5 3.2-5-3.2 5-3.2zM2 10.6L7 13.8l5-3.2-5-3.2-5 3.2zm15 0l-5 3.2 5 3.2 5-3.2-5-3.2z" /></svg>
)
export const SwapIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="12" height="9" rx="1.5" /><rect x="11" y="12" width="10" height="8" rx="1.5" /><path d="M18 4h1a2 2 0 0 1 2 2v2M6 20H5a2 2 0 0 1-2-2v-2" />
  </svg>
)
export const CameraIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 4l-1.6 2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.4L15 4H9zm3 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" /></svg>
)
export const PlayIcon = () => <svg width="14" height="14" viewBox="0 0 14 14"><path fill="currentColor" d="M3 2.2v9.6L12 7z" /></svg>
export const PauseIcon = () => <svg width="14" height="14" viewBox="0 0 14 14"><path fill="currentColor" d="M3 2h3v10H3zm5 0h3v10H8z" /></svg>
export const LayersIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 12l9 5 9-5" /><path d="M3 16l9 5 9-5" /></svg>
)
export const SearchIcon = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.2-3.2" /></svg>
export const GearIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
)
