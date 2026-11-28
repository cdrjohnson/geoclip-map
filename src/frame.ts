// "Save frame": grab the current video frame as a JPEG stamped with GPS / heading / time from the telemetry at that moment.
import { writeJpegExif } from './telemetry/exif'
import type { Position } from './sync'

export interface FrameFix { pos: Position | null; time?: number; description?: string }

export async function captureFrameJpeg(video: HTMLVideoElement, fix: FrameFix, quality = 0.92): Promise<{ blob: Blob; thumb: string; width: number; height: number }> {
  const w = video.videoWidth, h = video.videoHeight
  if (!w || !h) throw new Error('The video has no frame to save yet.')
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  c.getContext('2d')!.drawImage(video, 0, 0, w, h)
  let jpeg: Blob | null
  try { jpeg = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', quality)) } catch {
    throw new Error('This video source does not allow frame capture (cross-origin). Play the local original or a cached copy and try again.')
  }
  if (!jpeg) throw new Error('Could not encode the frame.')
  let bytes = new Uint8Array(await jpeg.arrayBuffer())
  if (fix.pos) bytes = writeJpegExif(bytes, { lat: fix.pos.lat, lon: fix.pos.lon, alt: fix.pos.alt, heading: fix.pos.heading, speed: fix.pos.speed, time: fix.time, description: fix.description }) as Uint8Array<ArrayBuffer>
  const t = document.createElement('canvas')
  const s = Math.min(1, 192 / Math.max(w, h))
  t.width = Math.round(w * s); t.height = Math.round(h * s)
  t.getContext('2d')!.drawImage(c, 0, 0, t.width, t.height)
  return { blob: new Blob([bytes as BlobPart], { type: 'image/jpeg' }), thumb: t.toDataURL('image/jpeg', 0.72), width: w, height: h }
}
