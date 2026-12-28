'use strict'

const assert = require('assert'), fs = require('fs')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {getSubtileIndexTable} = require('../../sdk/js/terrain/subtile_index_table')
const {nativeEvenLayout} = require('../../sdk/js/terrain/quadrant_mesh')
const {oddSubtileLayoutSteps, oddSubtileRanges} = require('../../sdk/js/terrain/odd_subtile_layout')

// Check real Wasm patterns against the exact byte ranges sent to WebGL.
// A UV key collision can preserve vertex counts but distort a seam.
function verifyRanges(uv, indices, ranges, depth, area) {
  let offset = 0, covered = 0
  function visit(range) {
    assert.strictEqual(range.offset, offset)
    assert.strictEqual(range.byteOffset, 2 * offset)
    if (range.children?.length) range.children.forEach(visit)
    else {
      assert.strictEqual(range.k, depth)
      const scale = 2 ** depth
      for (const i of indices.subarray(offset, offset + range.count)) {
        const u = uv[2*i] * scale - range.subCol, v = uv[2*i + 1] * scale - range.subRow
        assert(u >= 0 && u <= 1 && v >= 0 && v <= 1)
      }
      for (; offset < range.offset + range.count; offset += 3) {
        const a = 2*indices[offset], b = 2*indices[offset + 1], c = 2*indices[offset + 2]
        const cross = (uv[b]-uv[a])*(uv[c+1]-uv[a+1]) - (uv[b+1]-uv[a+1])*(uv[c]-uv[a])
        assert(cross > 0)
        covered += cross / 2
      }
    }
    assert.strictEqual(offset, range.offset + range.count)
  }
  ranges.forEach(visit)
  assert.strictEqual(offset, indices.length)
  assert.strictEqual(covered, area)
}

async function main() {
  const wasm = fs.readFileSync(process.argv[2])
  for (const [dimension, vertices, count] of [[64,2466,13824], [128,9538,55296], [256,37506,221184]]) {
    const core = await instantiate(wasm, {radius:6378000, heightScale:.015625, dimension})
    try {
      const depth = Math.log2(dimension), small = getSubtileIndexTable(3, dimension)
      const table = getSubtileIndexTable(depth, dimension), medium = getSubtileIndexTable(5, dimension)
      assert.strictEqual(small.levels.length, 4)
      assert.strictEqual(small.levels[3], table.levels[3])
      assert.strictEqual(medium.levels[5], table.levels[5])
      const strip = core.sharedBuffer(0xffffffff)
      for (let p = 0; p < 4; ++p) {
        const original = core.sharedBuffer(p), layout = nativeEvenLayout(original, p, dimension)
        assert.deepStrictEqual(layout.indices, table.levels[1].indices)
        verifyRanges(original, table.levels[depth].indices, table.listSlices(p, depth), depth, .5)
      }
      for (let p = 4; p < 8; ++p) {
        const original = core.sharedBuffer(p), gen = oddSubtileLayoutSteps(original, strip, true)
        let result
        do { result = gen.next() } while (!result.done)
        const {uv, indices, weights, sources} = result.value.buffers
        const ranges = oddSubtileRanges(indices)
        assert.strictEqual(uv.length, 2 * vertices)
        assert.strictEqual(indices.length, count)
        assert.strictEqual(ranges.depth, depth - 2)
        verifyRanges(uv, indices, ranges.quad, depth - 2, .25)
        for (let i = 0; i < uv.length; ++i) {
          const base = (i >> 1) * 3
          let value = 0
          for (let j = base; j < base + 3; ++j) value += weights[j] * original[2*sources[j] + (i & 1)]
          assert.strictEqual(value, uv[i])
        }
      }
    } finally { core.destroy() }
  }
  console.log('patch_dimension_layout_test passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
