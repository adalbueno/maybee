// node:fs/promises for the hosted page, on top of the in-memory workspace (../vfs.js).
import * as v from '../vfs.js'
const wrap = fn => async (...a) => fn(...a)
export const stat = wrap(v.statSync)
export const lstat = wrap(v.statSync)
export const readdir = wrap(v.readdirSync)
export const writeFile = wrap(v.writeFileSync)
export const appendFile = wrap(v.appendFileSync)
export const mkdir = wrap(v.mkdirSync)
export const rename = async (a, b) => { await v.loadIntoMemory(a); return v.renameSync(a, b) }
export const unlink = wrap(v.unlinkSync)
export const rm = wrap(v.rmSync)
export const copyFile = async (a, b) => { await v.loadIntoMemory(a); return v.copyFileSync(a, b) }
export const access = wrap(v.accessSync)
export async function readFile(p, enc) {
  try { return v.readFileSync(p, enc) } catch (e) {
    if (e.code !== 'EIO') throw e
    const bytes = await v.readBytes(p)
    const encoding = typeof enc === 'string' ? enc : enc && enc.encoding
    return encoding ? new TextDecoder().decode(bytes) : bytes
  }
}
const api = { stat, lstat, readdir, writeFile, appendFile, mkdir, rename, unlink, rm, copyFile, access, readFile }
export default api
