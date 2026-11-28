// node:fs for the hosted page, on top of the in-memory workspace (../vfs.js).
import * as v from '../vfs.js'
import promises from './fs-promises.js'
export const { existsSync, statSync, lstatSync, readdirSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, unlinkSync, rmSync, renameSync, copyFileSync, accessSync } = v
export const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 }
export { promises }
const unsupported = name => () => { throw new Error(`${name} is not available in the hosted app`) }
export const watch = () => ({ close() {} })
export const createReadStream = unsupported('createReadStream')
export const createWriteStream = unsupported('createWriteStream')
export default { existsSync, statSync, lstatSync, readdirSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, unlinkSync, rmSync, renameSync, copyFileSync, accessSync, constants, promises, watch, createReadStream, createWriteStream }
