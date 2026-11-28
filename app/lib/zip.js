// A small zip reader (stored and deflate entries) for importing a playbook. No dependency and no Node-only API: the bytes
// are read with a DataView and inflated with DecompressionStream, which Node (18+) and the browsers both have, so the
// local app and the hosted page import the same way.
// It refuses what an import never needs: encryption, zip64, too many files, too much data, and names that leave the folder.

export const ZIP_LIMITS = { files: 2000, total: 50 * 1024 * 1024 }

// Inflates raw deflate data, stopping as soon as it would pass `max` bytes.
async function inflateRaw(raw, max) {
  const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) { await reader.cancel().catch(() => {}); throw new Error('The zip is too large.') }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}

// `buf` is a Uint8Array (a Node Buffer is one). Each entry's data is a Uint8Array.
export async function readZip(buf, limits = ZIP_LIMITS) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = i => view.getUint32(i, true)
  const u16 = i => view.getUint16(i, true)
  const utf8 = new TextDecoder()
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (u32(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('That is not a zip file.')
  const count = u16(eocd + 10)
  let p = u32(eocd + 16)
  if (count === 0xffff || p === 0xffffffff) throw new Error('Zip64 archives are not supported.')
  if (count > limits.files) throw new Error('The zip has too many files.')
  const out = []
  let total = 0
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || u32(p) !== 0x02014b50) throw new Error('The zip is damaged.')
    const flags = u16(p + 8), method = u16(p + 10)
    const size = u32(p + 20), usize = u32(p + 24)
    const nlen = u16(p + 28), xlen = u16(p + 30), clen = u16(p + 32)
    const local = u32(p + 42)
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/')
    p += 46 + nlen + xlen + clen
    if (name.endsWith('/')) continue
    if (flags & 1) throw new Error('Encrypted zips are not supported.')
    if (name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.split('/').some(s => s === '..' || s === '')) throw new Error(`The zip has an unsafe path: ${name}`)
    total += usize
    if (total > limits.total) throw new Error('The zip is too large.')
    if (local + 30 > bytes.length || u32(local) !== 0x04034b50) throw new Error('The zip is damaged.')
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    const raw = bytes.subarray(start, start + size)
    let data
    if (method === 0) data = raw.slice()
    else if (method === 8) data = await inflateRaw(raw, limits.total)
    else throw new Error('The zip uses a compression this import does not support.')
    out.push({ name, data })
  }
  return out
}
