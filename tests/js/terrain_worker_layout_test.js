'use strict'

const assert = require('assert'), fs = require('fs'), {EventEmitter} = require('events')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {TerrainCoreWorkerFacade} = require('../../adapters/wasm/lightweight/core_worker_facade')
const {TerrainCoreWorkerEndpoint} = require('../../adapters/wasm/lightweight/core_worker_endpoint')
const {nativeEvenLayout, quadrantLayoutSteps} = require('../../sdk/js/terrain/quadrant_mesh')
const {oddSubtileLayoutSteps} = require('../../sdk/js/terrain/odd_subtile_layout')

function finish(steps) {
  let step
  do { step = steps.next() } while (!step.done)
  return step.value
}

async function exercise(wasm, dimension, legacy, budget) {
  const core = await instantiate(wasm, {dimension, radius:6378000, heightScale:.015625})
  const tasks = {platform:{setTimer:setTimeout, clearTimer:clearTimeout}, runBackground() {}, destroy() {}}
  const worker = new EventEmitter()
  worker.terminate = async () => 0
  worker.postMessage = message => worker.emit('request', message)
  const host = new TerrainCoreWorkerFacade({worker, tasks, regularLayouts:true})
  const stats = () => ({lastCoreStats:{wasmMaximumBytes:160*1048576, wasmMemoryBytes:16*1048576}})
  const endpoint = new TerrainCoreWorkerEndpoint({tasks, facade:{
    tasks, dimension, stats, maximumDraws:1024, maximumControlJobs:4, maximumGeometryJobs:8, destroy() {}
  }, port:{
    postMessage(m) {
      if (legacy && m.type === 'ready') delete m.regularLayoutBytes
      worker.emit('message', m)
    },
    subscribe(fn) { worker.on('request', fn); return () => worker.removeListener('request', fn) }
  }})
  function packet(layout, pattern) {
    const op = {}, transfer = []
    host.writeLayout({layout, pattern, shading:{}}, op, new Map(), transfer)
    return structuredClone(op, {transfer})
  }
  try {
    await host.ready
    assert.strictEqual(host.memoryBudget().maximumBytes, stats().lastCoreStats.wasmMaximumBytes + budget)
    const strip = core.sharedBuffer(0xffffffff)
    for (let p = 0; p < 8; ++p) {
      const original = core.sharedBuffer(p)
      const shape = p < 4 ? nativeEvenLayout(original, p, dimension)
        : dimension === 64 ? finish(quadrantLayoutSteps(original, strip))
        : finish(oddSubtileLayoutSteps(original, strip, true)).buffers
      const {sources, weights, uv, cells, indices} = shape, layout = {sources, weights, uv, cells, indices}
      if (budget) {
        assert.throws(() => endpoint.resolveLayout({layoutPattern:p}), /Missing/)
        for (const invalid of [{...layout, cells:cells.subarray(1)}, {...layout, indices:new Int16Array(indices.length)}]) {
          assert.throws(() => endpoint.resolveLayout({layoutPattern:p, layout:invalid}), /Invalid/)
          assert.strictEqual(packet(invalid, p).layoutPattern, undefined)
        }
      }
      const first = packet(layout, p), next = packet(layout, p)
      const cached = endpoint.resolveLayout(first)
      assert.deepStrictEqual(cached, layout)
      if (budget) {
        assert.deepStrictEqual(next, {layoutPattern:p})
        assert.strictEqual(endpoint.resolveLayout(next), cached)
        assert.throws(() => endpoint.resolveLayout(first), /Invalid/)
      } else {
        assert.strictEqual(first.layoutPattern, undefined)
        assert.deepStrictEqual(endpoint.resolveLayout(next), layout)
      }
    }
    assert.strictEqual(host.stats().layoutReferences, budget ? 8 : 0)
    assert.strictEqual(host.stats().layoutRegistrationBytes, endpoint.regularLayoutBytes)
    assert(endpoint.regularLayoutBytes <= budget)
    if (budget && dimension === 128) assert.strictEqual(endpoint.regularLayoutBytes, 3703264)
  } finally {
    core.destroy()
    await host.destroy()
    assert.strictEqual(endpoint.regularLayoutBytes, 0)
  }
}

async function main() {
  const wasm = fs.readFileSync(process.argv[2])
  await exercise(wasm, 64, true, 1048576)
  await exercise(wasm, 128, false, 4194304)
  await exercise(wasm, 128, true, 0)
  await exercise(wasm, 256, false, 0)
  console.log('Worker layout negotiation, validation, registration, reuse and release passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
