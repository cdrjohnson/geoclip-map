/** Random-access byte reader so parsers work on browser Files, Node buffers and desktop file paths alike. */
export interface ByteSource {
  size: number
  name: string
  read(offset: number, length: number): Promise<Uint8Array>
}

export function bufferSource(buf: Uint8Array, name = 'buffer'): ByteSource {
  return {
    size: buf.byteLength,
    name,
    async read(offset, length) {
      return buf.subarray(Math.max(0, offset), Math.min(buf.byteLength, offset + length))
    },
  }
}

export function fileSource(file: Blob & { name?: string }): ByteSource {
  return {
    size: file.size,
    name: file.name ?? 'file',
    async read(offset, length) {
      const end = Math.min(file.size, offset + length)
      if (offset >= end) return new Uint8Array(0)
      return new Uint8Array(await file.slice(offset, end).arrayBuffer())
    },
  }
}

export async function readText(src: ByteSource, max = 64 * 1024 * 1024): Promise<string> {
  const bytes = await src.read(0, Math.min(src.size, max))
  return new TextDecoder('utf-8').decode(bytes)
}

export const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
export const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1]
export const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3])
export function u64(b: Uint8Array, o: number): number {
  return u32(b, o) * 4294967296 + u32(b, o + 4)
}
