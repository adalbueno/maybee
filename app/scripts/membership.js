#!/usr/bin/env node
// Answers the app's "Verify membership" request (lib/membership.js) with what the Skool page said.
// Usage: node membership.js <id> '<the string the page script returned>'
//        node membership.js <id> --failed "what went wrong"
// The result is decided here, from the page's data, not by the agent.
import { activeRoot, takeWorkspaceFlag } from '../lib/active-root.js'
import { getRequest, updateRequest } from '../lib/requests.js'
import { classify } from '../lib/membership.js'
takeWorkspaceFlag()
const root = activeRoot()
const [id, ...args] = process.argv.slice(2)
if (!id || !getRequest(root, id)) { console.error('no request ' + id + ' in ' + root); process.exit(1) }
let result
if (args[0] === '--failed') result = { result: 'unreadable', details: args.slice(1).join(' ').slice(0, 300) || 'The agent could not check it.' }
else {
  let state = null
  try { state = JSON.parse(args.join(' ')) } catch {}
  // a browser tool can hand the string back quoted once more
  if (typeof state === 'string') { try { state = JSON.parse(state) } catch { state = null } }
  result = classify(state)
}
updateRequest(root, id, { status: 'done', membership: result, reply: result.details, doneAt: new Date().toISOString() })
console.log(result.result === 'member' ? 'ok: member' : 'ok: ' + result.result + ' (' + result.details + ')')
