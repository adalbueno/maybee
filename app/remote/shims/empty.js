// Node modules the hosted page cannot use (processes, sockets, the OS). Anything that reaches them fails plainly.
const no = name => () => { throw new Error(`${name} is not available in the hosted app`) }
export const spawn = no('spawn'), execFile = no('execFile'), execSync = no('execSync'), spawnSync = no('spawnSync')
export const homedir = () => '/', tmpdir = () => '/tmp', platform = () => 'browser'
export const createServer = no('createServer'), connect = no('connect')
export const gunzipSync = no('gunzipSync'), inflateRawSync = no('inflateRawSync'), deflateRawSync = no('deflateRawSync')
export default { spawn, execFile, execSync, spawnSync, homedir, tmpdir, platform, createServer, connect, gunzipSync, inflateRawSync, deflateRawSync }
