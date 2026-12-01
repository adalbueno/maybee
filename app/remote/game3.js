// "Busy bee", the board version inside a browser window centred on the page: game2.js with { mockup: true }.
import { playWhileLoading as board } from './game2.js'
export const playWhileLoading = (host, opts = {}) => board(host, { ...opts, mockup: true })
