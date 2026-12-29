'use strict'

const {tileKey} = require('./terra_imagery_adapter')
const {mercatorY, MERCATOR_MAX_LATITUDE} = require('./mercator_projection')
const {cameraSnapshot} = require('../camera/terra_camera_snapshot')
const {cameraRay, sphereHit} = require('../camera/camera_rays')

const rad = Math.PI / 180

// Keep the drawable ancestor and the desired screen resolution separate.
// height and targetPixelError are both in physical pixels (including DPR).
function footprint(scene, view) {
  const {adapter, manifest, maxSubGridDepth} = scene
  const {longitudeDegrees:lon, latitudeDegrees:lat} = view.target
  const {source:grid, mercator} = adapter
  if (!grid.maximum_level || mercator && Math.abs(lat) >= MERCATOR_MAX_LATITUDE) return null
  const span = 2 * view.rangeMeters * Math.tan(scene.view.verticalFov / 2)
  const width = 2 * Math.PI * manifest.radius / grid.level_zero_columns * (mercator ? Math.cos(lat*rad) : 1)
  const density = width / span
  const cap = Math.min(grid.maximum_level, maxSubGridDepth + adapter.levelOffset)
  const detail = Math.min(grid.maximum_level, Math.max(1, Math.ceil(Math.log2(
    density * scene.view.height / (grid.tile_size * scene.targetPixelError)))))
  const bridge = Math.min(cap, detail, Math.max(1,Math.ceil(Math.log2(density))))
  return {lon,lat,cap,bridge,detail}
}

function cellAt(adapter, lon, lat, level) {
  const {source:grid, mercator} = adapter
  if (mercator && Math.abs(lat) >= MERCATOR_MAX_LATITUDE) return null
  const rows = grid.level_zero_rows * 2 ** level, cols = grid.level_zero_columns * 2 ** level
  const y = mercator ? mercatorY(lat*rad) : (90-lat)/180
  return {level,row:Math.min(rows-1,Math.floor(y*rows)),column:Math.floor((lon+180)/360*cols)%cols}
}

// Probe the near band first. Intersections use the same camera transform as
// presentation, including heading and aspect. Rays above the horizon miss.
function sampleEdges(scene, view, level, add) {
  const {width,height,verticalFov} = scene.view
  const {heightMeters=0} = view.target
  const camera = cameraSnapshot(scene.manifest, {...view.target, distance:view.rangeMeters,
    targetHeightMeters:heightMeters, tiltRadians:-(view.tiltDegrees||0)*rad, yawRadians:(view.headingDegrees||0)*rad},
    {width,height,fovRadians:verticalFov})
  for (const y of [.88,.5,.12]) for (const x of [.5,.08,.92]) {
    if (x===.5 && y===.5) continue
    const ray = cameraRay(camera,x*width,y*height,width,height,verticalFov)
    const hit = sphereHit(ray,scene.manifest.radius + heightMeters)
    if (hit) add(Math.atan2(hit[0],hit[2])/rad,Math.atan2(hit[1],Math.hypot(hit[0],hit[2]))/rad,level)
  }
}

function flightTiles(scene, views, quality) {
  const tiles = new Map()
  const add = (lon,lat,level,priority=-1) => {
    const tile = cellAt(scene.adapter,lon,lat,level)
    if (!tile) return
    const key = tileKey(tile)
    if (!tiles.has(key)) tiles.set(key,{...tile,key,priority})
  }
  const v = scene.view
  const current = {target:{longitudeDegrees:v.longitude,latitudeDegrees:v.latitude,heightMeters:v.targetHeight},
    rangeMeters:v.range,tiltDegrees:-v.tilt/rad,headingDegrees:v.yaw/rad}
  const poses = [current,...views], points = poses.map(p=>footprint(scene,p))
  // Even a newly selected global mesh can immediately use these center tiles.
  for (const p of points) if (p) add(p.lon,p.lat,p.bridge,1)
  const end = points[points.length-1]
  if (end) {
    // A coarse center covering the approach, followed by progressively
    // closer ancestors. Final full-screen refinement stays with the viewer.
    const landing = Math.max(end.bridge,end.detail-2)
    for (let z=end.bridge+2; z<landing; z+=2) add(end.lon,end.lat,z)
    add(end.lon,end.lat,landing,0)
  }
  for (let i=0; i<poses.length; ++i) {
    const p = points[i]
    if (!p) continue
    if (i<3 || quality!=='performance') sampleEdges(scene,poses[i],p.bridge,add)
    if (quality!=='performance' && p.detail>p.bridge)
      add(p.lon,p.lat,i===poses.length-1 ? p.detail : p.detail-1)
  }
  return [...tiles.values()]
}

function flightImageryReady(scene, view) {
  if (!scene.adapter.global || !scene.view || !scene._st || !scene.preferVisible) return true
  const pool = scene.imageryPool
  if (pool.destroyed || pool.sourceToken !== scene.images) return false
  const p = footprint(scene,view)
  if (!p) return true
  const cell = cellAt(scene.adapter,p.lon,p.lat,scene.adapter.source.maximum_level)
  // A deep resident alone cannot be sampled by the permanent root. Require
  // a drawable bridge as well as detail for the approaching local cut.
  return pool.finestResident(cell,p.cap)?.effectiveLevel >= p.bridge &&
    pool.finestResident(cell)?.effectiveLevel >= Math.max(p.bridge,p.detail-2)
}

module.exports = {flightTiles, flightImageryReady}
