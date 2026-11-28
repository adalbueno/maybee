// node:url for the hosted page: lib/ only uses it to find its own folder, which here is a fixed place.
export const fileURLToPath = u => { const s = String(u); return s.startsWith('file://') ? decodeURIComponent(s.slice(7)) : '/app/lib/module.js' }
export const pathToFileURL = p => new URL('file://' + encodeURI(p))
export const URL_ = URL
export default { fileURLToPath, pathToFileURL }
