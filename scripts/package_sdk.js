'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {execFileSync} = require('node:child_process')
const {verifyRelease, checkPackageInput} = require('./stage_lightweight_sdk')
const webFiles = ['manifest.json', ...require('./lightweight_web_files.json')]
const {version} = require('../package.json')
const root = path.resolve(__dirname, '..')
const sdk = fs.realpathSync(path.join(root, 'dist/sdk/current'))
const release = verifyRelease(sdk)
const web = path.join(sdk, 'web')
const releaseDir = path.join(root, 'dist/release')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const json = data => JSON.stringify(data, null, 2) + '\n'
if (require(path.join(web, 'manifest.json')).version !== version)
  throw Error('Web and package.json versions differ')
// Whitelist only documentation and skill entry points. Never bundle a worktree.
const skillFiles = [
  'LICENSE',
  ...['QUICKSTART', 'API_REFERENCE', 'ARCHITECTURE', 'DATA_AND_IMAGERY', 'RELEASE_NOTES']
    .map(name => 'docs/public/' + name + '.md'),
  ...['integrate', 'layers', 'interaction'].flatMap(name =>
    ['SKILL.md', 'agents/openai.yaml'].map(file => 'skills/terra-sdk-' + name + '/' + file))
]

function archive(downloads, name, base, members) {
  execFileSync('tar', ['--sort=name', '--format=gnu', '--mtime=@0', '--owner=0', '--group=0',
    '--numeric-owner', '--mode=644', '-czf', path.join(downloads, name), '-C', base, '--', ...members])
}

function packages(downloads) {
  const prefix = 'terra-sdk-' + version
  const files = {web: prefix + '-web.tar.gz', npm: prefix + '-npm.tgz', skills: prefix + '-skills.tar.gz'}
  // The checkout may be on a volume that silently ignores chmod and
  // advertises every file as executable. Pack on a native temporary volume.
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'terra-sdk-package-'))
  try {
    for (const name of skillFiles) {
      const file = path.join(root, name)
      if (fs.realpathSync(file) !== file || !fs.statSync(file).isFile())
        throw Error('Unexpected skill package input ' + name)
      const bytes = fs.readFileSync(file)
      checkPackageInput(name, bytes)
      const copy = path.join(stage, name)
      fs.mkdirSync(path.dirname(copy), {recursive: true})
      fs.writeFileSync(copy, bytes)
    }
    archive(downloads, files.skills, stage, skillFiles)
    archive(downloads, files.web, web, webFiles)
    // npm preserves executable bits. Normalize checkout permissions.
    const npmInput = path.join(stage, 'npm')
    fs.mkdirSync(npmInput)
    for (const name of webFiles) {
      const copy = path.join(npmInput, name)
      fs.copyFileSync(path.join(web, name), copy)
      fs.chmodSync(copy, 0o644)
      if (fs.statSync(copy).mode & 0o111)
        throw Error('Cannot clear executable bits for npm. Set TMPDIR to a POSIX filesystem.')
    }
    const [packed] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts',
      '--json', '--pack-destination', stage], {cwd: npmInput, encoding: 'utf8', timeout: 60000}))
    if (packed.name !== '@terra/sdk' || packed.version !== version || packed.files.length !== webFiles.length ||
        !webFiles.every(file => packed.files.some(({path}) => path === file)))
      throw Error('Unexpected npm package inventory')
    fs.copyFileSync(path.join(stage, packed.filename), path.join(downloads, files.npm))
  } finally {
    fs.rmSync(stage, {recursive: true, force: true})
  }
  return files
}

function metadata(downloads, files) {
  const write = (name, data) => fs.writeFileSync(path.join(downloads, name), data)
  const runtime = {id: release.id, abi: release.abi, workerProtocol: release.protocol,
    wasmSha256: release.files['web/terra_sdk.wasm']}
  const inventory = {schema: 'terra.sdk-release.v1', sdk_version: version, targets: Object.keys(files),
    web_release_id: runtime.id, web_abi: runtime.abi, web_worker_protocol: runtime.workerProtocol}
  const sums = []
  const packages = Object.entries(files).map(([kind, file]) => {
    const digest = sha(fs.readFileSync(path.join(downloads, file)))
    inventory[kind + '_archive'] = file
    inventory[kind + '_sha256'] = digest
    sums.push(digest + '  ' + file)
    return {SPDXID: 'SPDXRef-Package-' + kind, name: 'terra-sdk-' + kind, versionInfo: version,
      packageFileName: file, downloadLocation: 'NOASSERTION', filesAnalyzed: false,
      copyrightText: 'NOASSERTION', licenseDeclared: 'MIT', licenseConcluded: 'MIT',
      checksums: [{algorithm: 'SHA256', checksumValue: digest}]}
  })
  const created = new Date(process.env.SOURCE_DATE_EPOCH
    ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now()).toISOString().replace(/\.\d+Z$/, 'Z')
  write('terra-sdk-' + version + '.spdx.json', json({
    spdxVersion: 'SPDX-2.3', dataLicense: 'CC0-1.0', SPDXID: 'SPDXRef-DOCUMENT',
    name: 'Terra SDK ' + version + ' release inventory',
    documentNamespace: 'urn:terra:sdk:' + sha(json([inventory, created])),
    creationInfo: {created, creators: ['Tool: package_sdk.js']},
    documentDescribes: packages.map(pkg => pkg.SPDXID), packages
  }))
  write('release_manifest.json', json(inventory))
  write('SHA256SUMS', sums.join('\n') + '\n')
}

// Publish a clean set even when dist/release contains a previous source archive.
const candidate = fs.mkdtempSync(path.join(root, 'dist/.candidate-'))
try {
  metadata(candidate, packages(candidate))
  let previous
  if (fs.existsSync(releaseDir)) {
    previous = path.join(fs.mkdtempSync(path.join(root, 'dist/previous-')), 'release')
    fs.renameSync(releaseDir, previous)
  }
  try {
    fs.renameSync(candidate, releaseDir)
  } catch (error) {
    if (previous) fs.renameSync(previous, releaseDir)
    throw error
  }
} finally {
  fs.rmSync(candidate, {recursive: true, force: true})
}
console.log('Terra SDK ' + version + ' → dist/release')
