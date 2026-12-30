'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const {createHash} = require('node:crypto')
const {execFileSync} = require('node:child_process')
const {verifyRelease} = require('../scripts/stage_lightweight_sdk')
const {version} = require('../package.json')

const release = require('../dist/release/release_manifest.json')
const sdk = verifyRelease('dist/sdk/current')
assert.equal(release.sdk_version, version)
assert.equal(release.web_release_id, sdk.id)
assert.equal(release.web_abi, sdk.abi)
assert.equal(release.web_worker_protocol, sdk.protocol)
assert.deepEqual(release.targets, ['web', 'npm', 'skills'])

const sha = data => createHash('sha256').update(data).digest('hex')
const file = kind => 'dist/release/' + release[kind + '_archive']
const unpack = (kind, name) => execFileSync('tar', ['-xOzf', file(kind), name])
const list = kind => execFileSync('tar', ['-tzf', file(kind)], {encoding: 'utf8'}).trim().split('\n').sort()
const sums = []
for (const kind of release.targets) {
  const digest = sha(fs.readFileSync(file(kind)))
  assert.equal(digest, release[kind + '_sha256'])
  sums.push(digest + '  ' + release[kind + '_archive'])
}
assert.equal(fs.readFileSync('dist/release/SHA256SUMS', 'utf8'), sums.join('\n') + '\n')
assert.deepEqual(fs.readdirSync('dist/release').sort(), [
  'release_manifest.json', 'SHA256SUMS', 'terra-sdk-' + version + '.spdx.json',
  'terra-sdk-' + version + '-web.tar.gz', 'terra-sdk-' + version + '-npm.tgz',
  'terra-sdk-' + version + '-skills.tar.gz'
].sort())
const skills = ['integrate', 'layers', 'interaction'].map(name => 'terra-sdk-' + name)
const documents = ['ARCHITECTURE', 'API_REFERENCE', 'DATA_AND_IMAGERY', 'RELEASE_NOTES', 'QUICKSTART']
const entries = ['LICENSE', ...documents.map(doc => 'docs/public/' + doc + '.md')]
for (const name of skills) {
  const folder = 'skills/' + name
  entries.push(folder + '/SKILL.md', folder + '/agents/openai.yaml')
  const source = unpack('skills', folder + '/SKILL.md').toString()
  assert.ok(source.startsWith('---\nname: ' + name + '\ndescription: '))
  assert.ok(unpack('skills', folder + '/agents/openai.yaml').toString().includes('$' + name))
}
assert.deepEqual(list('skills'), entries.sort())
for (const name of entries) assert.deepEqual(unpack('skills', name), fs.readFileSync(name))
const spdx = JSON.parse(fs.readFileSync('dist/release/terra-sdk-' + version + '.spdx.json'))
assert.deepEqual(spdx.packages.map(pkg => pkg.packageFileName), release.targets.map(k => release[k + '_archive']))
const web = ['manifest.json', ...require('../scripts/lightweight_web_files.json')].sort()
assert.deepEqual(list('web'), web)
assert.deepEqual(list('npm'), web.map(name => 'package/' + name))
const npmFiles = execFileSync('tar', ['-tvzf', file('npm')], {encoding:'utf8'}).trim().split('\n')
for (const row of npmFiles) assert.match(row, /^-rw-r--r--\s/, 'npm must contain ordinary data files')
for (const name of web) {
  const bytes = fs.readFileSync('dist/sdk/current/web/' + name)
  assert.deepEqual(unpack('web', name), bytes)
  assert.deepEqual(unpack('npm', 'package/' + name), bytes)
}
const wasm = new WebAssembly.Module(unpack('web', 'terra_sdk.wasm'))
assert.ok(WebAssembly.Module.exports(wasm).some(x => x.name === 'terra_abi_version'))
assert.equal(JSON.parse(unpack('npm', 'package/package.json')).name, '@terra/sdk')
assert.deepEqual(unpack('skills', 'LICENSE'), fs.readFileSync('LICENSE'))
assert.deepEqual(unpack('web', 'LICENSE'), fs.readFileSync('LICENSE'))
console.log('Desktop SDK release verified', version)
