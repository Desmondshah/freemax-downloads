// Opens a finished Freemax app with its debugging door open and checks the page inside works.
// node desktop/check-mac.mjs <program inside the app>
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const PORT = 9333
const app = spawn(process.argv[2], [`--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'freemax-'))}`], { stdio: 'inherit' })
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = false
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`); if (!ok) failed = true }
try {
  let page
  for (let attempt = 0; attempt < 60 && !page; attempt += 1) {
    await wait(500)
    page = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((all) => all.find((one) => one.type === 'page' && one.url.startsWith('http://localhost:38471'))).catch(() => null)
  }
  if (!page) throw new Error('The window never opened its page.')
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let next = 0
  const waiting = new Map()
  socket.onmessage = ({ data }) => { const message = JSON.parse(data); waiting.get(message.id)?.(message); waiting.delete(message.id) }
  const send = (method, params) => new Promise((resolve) => { const id = ++next; waiting.set(id, resolve); socket.send(JSON.stringify({ id, method, params })) })
  const look = async (expression) => { const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return result?.exceptionDetails ? { error: result.exceptionDetails.exception?.description } : result?.result?.value }

  let cards = 0
  for (let attempt = 0; attempt < 40 && !cards; attempt += 1) { await wait(500); cards = await look('document.querySelectorAll(".ff-card, .ff-card img").length') }
  check('titles from the live site are listed', cards > 0, cards)
  check('room is kept for the window buttons', await look('document.documentElement.classList.contains("ff-mac") && getComputedStyle(document.querySelector(".ff-bar")).paddingLeft') === '96px')
  check('download buttons are hidden in the app', await look('(() => { const el = document.querySelector(".ff-getapp"); return !el || getComputedStyle(el).display === "none" })()'))
  const relay = await look(`fetch('/api/freeflix-media?roomCode=${'a'.repeat(16)}&inviteHash=${'b'.repeat(43)}').then(async (r) => r.status + ' ' + await r.text())`)
  check('the app fetches film pieces itself', String(relay).startsWith('404 Freemax room'), relay)
  const formats = await look(`Object.fromEntries(['video/mp4; codecs="avc1.640033"', 'video/mp4; codecs="hvc1.1.6.L153.B0"', 'video/mp4; codecs="hvc1.2.4.L153.B0"', 'audio/mp4; codecs="mp4a.40.2"', 'audio/mp4; codecs="ec-3"'].map((type) => [type, MediaSource.isTypeSupported(type)]))`)
  console.log('formats', formats)
  check('ordinary and 4K video formats', formats['video/mp4; codecs="avc1.640033"'] && formats['video/mp4; codecs="hvc1.2.4.L153.B0"'])
  check('nothing reaches outside the app from the page', await look('typeof require === "undefined" && typeof process === "undefined"'))
  if (process.argv[3]) { const { result } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(process.argv[3], Buffer.from(result.data, 'base64')) }
} catch (error) { check('the app opens', false, error.message) } finally { app.kill(); await wait(1000) }
process.exit(failed ? 1 : 0)
