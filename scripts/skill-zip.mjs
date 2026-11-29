// Packs the maybee skill (skill/bootstrap) as a zip with one folder, maybee/, ready to add to Claude or Codex.
// Usage: node scripts/skill-zip.mjs <out.zip>. No dependency: stored (uncompressed) entries, which every zip tool reads.
// The landing's Vercel build runs it on every push to main; heymaybee.com/skill downloads the result (docs/vercel.json).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'skill', 'bootstrap')
const out = path.resolve(process.argv[2] || 'maybee-skill.zip')

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

const files = []
const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(dir, e.name); e.isDirectory() ? walk(p) : files.push(p) } }
walk(SRC)

const local = [], central = []
let offset = 0
for (const file of files) {
  const name = Buffer.from('maybee/' + path.relative(SRC, file).split(path.sep).join('/'))
  const data = fs.readFileSync(file)
  const crc = crc32(data)
  const head = Buffer.alloc(30)
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(0, 8)
  head.writeUInt32LE(0x00210000, 10) // a fixed date (1980-01-01): the same files give the same zip
  head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22)
  head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28)
  local.push(head, name, data)
  const cen = Buffer.alloc(46)
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(0, 10)
  cen.writeUInt32LE(0x00210000, 12); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24)
  cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42)
  central.push(cen, name)
  offset += 30 + name.length + data.length
}
const cenSize = central.reduce((n, b) => n + b.length, 0)
const end = Buffer.alloc(22)
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
end.writeUInt32LE(cenSize, 12); end.writeUInt32LE(offset, 16)
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, Buffer.concat([...local, ...central, end]))
console.log(`Packed ${files.length} files into ${path.relative(process.cwd(), out)}`)
