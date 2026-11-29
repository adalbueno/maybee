// Opens the system's file manager: on a folder, that folder; on a file, its folder with the file selected where the
// system can (Finder, Explorer, and on Linux any file manager that speaks org.freedesktop.FileManager1).
// Used by the local server (/api/reveal) and by the listener, which does it for the hosted app (it knows where the folder is).
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export async function revealInFolder(abs, isDir) {
  const run = (cmd, args) => new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); resolve(child) })
  })
  if (process.platform === 'darwin') return run('open', isDir ? [abs] : ['-R', abs])
  if (process.platform === 'win32') return run('explorer.exe', isDir ? [abs] : [`/select,${abs}`])
  if (!isDir) {
    // wait for gdbus to answer: when no file manager owns the name it fails, and the folder opens instead
    const ok = await new Promise(resolve => {
      const uri = pathToFileURL(abs).href
      const child = spawn('gdbus', ['call', '--session', '--dest', 'org.freedesktop.FileManager1', '--object-path', '/org/freedesktop/FileManager1',
        '--method', 'org.freedesktop.FileManager1.ShowItems', `['${uri.replace(/'/g, '%27')}']`, ''], { stdio: 'ignore' })
      const timer = setTimeout(() => { child.kill(); resolve(false) }, 4000)
      child.once('error', () => { clearTimeout(timer); resolve(false) })
      child.once('exit', code => { clearTimeout(timer); resolve(code === 0) })
    })
    if (ok) return
  }
  return run('xdg-open', [isDir ? abs : path.dirname(abs)])
}
