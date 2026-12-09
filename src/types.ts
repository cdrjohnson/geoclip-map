export type ClipType = 'drone' | 'gopro' | 'dashcam' | 'phone' | 'photo'

export const CLIP_TYPES: ClipType[] = ['drone', 'gopro', 'dashcam', 'phone', 'photo']
export const VIDEO_TYPES: ClipType[] = ['drone', 'gopro', 'dashcam', 'phone']
export const TYPE_LABEL: Record<ClipType, string> = { drone: 'Drone', gopro: 'GoPro', dashcam: 'Dashcam', phone: 'Phone / GPS', photo: 'Photo' }
export const TYPE_COLOR: Record<ClipType, string> = { drone: '#22d3ee', gopro: '#f5b83d', dashcam: '#fb7185', phone: '#a78bfa', photo: '#34d399' }

/** One GPS fix on a clip's track. `t` is seconds from the start of the video (before any user offset). */
export interface TrackPoint {
  t: number
  lat: number
  lon: number
  /** metres above sea level (or relative altitude for drones when that is all we have) */
  alt?: number
  /** metres per second */
  speed?: number
  /** degrees clockwise from north */
  heading?: number
  /** absolute time of the fix, epoch ms, when the source has it */
  time?: number
}

export type TelemetrySource =
  | 'dji-srt'
  | 'gopro-gpmf'
  | 'novatek'
  | 'nmea-embedded'
  | 'gpx'
  | 'nmea'
  | 'none'

export const SOURCE_LABEL: Record<TelemetrySource, string> = {
  'dji-srt': 'DJI .SRT sidecar',
  'gopro-gpmf': 'GoPro GPS (GPMF in MP4)',
  novatek: 'Dashcam GPS (Novatek, in MP4)',
  'nmea-embedded': 'Dashcam GPS (NMEA, in MP4)',
  gpx: 'GPX track',
  nmea: 'NMEA log',
  none: 'No GPS found',
}

export interface Track {
  source: TelemetrySource
  points: TrackPoint[]
  /** true when point times are absolute (GPX / NMEA sidecars) and were mapped onto the video timeline */
  absolute?: boolean
}

/** Where a photo pin's position came from. */
export type PhotoPlacement = 'exif' | 'gpx-match' | 'manual' | 'frame' | 'none'
export const PLACEMENT_LABEL: Record<PhotoPlacement, string> = {
  exif: 'GPS in photo (EXIF)',
  'gpx-match': 'Matched to a GPX/NMEA track by time',
  manual: 'Placed by hand on the map',
  frame: 'Saved from a video frame',
  none: 'Not placed yet',
}

export interface PhotoInfo {
  lat?: number
  lon?: number
  alt?: number
  heading?: number
  placement: PhotoPlacement
  width?: number
  height?: number
  make?: string
  model?: string
  /** 'jpeg' plays directly; HEIC/DNG are shown through a JPEG preview */
  format: 'jpeg' | 'heic' | 'tiff' | 'unknown'
  /** frames saved from a clip */
  fromClipId?: string
  fromVideoTime?: number
}

/** A library item: a video clip (type drone/gopro/dashcam/phone) or a single photo (type 'photo'). */
export interface Clip {
  id: string
  title: string
  type: ClipType
  fileName: string
  size: number
  /** seconds */
  duration: number
  /** epoch ms when recording started (best guess) */
  recordedAt: number
  addedAt: number
  /** user alignment: track is shifted by this many seconds relative to the video */
  offsetSec: number
  source: TelemetrySource
  /** cached summary for the library list */
  distanceM: number
  bbox?: [number, number, number, number]
  /** Dropbox path of the video inside the app folder, once uploaded */
  dropboxPath?: string
  dropboxTrackPath?: string
  /** local path of the original (desktop) — used for playback until/unless it moves */
  localPath?: string
  /** local cached copy (desktop) */
  cachePath?: string
  /** small JPEG data URL */
  thumb?: string
  uploadState?: 'pending' | 'uploading' | 'done' | 'error' | 'local-only'
  uploadError?: string
  /** set for type 'photo' */
  photo?: PhotoInfo
  /** epoch ms of the last local edit (library merge) */
  updatedAt?: number
  /** library folder (path under /folders, '' = top level) for items not uploaded yet; uploaded items use dropboxPath */
  folder?: string
}

export const isPhoto = (c: Pick<Clip, 'type'>) => c.type === 'photo'
