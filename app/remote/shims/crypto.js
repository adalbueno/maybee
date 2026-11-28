// node:crypto for the hosted page: random ids and a stable (not secure) hash for file names.
export const randomUUID = () => globalThis.crypto.randomUUID()
export const randomBytes = n => { const b = new Uint8Array(n); globalThis.crypto.getRandomValues(b); return { toString: () => [...b].map(x => x.toString(16).padStart(2, '0')).join('') } }
export function createHash() {
  let data = ''
  return {
    update(s) { data += String(s); return this },
    digest() {
      // two 32-bit FNV-1a passes, enough to name snapshot files apart
      let h1 = 0x811c9dc5, h2 = 0x01000193
      for (let i = 0; i < data.length; i++) { const c = data.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519) }
      return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
    },
  }
}
export default { randomUUID, randomBytes, createHash }
