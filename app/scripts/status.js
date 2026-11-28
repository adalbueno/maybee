#!/usr/bin/env node
// Tells the Maybee app what Claude is doing right now, so a routine shows "Running now" while it runs.
//   node system/app/scripts/status.js start <id>                    a request from the app: Claude starts it now
//   node system/app/scripts/status.js start --path "<note>" [title] Claude starts a routine on its own (from the chat): prints the new id
// When it's done: node system/app/scripts/reply.js <id> "short reply" (and set last_done in the note).
// The request lives in the active workspace (lib/requests.js); --workspace <folder> names it directly.
import path from 'node:path'
import { activeRoot, takeWorkspaceFlag } from '../lib/active-root.js'
import { addRequest, getRequest, updateRequest } from '../lib/requests.js'
takeWorkspaceFlag()
const root = activeRoot()
const [cmd, ...args] = process.argv.slice(2)
if (cmd !== 'start') { console.error('usage: status.js start <id> | start --path "<note>" [title]'); process.exit(1) }
const startedAt = new Date().toISOString()
let r
if (args[0] === '--path') {
  const p = args[1]
  if (!p) { console.error('missing note path'); process.exit(1) }
  r = addRequest(root, { action: 'Run routine', text: 'started by Claude from the chat', path: p, title: args[2] || path.basename(p, '.md'), status: 'working' })
  updateRequest(root, r.id, { status: 'working', startedAt })
} else {
  if (!getRequest(root, args[0])) { console.error('no request ' + args[0] + ' in ' + root); process.exit(1) }
  r = updateRequest(root, args[0], { status: 'working', startedAt })
}
console.log(r.id)
