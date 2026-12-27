'use strict'

const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const zlib = require('node:zlib')
const {browserBundle} = require('../../scripts/sdk_modules')
const assert = require('node:assert/strict')
const {offlineRecords, digest} = require('../js/records')
const root = path.resolve(__dirname, '../..')
const read = file => fs.readFileSync(path.join(root, file))
const web = file => read('dist/sdk/current/web/' + file)
const json = file => JSON.parse(read(file))

// A local 256 x 256 RGB texture, independent of imagery provider access.
function texture() {
  const uint = n => {const b = Buffer.alloc(4); b.writeUInt32BE(n); return b}
  const chunk = (type, payload) => {
    const data = Buffer.concat([Buffer.from(type), payload])
    return Buffer.concat([uint(payload.length), data, uint(zlib.crc32(data))])
  }
  const row = Buffer.concat([Buffer.alloc(1), Buffer.alloc(256 * 3, Buffer.from([180, 220, 120]))])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([uint(256), uint(256), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(256).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}

function fixture() {
  const records = offlineRecords()
  const routes = new Map()
  const missing = new Set()
  const js = (name, body) => routes.set('/' + name + '.js', ['application/javascript', body])
  const data = (name, body) => routes.set('/' + name + '.json', ['application/json', JSON.stringify(body)])
  const png = ['image/png', texture()]
  routes.set('/tile.png', png)
  const manifest = json('tests/fixtures/taian-interaction/records.json').manifest
  data('manifest', {...manifest, levels:{minimum:0, maximum:0},
    endpoints:{root:'/records/1_{i}_{j}_{k}.bin', detail:'/records/2_{i}_{j}_{k}.bin'}})
  const {id, abi, protocol} = json('dist/sdk/current/manifest.json')
  data('candidate', {id, abi, protocol})
  const geometry = json('dist/reports/geometry.json')
  assert.equal(geometry.direct.wasmSha256, digest(web('terra_sdk.wasm')), 'Rerun npm test after building')
  data('expected', geometry)
  // The two L20 observations remain separate from the frozen navigation dataset.
  const supplement = 'tests/fixtures/taian-interaction-20261226/records.'
  const extra = json(supplement + 'json').records
  const bytes = read(supplement + 'bin')
  let offset = 0
  for (const row of extra) {
    const payload = bytes.subarray(offset, offset + row.bytes)
    assert.equal(digest(payload), row.sha256)
    routes.set('/l20/' + row.key.join('_') + '.bin', ['application/octet-stream', payload])
    offset += row.bytes
  }
  data('l20', extra)
  for (const file of ['planar_root_record.bin', 'planar_root_detail_record.bin'])
    routes.set('/' + file, ['application/octet-stream', read('tests/fixtures/golden/' + file)])
  routes.set('/terra_batch.wasm', ['application/wasm', web('terra_sdk.wasm')])
  js('public-sdk', web('terra_browser_bundle.js'))
  js('public-worker', web('terra_worker.js'))
  js('sdk', browserBundle(root, {
    pipeline: 'sdk/js/runtime/frame_pipeline.js', renderHAL: 'adapters/webgl/render_hal.js',
    tasks: 'adapters/browser/task_runner.js', transport: 'adapters/browser/transport.js',
    browserImage: 'adapters/browser/image_decode.js', core: 'adapters/wasm/lightweight/core_facade.js',
    workerCore: 'adapters/wasm/lightweight/core_worker_facade.js', batchWasm: 'adapters/wasm/lightweight/terra_abi.js',
    layoutAssets: 'sdk/js/terrain/layout_assets.js', depth: 'sdk/js/camera/depth_encoding.js',
    scene: 'sdk/js/terrain/terrain_scene.js'
  }))
  js('worker', browserBundle(root, {
    wasm: 'adapters/wasm/lightweight/terra_abi.js', bootstrap: 'adapters/wasm/lightweight/core_worker_bootstrap.js'
  }) + `
    self.TerraWebSdk.bootstrap.installTerrainCoreWorker(self, {createCore: async () => {
      const bytes = await (await fetch("terra_batch.wasm")).arrayBuffer()
      return self.TerraWebSdk.wasm.instantiate(bytes, {radius: 6378000, heightScale: .015625})
    }})
  `)
  for (const name of ['core_worker', 'navigation', 'full_navigation', 'viewer']) {
    js(name, read('tests/web/lightweight_' + name + '_test.js'))
    const sdk = name === 'viewer' ? 'public-sdk' : 'sdk'
    routes.set('/' + name, ['text/html', `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
      <body><pre id="report"></pre><script src="/${sdk}.js"></script><script src="/${name}.js"></script>`])
  }
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0]
    let asset = routes.get(url)
    const match = /^\/records\/([\d_-]+)\.bin$/.exec(url)
    if (match) {
      const rec = records.get(match[1].replaceAll('_', '/'))
      if (rec) {
        res.statusCode = rec.status
        asset = [rec.status === 200 ? 'application/octet-stream' : 'application/json', rec.data]
      }
    }
    if (/^\/reprojected\/\d+\/\d+\/\d+\.png$/.test(url)) asset = png
    if (!asset) {
      missing.add(url)
      res.statusCode = 500
      return res.end('No such fixture')
    }
    res.setHeader('Content-Type', asset[0])
    res.setHeader('Cache-Control', 'no-store')
    res.end(asset[1])
  })
  return {server, missing}
}
module.exports = {fixture}
