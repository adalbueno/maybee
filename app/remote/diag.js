// my.heymaybee.com/?diag: measures how this computer's browser reads the chosen folder, step by step, and shows the
// report on the page (and in the console). Nothing is written. For a slow opening on one computer.
const ms = t => Math.round(performance.now() - t)
async function files(dir, max, prefix = '') {
  const out = []
  for await (const [name, h] of dir.entries()) {
    if (out.length >= max) break
    if (h.kind === 'file' && !name.startsWith('.')) out.push([prefix + name, h])
  }
  return out
}
export async function diag(root) {
  const r = { ua: navigator.userAgent, steps: [] }
  const step = (name, value) => { r.steps.push([name, value]); show() }
  const pre = document.createElement('pre')
  pre.style.cssText = 'position:fixed;inset:0;margin:0;padding:24px;overflow:auto;background:#111;color:#eee;font:13px/1.5 ui-monospace,monospace;z-index:9999;white-space:pre-wrap'
  document.body.appendChild(pre)
  const show = () => { pre.textContent = 'Maybee diagnostic (nothing is written)\n\n' + r.steps.map(([n, v]) => `${n}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n') + '\n\n' + (r.done ? 'Done. Copy all of this and send it.' : 'Running…') }
  show()
  let t = performance.now()
  let ws = root
  try { const w = await root.getDirectoryHandle('workspaces'); for await (const [n, h] of w.entries()) if (h.kind === 'directory') { ws = h; break } } catch {}
  step('find a workspace (ms)', ms(t) + ' → ' + ws.name)
  t = performance.now(); const list = await files(ws, 12); step('list its top files (ms)', ms(t) + ` (${list.length} files)`)
  // one at a time
  const seq = []
  for (const [n, h] of list.slice(0, 5)) {
    const a = performance.now(); const f = await h.getFile(); const b = performance.now(); await f.text(); seq.push([n, Math.round(b - a), ms(b)])
  }
  step('one at a time [file, getFile ms, text ms]', seq)
  // the same again (warm)
  const seq2 = []
  for (const [n, h] of list.slice(0, 3)) {
    const a = performance.now(); const f = await h.getFile(); const b = performance.now(); await f.text(); seq2.push([n, Math.round(b - a), ms(b)])
  }
  step('again, one at a time', seq2)
  // all together
  t = performance.now()
  const got = await Promise.all(list.map(async ([n, h]) => { const a = performance.now(); const f = await h.getFile(); return [n, f, ms(a)] }))
  step('all together, getFile only (total ms)', ms(t) + ' ' + JSON.stringify(got.map(g => g[2])))
  t = performance.now()
  const read = await Promise.all(got.map(async ([n, f]) => { const a = performance.now(); await f.text(); return ms(a) }))
  step('all together, text only (total ms)', ms(t) + ' ' + JSON.stringify(read))
  // a subfolder, entries only
  t = performance.now(); let sub = 0
  for await (const [, h] of ws.entries()) if (h.kind === 'directory') { for await (const _ of h.entries()) sub++; }
  step('list every subfolder of the workspace (ms)', ms(t) + ` (${sub} entries)`)
  // getFile + text, all together, like Maybee does
  const all = []
  for await (const [n, h] of ws.entries()) if (h.kind === 'directory') for (const x of await files(h, 50, n + '/')) all.push(x)
  t = performance.now()
  const both = await Promise.all(all.map(async ([n, h]) => { const a = performance.now(); await (await h.getFile()).text(); return [n, ms(a)] }))
  both.sort((x, y) => y[1] - x[1])
  step(`subfolder files, getFile+text all together (${all.length} files, total ms)`, ms(t) + ' slowest ' + JSON.stringify(both.slice(0, 3)))
  r.done = true; show()
  console.log('[maybee diag]', JSON.stringify(r))
}
