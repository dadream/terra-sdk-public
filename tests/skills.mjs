// Run the examples from the packaged documentation against the built ESM.
// Only DOM, rendering and event delivery are simulated. Never contact a tile service.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

const release = JSON.parse(readFileSync('dist/release/release_manifest.json'))
const sdk = new URL('../dist/sdk/current/web/terra.mjs', import.meta.url)
async function example(id) {
  const source = execFileSync('tar', ['-xOzf', 'dist/release/' + release.skills_archive,
    'skills/terra-sdk-' + id + '/SKILL.md'], {encoding:'utf8'})
  const [,js] = source.match(/```js\n([\s\S]+?)\n```/)
  const module = js.replace("'@terra/sdk'", JSON.stringify(sdk.href))
  return import('data:text/javascript,' + encodeURIComponent(module))
}

const {mountMap} = await example('integrate')
await assert.rejects(mountMap({clientWidth: 0, clientHeight: 0}))

const {switchImagery, firstTileUrl} = await example('layers')
const origin = 'http://127.0.0.1'
let source
const viewer = {imagery: {setSource(next) { source = next }}}
for (const [name, path] of [
  ['tianditu-img-c', '/terra/v1/imagery/tianditu/img-c/0/0/0.jpg'],
  ['tianditu-img-w', '/terra/v1/imagery/tianditu/img-w/1/0/0.jpg'],
  ['blue-marble', '/terra/v1/imagery/blue-marble/0/0/0.jpg'],
  ['local-xyz', '/tiles/0/0/0.jpg']
]) {
  switchImagery(viewer, name, origin, 'Example')
  assert.equal(new URL(firstTileUrl(source), origin).href, origin + path)
}
switchImagery(viewer, 'none', origin)
assert.equal(source, false)
assert.equal(firstTileUrl(source), null)
assert.equal(firstTileUrl({resolveTile: tile => String(tile.matrix)}), '0')
assert.throws(() => switchImagery(viewer, 'unknown', origin))

const {connectMap} = await example('interaction')
const canvas = new EventTarget()
canvas.getBoundingClientRect = () => ({left: 5, top: 10})
const scene = {coverage: {available: false}}
const events = new EventTarget()
let hit, clicks = 0
const map = {
  on: events.addEventListener.bind(events),
  off: events.removeEventListener.bind(events),
  getSceneState: () => scene,
  pickGround(point) {
    ++clicks
    assert.deepEqual(point, {x: 20, y: 40})
    return hit
  }
}
const height = {}, status = {}
const releaseListeners = connectMap(map, canvas, height, status)
const click = () => canvas.dispatchEvent(Object.assign(new Event('click'), {clientX: 25, clientY: 50}))
click()
const missing = height.textContent
hit = {source: 'reference-sphere', heightMeters: 0}
click()
const reference = height.textContent
hit = {source: 'rendered-surface', heightMeters: 0, status: 'ready'}
click()
assert.equal(new Set([missing, reference, height.textContent]).size, 3)
assert.match(height.textContent, /0\.0 m/)
const waiting = status.textContent
scene.settled = true
events.dispatchEvent(new Event('statechange'))
assert.notEqual(status.textContent, waiting)
const settled = status.textContent
scene.ready = true
events.dispatchEvent(new Event('statechange'))
const ready = status.textContent
assert.notEqual(ready, settled)
releaseListeners()
scene.error = Error('late event')
events.dispatchEvent(new Event('statechange'))
click()
assert.equal(status.textContent, ready)
assert.equal(clicks, 3)
console.log('SDK skill examples verified')
