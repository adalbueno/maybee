// The active workspace's folder, for the scripts the agent runs (output.js, deliverable.js).
// The same rule as the server: the project folder holds .maybee/active-workspace.json, and the workspace lives in
// workspaces/<name>/. Works from the source repo (app/ is in the project) and from an installed package
// (.maybee/package/app). MAYBEE_WORKSPACE points at a workspace folder directly, when given.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function projectRoot() {
  if (process.env.MAYBEE_PROJECT_ROOT) return path.resolve(process.env.MAYBEE_PROJECT_ROOT)
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  return path.basename(path.dirname(appDir)) === 'package' ? path.resolve(appDir, '../../..') : path.resolve(appDir, '..')
}

// `--workspace <folder>` on a script's command line names the workspace directly (a hosted page has no project folder
// around it, only the workspace the owner connected). Taken out of argv so the script's own arguments stay as they were.
export function takeWorkspaceFlag(argv = process.argv) {
  const i = argv.indexOf('--workspace')
  if (i < 0) return null
  const dir = argv[i + 1]
  argv.splice(i, 2)
  if (dir) process.env.MAYBEE_WORKSPACE = path.resolve(dir)
  return dir ? path.resolve(dir) : null
}

// `--project <folder>` names the Maybee folder (the one with workspaces/) when the scripts run from somewhere else, as with
// the hosted app: the active workspace is then read from that folder's .maybee/active-workspace.json, so a switch in the page is followed.
export function takeProjectFlag(argv = process.argv) {
  const i = argv.indexOf('--project')
  if (i < 0) return null
  const dir = argv[i + 1]
  argv.splice(i, 2)
  if (dir) process.env.MAYBEE_PROJECT_ROOT = path.resolve(dir)
  return dir ? path.resolve(dir) : null
}

export function activeRoot() {
  if (process.env.MAYBEE_WORKSPACE) return path.resolve(process.env.MAYBEE_WORKSPACE)
  const base = projectRoot()
  try {
    const name = JSON.parse(fs.readFileSync(path.join(base, '.maybee', 'active-workspace.json'), 'utf8')).name
    if (name && /^[a-z0-9][a-z0-9-]{0,48}$/.test(name) && fs.existsSync(path.join(base, 'workspaces', name))) return path.join(base, 'workspaces', name)
  } catch {}
  if (fs.existsSync(path.join(base, 'workspaces', 'default'))) return path.join(base, 'workspaces', 'default')
  return base
}
