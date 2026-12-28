'use strict'

const assert = require('node:assert/strict')
const {lightweightProfile} = require('../../sdk/js/runtime/lightweight_profile')
const {modelManifest} = require('../../sdk/js/runtime/lightweight_viewer')
const {queryOptions} = require('../../sdk/js/terrain/height_query_options')
const {manifest} = require('../fixtures/taian-interaction/records.json')
const MiB = 1048576

function total(profile) {
  return profile.pipeline.maximumCpuBytes + profile.pipeline.maximumGpuBytes + profile.framebufferBytes
}

for (const [dimension, records, geometry, budget] of [[64,20,80,480], [128,48,128,552], [256,96,240,792]]) {
  const model = modelManifest({...manifest, textures:[], patch_dim:dimension}, {mode:'globe', imagery:false})
  const profile = lightweightProfile('desktop', {}, model.patchDimension)
  assert.equal(profile.core.recordBytes, records * MiB)
  assert.equal(profile.pipeline.maximumGeometryBytes, geometry * MiB)
  assert.equal(total(profile), budget * MiB)
  assert.equal(queryOptions(0, 0, {}, dimension).maximumBytes, (dimension === 256 ? 8 : 2) * MiB)
  assert.equal(queryOptions(0, 0, {maximumBytes:16384}, dimension).maximumBytes, 16384)
  for (const max of [96, 320, 480]) {
    const capped = lightweightProfile('desktop', {maximumResourceBytes:max * MiB,
      maximumTerrainMeshBytes:36 * MiB, maximumImageryBytes:72 * MiB}, dimension)
    assert.equal(total(capped), max * MiB)
    assert.ok(capped.core.recordBytes <= 36 * MiB)
    assert.ok(capped.pipeline.maximumGeometryBytes <= 36 * MiB)
    assert.ok(capped.pipeline.maximumTextureBytes <= 72 * MiB)
    assert.ok(capped.core.maximumMemoryBytes + capped.pipeline.maximumInputBytes <= capped.pipeline.maximumCpuBytes)
  }
}
assert.deepEqual(lightweightProfile('desktop'), lightweightProfile('desktop', {}, 64))
for (const name of ['mobile','mini'])
  assert.deepEqual(lightweightProfile(name), lightweightProfile(name, {}, 128))
console.log('terrain_dimension_profile_test passed')
