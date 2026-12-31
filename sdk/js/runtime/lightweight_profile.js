'use strict'

const desktopWeb = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB

const MiB = 1048576
const presets = Object.freeze({
  mini: {dpr: 1.75, sse: 1.8, wasm: 36, input: 8, cpu: 48, geometry: 12, textures: 36, tiles: 96, records: 5, heights: 15, maxHorizonFragments: 48},
  desktop: {dpr: 2, sse: 1.25, wasm: 160, input: 16, cpu: 184, geometry: 80, textures: 192, tiles: 384, records: 20, heights: 80, maxHorizonFragments: 150}
})
const decodeConcurrency = Object.freeze({desktop: 6, mini: 2})

// Resolve the legacy spelling before either the browser or the terrain
// runtime selects transports, scheduling and grid-dependent resource limits.
function profileName(name = 'desktop') {
  if (name === 'mobile') return 'desktop'
  if (!Object.prototype.hasOwnProperty.call(presets, name)) throw Error('Unknown terrain quality profile')
  return name
}

function cap(options, key, fallback) {
  if (options[key] === undefined) return fallback
  if (!Number.isSafeInteger(options[key]) || options[key] <= 0) throw Error('Invalid ' + key)
  return Math.min(options[key], fallback)
}

// Record storage holds decoded int32 grids. Use measured working sets instead
// of multiplying every budget by N². The mesh and texture pools share surface.
const desktopGrids = {
  128: {...presets.desktop, records:48, geometry:128, textures:224, tiles:672, surface:288},
  256: {...presets.desktop, records:96, heights:112, wasm:256, cpu:296, input:32,
    geometry:240, textures:256, tiles:768, surface:416}
}

function lightweightProfile(requested, options = {}, dimension = 64) {
  const name = profileName(requested)
  const browserDesktop = desktopWeb && name === 'desktop'
  const grid = browserDesktop && (dimension === 128 || dimension === 256) ? desktopGrids[dimension] : null
  const value = grid || presets[name]
  const framebufferBytes = (name === 'mini' ? 6 : 32) * MiB
  const baselineTotal = (value.cpu + (name === 'desktop' ? 200 : value.geometry + value.textures)) * MiB
  // Keep separate CPU headroom for transfer/Worker jobs and GPU feedback.
  const baseDesktopTotal = (value.cpu + (grid ? grid.surface : 216)) * MiB + framebufferBytes
  const desktopSurfaceTotal = baseDesktopTotal + 24 * MiB
  const defaultTotal = browserDesktop ? desktopSurfaceTotal + 24 * MiB : baselineTotal
  const total = cap(options, 'maximumResourceBytes', defaultTotal)
  const feedbackGpu = browserDesktop ? Math.max(0, total - desktopSurfaceTotal) : 0
  const extraCpu = browserDesktop ? Math.max(0, total - baseDesktopTotal - feedbackGpu) : 0
  const cpu = Math.floor(value.cpu * MiB * Math.min(total, baselineTotal) / baselineTotal) + extraCpu
  const gpu = total - cpu - framebufferBytes
  const surfaceGpu = gpu - feedbackGpu
  const input = Math.min(value.input * MiB + Math.floor(extraCpu / 3), Math.floor(cpu / 6))
  const wasm = Math.min(value.wasm * MiB, Math.floor((cpu - input) / 65536) * 65536)
  if (wasm < 16 * MiB || gpu <= 0) throw Error('Resource budget cannot hold the initial terrain instance and framebuffer')
  const geometry = cap(options, 'maximumTerrainMeshBytes', Math.min(value.geometry * MiB, surfaceGpu))
  const textures = cap(options, 'maximumImageryBytes', Math.min(value.textures * MiB, surfaceGpu))
  const residentInput = name === 'desktop'
    ? (input >= 16 * MiB ? Math.floor(input / 2) : input >= 8 * MiB ? Math.floor(input / 4) : 0)
    : (input >= 8 * MiB ? Math.floor(input / 4) : 0)
  const maximumConcurrentDecodes = decodeConcurrency[name]
  // Wider HTTP/2 or sharded GET windows are opt-in. Physical requests still
  // reserve the full encoded response workspace and share the same CPU cap.
  const imageryConcurrentRequests = cap(options, 'maximumTextureRequests',
    browserDesktop && options.maximumTextureRequests !== undefined ? 48 : name === 'desktop' ? 8 : 4)
  const terrainConcurrentRequests = cap(options, 'maximumTerrainRequests', name === 'desktop' ? 8 : 3)
  const maxHorizonFragments = cap(options, 'maxHorizonFragments', value.maxHorizonFragments)
  return {name, framebufferBytes, dpr: value.dpr, sse: value.sse, maxHorizonFragments,
    core: {maximumMemoryBytes: wasm, recordBytes: Math.min(geometry, value.records * MiB, Math.floor(grid ? wasm * value.records / value.wasm : wasm / 5)),
      heightBytes: Math.min(geometry * 2, value.heights * MiB, Math.floor(wasm / 2)), maximumNodes: 8192},
    pipeline: {preferVisible: name === 'desktop', retainGeometry: name === 'desktop', retainTextures: name === 'desktop', maximumCpuBytes: cpu, maximumInputBytes: input,
      maximumResidentInputBytes: residentInput, maximumEntries: name === 'desktop' ? 8192 : 4096,
      maximumGpuBytes: gpu, maximumSurfaceGpuBytes: surfaceGpu, maximumGeometryBytes: geometry,
      maximumTextureBytes: textures, maximumTiles: browserDesktop && !grid ? 512 : value.tiles, maximumCpuAssets: 256,
      maximumUploadBatch: name === 'desktop' ? 16 : 4, maxHorizonFragments,
      ...(desktopWeb && name === 'desktop' ? {maximumSurfacePreparations: 16} : {}),
      maximumConcurrentDecodes, imageryConcurrentRequests, terrainConcurrentRequests,
      maximumConcurrentRequests: imageryConcurrentRequests, mipmaps: name === 'desktop'}}
}
module.exports = {lightweightProfile, profileName, decodeConcurrency}
