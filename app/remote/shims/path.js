// node:path (POSIX) for the hosted page: the workspace lives at /ws in memory.
const normParts = (p, abs) => {
  const out = []
  for (const s of p.split('/')) {
    if (!s || s === '.') continue
    if (s === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..') } else out.push(s)
  }
  return out
}
export const sep = '/'
export const delimiter = ':'
export function normalize(p) { const abs = p.startsWith('/'); const r = normParts(p, abs).join('/'); return (abs ? '/' : '') + r || (abs ? '/' : '.') }
export function join(...a) { return normalize(a.filter(x => x !== '').join('/') || '.') }
export function resolve(...a) {
  let p = ''
  for (let i = a.length - 1; i >= 0 && !p.startsWith('/'); i--) p = a[i] + (p ? '/' + p : '')
  if (!p.startsWith('/')) p = '/' + p
  return '/' + normParts(p, true).join('/')
}
export function isAbsolute(p) { return String(p).startsWith('/') }
export function dirname(p) { const n = normalize(p); const i = n.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : n.slice(0, i) }
export function basename(p, ext) { const n = String(p).replace(/\/+$/, ''); let b = n.slice(n.lastIndexOf('/') + 1); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b }
export function extname(p) { const b = basename(p); const i = b.lastIndexOf('.'); return i <= 0 ? '' : b.slice(i) }
export function relative(from, to) {
  const a = normParts(resolve(from), true), b = normParts(resolve(to), true)
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/')
}
export function parse(p) { const b = basename(p), e = extname(p); return { root: isAbsolute(p) ? '/' : '', dir: dirname(p), base: b, ext: e, name: e ? b.slice(0, -e.length) : b } }
export function format(o) { return (o.dir ? o.dir + '/' : '') + (o.base || (o.name || '') + (o.ext || '')) }
const path = { sep, delimiter, normalize, join, resolve, isAbsolute, dirname, basename, extname, relative, parse, format }
path.posix = path
export const posix = path
export default path
