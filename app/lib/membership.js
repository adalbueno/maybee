// The How I membership check of the hosted app, done by the owner's agent: Maybee is free, and connecting an agent to it
// is for How I Premium and VIP members. When an agent session connects, the app asks it to open the How I page on Skool
// in the owner's own browser (where they are logged in), run a short script that reads only the membership, and hand
// the result to membership.js. The app keeps the result per agent session in .maybee/membership.json.
// Requests sent before the check is settled wait (`hold`); a member's go to the agent, anyone else's get a fixed answer.
// It is a light check: the files are the owner's and the code is public. It keeps Maybee's agent features for members
// without a server, the same as the local app's own check.
import fs from 'node:fs'
import path from 'node:path'

export const MEMBERSHIP_ACTION = 'Verify membership'
export const MEMBERSHIP_SCOPE = '@membership'
export const SKOOL_PAGE = 'https://www.skool.com/how-i-9301/about'
export const JOIN_URL = 'https://www.skool.com/how-i-9301/about'
const ALLOWED_TIERS = ['premium', 'vip']
const STAFF_ROLE = /^(owner|admin|group-admin|group-owner)$/i
// Without a session id from the agent, a check holds this long; with one, for that session, up to a day.
export const NO_SESSION_MS = 6 * 3600 * 1000
export const SESSION_MAX_MS = 24 * 3600 * 1000
// A check nobody answered in this time counts as failed, so the owner's requests do not wait forever.
export const VERIFY_TIMEOUT_MS = 45 * 60 * 1000 // the listener waits up to 30 minutes for the owner to press the login button, then 10 for the login

// Run in the Skool page by the agent's browser tool. Skool renders the page's data into __NEXT_DATA__; only the
// membership fields leave the page, never the name, the e-mail or other groups.
export const SNIPPET = `(() => { try { const p = JSON.parse(document.getElementById('__NEXT_DATA__').textContent).props.pageProps; const s = p.self, m = s && s.member; let tier = null; try { tier = (m && m.metadata && m.metadata.mmbp && JSON.parse(m.metadata.mmbp).tier) || null } catch {} return JSON.stringify({ host: location.host, loggedIn: !!s, groupId: (p.currentGroup && p.currentGroup.id) || null, member: m ? { groupId: m.groupId || null, role: m.role || null, approvedAt: m.approvedAt || null, tier: tier ? String(tier).toLowerCase() : null } : null }) } catch (e) { return JSON.stringify({ error: String(e && e.message || e) }) } })()`

// What the snippet returned, as a result: member, not-premium, not-member, logged-out or unreadable.
export function classify(state) {
  if (!state || typeof state !== 'object' || state.error) return { result: 'unreadable', details: state && state.error ? `The page could not be read: ${state.error}` : 'The page could not be read.' }
  if (state.host && !/(^|\.)skool\.com$/i.test(state.host)) return { result: 'unreadable', details: `That page is not on Skool (${state.host}).` }
  if (!state.loggedIn) return { result: 'logged-out', details: 'The browser is not logged in to Skool.' }
  const m = state.member
  if (!(m && m.groupId && m.groupId === state.groupId && m.approvedAt)) return { result: 'not-member', details: 'This Skool account is not a member of How I.' }
  if (STAFF_ROLE.test(m.role || '')) return { result: 'member', role: m.role, details: `How I ${m.role}.` }
  if (!ALLOWED_TIERS.includes(m.tier || '')) return { result: 'not-premium', tier: m.tier || 'free', details: `This account is in How I on the ${m.tier || 'free'} plan.` }
  return { result: 'member', tier: m.tier, details: `How I ${m.tier}.` }
}

export const membershipFile = base => path.join(base, '.maybee', 'membership.json')
export function readMembership(base) { try { return JSON.parse(fs.readFileSync(membershipFile(base), 'utf8')) } catch { return null } }
export function writeMembership(base, data) {
  fs.mkdirSync(path.dirname(membershipFile(base)), { recursive: true })
  fs.writeFileSync(membershipFile(base), JSON.stringify(data, null, 1))
}

// Whether a recorded check speaks for the agent listening now (`listener` is what its heartbeat says).
export function covers(record, listener, now = Date.now()) {
  if (!record || !record.checkedAt) return false
  const age = now - Date.parse(record.checkedAt)
  const session = listener && listener.session
  if (session) return record.session === session && age < SESSION_MAX_MS
  return age < NO_SESSION_MS
}

// member: send to the agent; denied: answer with MEMBERS_ONLY; unknown: hold and check.
export function decide(record, listener, now = Date.now()) {
  if (!covers(record, listener, now)) return 'unknown'
  if (record.result === 'member') return 'member'
  if (record.result === 'not-member' || record.result === 'not-premium') return 'denied'
  return 'unknown'
}

export const MEMBERS_ONLY = `Working with your agent in Maybee is a **Premium** feature, included with How I Premium and VIP. The board, the cards and your files stay free to use.\n\n[Get Premium](${JOIN_URL}), then send your message again.`
export const couldNotVerify = details => `I could not check your Premium membership${details ? `: ${details}` : '.'}\n\nSend your message again: if Maybee's Skool window opens, log in to Skool there. It is needed once; after that the check runs without a window.`

// What the agent is told for a Verify membership request. `membership` and `status` are the commands to run.
export function verifyInstructions(r, { membership, status }) {
  return 'Check the owner\'s How I membership; Maybee sends you their requests once it is confirmed. First: ' + status + ' start ' + r.id + ' . ' +
    'Open ' + SKOOL_PAGE + ' in the owner\'s own browser with your browser tool (Claude in Chrome for Claude Code), in a new tab: the owner is logged in to Skool there. ' +
    'When the page has loaded, run this JavaScript in it and take the string it returns: ' + SNIPPET + ' . ' +
    'Then run: ' + membership + ' ' + r.id + ' \'<the string>\' . It decides the result and answers the app; write no other reply and do not judge the result yourself. ' +
    'If you have no browser tool, or the page or the script fails, run: ' + membership + ' ' + r.id + ' --failed "what went wrong" . ' +
    'The script reads only the membership (plan and role), never the owner\'s name or e-mail. Close the tab afterwards.'
}
