'use strict'

const fs = require('node:fs')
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
const downloads = path.join(root, 'dist/release')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const json = data => JSON.stringify(data, null, 2) + '\n'
const write = (name, data) => {
  const file = path.join(downloads, name)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, data)
}

if (require(path.join(web, 'manifest.json')).version !== version)
  throw Error('Web and package.json versions differ')
const sources = require('../sources.json')
if (sources.version !== version) throw Error('Update the SDK source inventory for this version')

function archive(name, base, members) {
  execFileSync('tar', ['--sort=name', '--format=gnu', '--mtime=@0', '--owner=0', '--group=0',
    '--numeric-owner', '--mode=644', '-czf', path.join(downloads, name), '-C', base, '--', ...members])
}

function packages() {
  const prefix = 'terra-sdk-' + version
  const files = {web: prefix + '-web.tar.gz', npm: prefix + '-npm.tgz', source: prefix + '-source.tar.gz'}
  fs.mkdirSync(downloads, {recursive: true})
  const stage = fs.mkdtempSync(path.join(root, 'dist/source-'))
  try {
    // Preserve the standalone SDK's build instructions and explicit file set.
    // The repository README and site are not part of the lightweight SDK.
    for (const name of Object.keys(sources.files)) {
      const file = path.join(root, name === 'README.md' ? 'scripts/source_README.md' : name)
      if (!file.startsWith(root + path.sep) || fs.realpathSync(file) !== file)
        throw Error('Unexpected source path ' + name)
      const bytes = fs.readFileSync(file)
      checkPackageInput(name, bytes)
      sources.files[name] = sha(bytes)
      fs.mkdirSync(path.dirname(path.join(stage, name)), {recursive: true})
      fs.writeFileSync(path.join(stage, name), bytes)
    }
    fs.writeFileSync(path.join(stage, 'sources.json'), json(sources))
    archive(files.source, stage, [...Object.keys(sources.files), 'sources.json'])
    archive(files.web, web, webFiles)
    // npm preserves executable bits. Normalize the temporary copy to the
    // original 0.2.0 npm archive modes, independent of checkout permissions.
    const npmInput = path.join(stage, 'npm')
    fs.mkdirSync(npmInput)
    for (const name of webFiles) {
      const copy = path.join(npmInput, name)
      fs.copyFileSync(path.join(web, name), copy)
      fs.chmodSync(copy, version === '0.2.0' ? 0o755 : 0o644)
    }
    const [packed] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts',
      '--json', '--pack-destination', stage], {cwd: npmInput, encoding: 'utf8', timeout: 60000}))
    if (packed.name !== '@terra/sdk' || packed.version !== version || packed.files.length !== webFiles.length ||
        !webFiles.every(file => packed.files.some(({path}) => path === file)))
      throw Error('Unexpected npm package inventory')
    fs.renameSync(path.join(stage, packed.filename), path.join(downloads, files.npm))
  } finally {
    fs.rmSync(stage, {recursive: true, force: true})
  }
  return files
}

function metadata(files) {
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

metadata(packages())
console.log('Terra SDK ' + version + ' → dist/release')
