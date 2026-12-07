import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

const mount = () => createApp(App).mount('#app')
// The hosted build (vite --mode remote) first connects the workspace folder; the local build never includes remote/.
if (import.meta.env.MODE === 'remote') { analytics(); import('../remote/boot.js').then(m => m.boot()).then(mount) }
else mount()

// Vercel Web Analytics on my.heymaybee.com: how many people open the app and where they come from (no cookies).
// One page view per opening, sent as the bare origin: the app's paths and queries carry workspace and note names, which
// stay private, so the moves inside the app are not tracked.
function analytics() {
  if (!/(^|\.)heymaybee\.com$/.test(location.hostname)) return
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments) }
  window.va('beforeSend', event => ({ ...event, url: location.origin + '/' }))
  window.va('pageview', { route: '/', path: '/' })
  const s = document.createElement('script')
  s.defer = true
  s.src = '/_vercel/insights/script.js'
  s.dataset.disableAutoTrack = '1'
  document.head.appendChild(s)
}
