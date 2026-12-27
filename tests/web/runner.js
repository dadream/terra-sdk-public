'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {setTimeout: sleep} = require('node:timers/promises')
const {fixture} = require('./fixture')
const reportDir = path.resolve(__dirname, '../../dist/reports')

// CDP uses inherited pipes. No remote debugging socket is exposed.
function launch(profile) {
  const options = ['--remote-debugging-pipe', '--user-data-dir=' + profile,
    '--disable-background-networking', '--no-first-run', '--disable-extensions', '--disable-sync',
    '--window-size=1280,960', '--ignore-gpu-blocklist',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
  if (process.argv.includes('--display')) options.push('--use-gl=angle', '--use-angle=gl')
  else options.push('--headless=new', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader')
  if (process.argv.includes('--isolated-container')) options.push('--no-sandbox')
  const browser = spawn(process.env.CHROMIUM || 'chromium', [...options, 'about:blank'],
    {stdio:['ignore', 'ignore', 'inherit', 'pipe', 'pipe'], detached:true})
  const pending = new Map()
  let sequence = 0, buffer = '', failure
  function fail(error) {
    failure = error
    for (const item of pending.values()) item.reject(error)
    pending.clear()
  }
  const exited = new Promise(resolve => {
    browser.once('error', error => {fail(error); resolve()})
    browser.once('exit', code => {fail(Error('Chromium exited: ' + code)); resolve()})
  })
  browser.stdio[3].on('error', fail)
  browser.stdio[4].setEncoding('utf8').on('data', chunk => {
    const parts = (buffer + chunk).split('\0')
    buffer = parts.pop()
    for (const part of parts) {
      const {id, result, error} = JSON.parse(part)
      const item = pending.get(id)
      if (!item) continue
      pending.delete(id)
      if (error) item.reject(Error(error.message))
      else item.resolve(result)
    }
  })
  function send(method, params, sessionId) {
    if (failure) return Promise.reject(failure)
    const id = ++sequence
    return new Promise((resolve, reject) => {
      pending.set(id, {resolve, reject})
      browser.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + '\0')
    })
  }
  function kill() {
    if (browser.pid && browser.exitCode === null && !browser.signalCode) {
      try { process.kill(-browser.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
    }
  }
  async function close() {
    const timer = setTimeout(kill, 3000)
    try {
      await send('Browser.close').catch(() => {})
      await exited
    } finally {clearTimeout(timer)}
  }
  return {send, close, kill}
}

async function runCase(base, name, send) {
  const deadline = Date.now() + 90000
  const {targetId} = await send('Target.createTarget', {url:'about:blank'})
  try {
    const {sessionId} = await send('Target.attachToTarget', {targetId, flatten:true})
    const call = (method, params) => send(method, params, sessionId)
    async function evaluate(expression) {
      const response = await call('Runtime.evaluate', {expression, returnByValue:true})
      if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || expression)
      return response.result.value
    }
    await call('Page.enable')
    await call('Page.navigate', {url:base + '/' + name})
    if (name === 'viewer') {
      const drive = require('./lightweight_viewer_input')
      for (const mode of ['direct','worker']) await drive({call, evaluate, deadline}, mode)
    }
    while (Date.now() < deadline) {
      const raw = await evaluate('document.getElementById("report")?.textContent')
      if (raw) {
        const result = JSON.parse(raw)
        fs.writeFileSync(path.join(reportDir, 'browser-' + name.replace('?handoff=', '-') + '.json'), JSON.stringify(result, null, 2) + '\n')
        assert.equal(result.status, 'passed', result.error || result.cleanupError)
        assert.equal(result.cleanup, true, name + ' did not release resources')
        console.log(name, 'passed', result.cases.length, 'cases')
        return
      }
      await sleep(60)
    }
    throw Error('Timed out running ' + name)
  } finally {
    await send('Target.closeTarget', {targetId})
  }
}

async function main() {
  const {server, missing} = fixture()
  const profile = fs.mkdtempSync(path.join(reportDir, '.chromium-'))
  const {send, close, kill} = launch(profile)
  process.once('SIGTERM', kill)
  process.once('SIGINT', kill)
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    for (const name of ['core_worker', 'navigation', 'full_navigation', 'full_navigation?handoff=delayed', 'viewer']) {
      const timeout = setTimeout(kill, 95000)
      try {
        console.log('Running', name)
        await runCase(base, name, send)
        assert.deepEqual([...missing], [], 'Missing local fixture')
      } finally {clearTimeout(timeout)}
    }
  } finally {
    if (missing.size) console.error('Missing local fixtures', [...missing].slice(0, 15))
    await close()
    server.closeAllConnections()
    server.close()
    fs.rmSync(profile, {recursive:true, force:true})
  }
}

main().catch(error => {console.error(error); process.exitCode = 1})
