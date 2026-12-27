'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const digest = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex')

// All records are local. A missing catalog key must never turn into a 404.
function offlineRecords() {
  const fixtures = path.resolve(__dirname, '../fixtures')
  const file = path.join(fixtures, 'navigation_terrain/terrain-records.bin')
  const raw = fs.readFileSync(file)
  const catalog = fs.readFileSync(path.join(fixtures, 'navigation_terrain/terrain-records.json'))
  assert.equal(digest(catalog), 'ce1bb54b7ae4a40159126958f3f7e9b82aacbbd7a23dedc1e9b3c87d2600b00b')
  const {records, sha256} = JSON.parse(catalog)
  assert.equal(digest(raw), sha256)
  const result = new Map()
  for (const row of records) {
    const bytes = raw.subarray(row.offset, row.offset + row.bytes)
    assert.equal(digest(bytes), row.sha256)
    assert.ok(row.status === 200 || row.status === 404)
    if (row.status === 404) assert.equal(JSON.parse(bytes).error.code, 'patch_not_found')
    result.set(row.key.join('/'), {status: row.status, data: bytes})
  }
  assert.equal(result.size, 2231)
  const extra = fs.readFileSync(path.join(fixtures, 'lightweight_terrain/missing.json'))
  assert.equal(digest(extra), '65d3614f7fffa10c2c5d7dd8f6a8f1c6b45e717829a37dcebaa47224c78179c2')
  for (const key of JSON.parse(extra)) {
    assert.equal(key[0], 2)
    result.set(key.join('/'), {status: 404, data: Buffer.from('{"error":{"code":"patch_not_found"}}')})
  }
  assert.equal(result.size, 2436)
  return result
}
module.exports = {offlineRecords, digest}
