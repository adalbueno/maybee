import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

const mount = () => createApp(App).mount('#app')
// The hosted build (vite --mode remote) first connects the workspace folder; the local build never includes remote/.
if (import.meta.env.MODE === 'remote') import('../remote/boot.js').then(m => m.boot()).then(mount)
else mount()
