#!/usr/bin/env node
// Gets any folder ready for Maybee and its listener, creating only what is missing, never overwriting a file:
//   - workspaces/default, the same starting workspace the page installs, when the folder has no workspace yet;
//   - .maybee/ and the open workspace (.maybee/active-workspace.json);
//   - the listener's scripts in .maybee/agent/, the same ones the page installs (the page refreshes them when it opens the folder).
// What it needs comes from the site's agent.json (or --from, a URL or a file of it).
//   node setup-folder.mjs <folder> [--from <url or file of agent.json>]
// Prints READY <folder>, with what it created; HAD FILES when the folder already had other things in it before; or FAILED
// with the reason (exit code 1).
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const fromAt = args.indexOf('--from')
const from = fromAt >= 0 ? args.splice(fromAt, 2)[1] : 'https://my.heymaybee.com/agent.json'
const root = path.resolve(args[0] || '.')
const fail = why => { console.log(`FAILED: ${why}`); process.exit(1) }

let bundle = null
async function getBundle() {
  if (bundle) return bundle
  try {
    const text = /^https?:/.test(from) ? await (await fetch(from)).text() : fs.readFileSync(from, 'utf8')
    bundle = JSON.parse(text)
  } catch (e) { fail(`could not get Maybee's files from ${from} (${e.message})`) }
  if (!bundle || !bundle.files || !bundle.files['listen.js']) fail(`${from} has no listener scripts`)
  return bundle
}
const writeNew = (file, data) => {
  if (fs.existsSync(file)) return
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}

try { fs.mkdirSync(root, { recursive: true }) } catch (e) { fail(`cannot use ${root} (${e.message})`) }
const done = []
const listWorkspaces = () => {
  try { return fs.readdirSync(path.join(root, 'workspaces'), { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name) } catch { return [] }
}

// no workspace yet: the folder becomes a Maybee folder, next to whatever it already holds
let workspaces = listWorkspaces()
let hadFiles = false
if (!workspaces.length) {
  hadFiles = fs.readdirSync(root).some(n => n !== '.maybee' && n !== 'workspaces' && !n.startsWith('.'))
  const { workspace } = await getBundle()
  if (!workspace || !Object.keys(workspace).length) fail(`${from} has no starting workspace`)
  const target = path.join(root, 'workspaces', 'default')
  for (const [rel, item] of Object.entries(workspace)) {
    const file = path.join(target, ...rel.split('/'))
    if (!file.startsWith(target + path.sep)) continue
    writeNew(file, item.base64 != null ? Buffer.from(item.base64, 'base64') : item.text)
  }
  workspaces = listWorkspaces()
  done.push('workspaces/default')
}

// the open workspace: keep the one named if it still exists, otherwise default, otherwise the first one
const dotMaybee = path.join(root, '.maybee')
fs.mkdirSync(dotMaybee, { recursive: true })
const activeFile = path.join(dotMaybee, 'active-workspace.json')
let active = null
try { active = JSON.parse(fs.readFileSync(activeFile, 'utf8')).name } catch {}
if (!active || !workspaces.includes(active)) {
  active = workspaces.includes('default') ? 'default' : workspaces.sort()[0]
  fs.writeFileSync(activeFile, JSON.stringify({ name: active }, null, 2))
  done.push(`open workspace: ${active}`)
}

// the listener's scripts; no version.json, so the page writes its own full set the next time it opens the folder
const agentDir = path.join(dotMaybee, 'agent')
if (!fs.existsSync(path.join(agentDir, 'listen.js'))) {
  const { files } = await getBundle()
  for (const [name, code] of Object.entries(files)) writeNew(path.join(agentDir, path.basename(name)), code)
  writeNew(path.join(agentDir, 'package.json'), JSON.stringify({ type: 'module', private: true, description: 'Written by the Maybee app. Do not edit.' }, null, 2))
  done.push('listener scripts in .maybee/agent/')
}

if (hadFiles) console.log(`HAD FILES: ${root} already had other things in it; Maybee was set up next to them and none of them changed`)
console.log(`READY ${root}${done.length ? ` (created ${done.join(', ')})` : ''}`)
