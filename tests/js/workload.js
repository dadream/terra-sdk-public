'use strict'

// Compare deterministic work and memory ceilings for the very same closed cuts.
// Timings remain available in the report for like-for-like machine comparisons.
const assert = require('node:assert/strict')
const baseline = require('../fixtures/lightweight_terrain/workload.json')

function checkWorkload(run) {
  assert.equal(run.terrainSha256, baseline.terrainSha256)
  assert.equal(run.cuts.length, baseline.cuts.length)
  for (const [index, cut] of run.cuts.entries()) {
    const expected = baseline.cuts[index]
    for (const key of ['threshold', 'closedSurfaceCount', 'membershipSha256'])
      assert.equal(cut[key], expected[key])
    for (const [key, limit] of Object.entries(expected.limits)) {
      const measured = cut[key] ?? cut.stats[key]
      assert.ok(measured <= limit, 'Cut ' + index + ' ' + key + ': ' + measured + ' exceeds ' + limit)
    }
  }
  for (const [name, limit] of Object.entries(baseline.operationLimits)) {
    const {count, p95, maximum} = run.componentMilliseconds[name]
    assert.ok(count > 0 && count <= limit, name + ' operations: ' + count + ' exceeds ' + limit)
    assert.ok(Number.isFinite(maximum) && maximum >= p95 && p95 >= 0)
  }
}

module.exports = {checkWorkload}
