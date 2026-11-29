// Requests from the app to a Claude Code session (the "Ask Claude" buttons).
import * as channel from './requests.js'
import { ABOUT_SCOPE, BRAIN_SCOPE, BRAIN_RULES, INBOX_SCOPE, INBOX_RULES } from './prompt.js'
export { ABOUT_SCOPE, BRAIN_SCOPE, BRAIN_RULES, INBOX_SCOPE, INBOX_RULES }

// The requests live in the active workspace (lib/requests.js); the server points this at it on start and on every switch.
let root = ''
export function initInbox(workspaceRoot) { root = workspaceRoot }
export function readInbox() { return root ? channel.listRequests(root) : [] }

// A session is listening when listen.js touched the heartbeat in the last 20 seconds.
export function listening() { return !!root && channel.listening(root) }

// When a session last listened (ms since epoch), or null if none ever did.
export function lastHeard() { return root ? channel.lastHeard(root) : null }

export function addRequest({ action, text, path: p, title, workspace, about, files, hold }) {
  const req = { action: String(action || 'ask').slice(0, 60), text: String(text || '').slice(0, 2000), path: p || null, title: title || null, workspace: workspace || null }
  // waits for the app before the listener takes it (the hosted app's membership check, lib/membership.js)
  if (hold) req.hold = String(hold)
  // the note open beside a page's chat (the Inbox), so the agent knows what "this" is
  if (about && typeof about === 'string') req.about = about.slice(0, 300)
  // files the owner attached in the chat (saved in attachments/ first), as paths inside the workspace
  const att = Array.isArray(files) ? files.filter(f => typeof f === 'string' && f && !f.includes('..')).map(f => f.slice(0, 300)).slice(0, 10) : []
  if (att.length) req.files = att
  return channel.addRequest(root, req)
}
const attached = req => req.files && req.files.length ? ` (the owner attached: ${req.files.join(', ')}; read them first)` : ''
export function promptFor(req) {
  return promptText(req) + attached(req)
}
function promptText(req) {
  if (req.path === ABOUT_SCOPE) return `[From the Maybee app, Brain page] ${req.text} (${BRAIN_RULES})` // the About page is gone; an old request from it is handled like the Brain's
  if (req.path === BRAIN_SCOPE) return `[From the Maybee app, Brain page] ${req.text} (${BRAIN_RULES})`
  if (req.path === INBOX_SCOPE) return `[From the Maybee app, Inbox] ${req.text}${req.about ? ` (open beside the Inbox: ${req.about})` : ''} (${INBOX_RULES})`
  const about = req.path ? ` (about ${req.title ? '"' + req.title + '" — ' : ''}${req.path})` : ''
  return `[From the Maybee app] ${req.action}${about}${req.text ? ': ' + req.text : ''}`
}
