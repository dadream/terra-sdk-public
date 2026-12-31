'use strict'

const assert = require('node:assert/strict')
const {lightweightProfile} = require('../../sdk/js/runtime/lightweight_profile')
const {browserDecodeConcurrency} = require('../../adapters/browser/image_decode')
const {modelManifest} = require('../../sdk/js/runtime/lightweight_viewer')
const {queryOptions} = require('../../sdk/js/terrain/height_query_options')
const {manifest} = require('../fixtures/taian-interaction/records.json')
const MiB = 1048576

function total(profile) {
  return profile.pipeline.maximumCpuBytes + profile.pipeline.maximumGpuBytes + profile.framebufferBytes
}

for (const [dimension, records, heights, geometry, textures, budget] of [
  [64,20,80,80,192,480], [128,48,80,128,224,552], [256,96,112,240,256,792]
]) {
  const model = modelManifest({...manifest, textures:[], patch_dim:dimension}, {mode:'globe', imagery:false})
  const profile = lightweightProfile('desktop', {}, model.patchDimension)
  for (const requested of [undefined,'mobile','desktop']) {
    assert.deepEqual(lightweightProfile(requested, {}, dimension), profile)
    assert.equal(browserDecodeConcurrency(requested), profile.pipeline.maximumConcurrentDecodes)
  }
  assert.equal(profile.name, 'desktop')
  assert.equal(profile.core.recordBytes, records * MiB)
  assert.equal(profile.core.heightBytes, heights * MiB)
  assert.equal(profile.pipeline.maximumGeometryBytes, geometry * MiB)
  assert.equal(profile.pipeline.maximumTextureBytes, textures * MiB)
  assert.equal(total(profile), budget * MiB)
  assert.equal(queryOptions(0, 0, {}, dimension).maximumBytes, (dimension === 256 ? 8 : 2) * MiB)
  assert.equal(queryOptions(0, 0, {maximumBytes:16384}, dimension).maximumBytes, 16384)
  for (const max of [96, 320, 480]) {
    const limits = {maximumResourceBytes:max * MiB, maximumTerrainMeshBytes:36 * MiB,
      maximumImageryBytes:72 * MiB, maximumTextureRequests:4, maximumTerrainRequests:3}
    const capped = lightweightProfile('desktop', limits, dimension)
    assert.deepEqual(lightweightProfile('mobile', limits, dimension), capped)
    assert.deepEqual(lightweightProfile(undefined, limits, dimension), capped)
    assert.equal(capped.pipeline.imageryConcurrentRequests, 4)
    assert.equal(capped.pipeline.terrainConcurrentRequests, 3)
    assert.equal(total(capped), max * MiB)
    assert.ok(capped.core.recordBytes <= 36 * MiB)
    assert.ok(capped.pipeline.maximumGeometryBytes <= 36 * MiB)
    assert.ok(capped.pipeline.maximumTextureBytes <= 72 * MiB)
    assert.ok(capped.core.maximumMemoryBytes + capped.pipeline.maximumInputBytes <= capped.pipeline.maximumCpuBytes)
  }
}
assert.deepEqual(lightweightProfile('desktop'), lightweightProfile('desktop', {}, 64))
const mini = lightweightProfile('mini')
assert.equal(total(mini), 96 * MiB)
assert.equal(mini.core.recordBytes, 5 * MiB)
assert.equal(browserDecodeConcurrency('mini'), 2)
for (const dimension of [64,128,256]) assert.deepEqual(lightweightProfile('mini', {}, dimension), mini)
assert.throws(() => lightweightProfile('unknown'), /Unknown terrain quality profile/)
console.log('terrain_dimension_profile_test passed')
