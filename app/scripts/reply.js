#!/usr/bin/env node
// Marks an app request as done with a short reply the app shows. Usage: node system/app/scripts/reply.js <id> "reply"
// The request lives in the active workspace (lib/requests.js); --workspace <folder> names it directly.
import { activeRoot, takeWorkspaceFlag } from '../lib/active-root.js'
import { getRequest, updateRequest } from '../lib/requests.js'
takeWorkspaceFlag()
const root = activeRoot()
const [id, ...args] = process.argv.slice(2)
// "--changed a.md b.md" at the end lists the files this request changed; the app records them with the reply.
const cut = args.indexOf('--changed')
const rest = cut < 0 ? args : args.slice(0, cut)
const changed = cut < 0 ? [] : args.slice(cut + 1).filter(Boolean)
if (!id || !getRequest(root, id)) { console.error('no request ' + id + ' in ' + root); process.exit(1) }
const fields = { status: 'done', reply: rest.join(' '), doneAt: new Date().toISOString() }
if (changed.length) fields.changed = changed
updateRequest(root, id, fields)
console.log('ok')
