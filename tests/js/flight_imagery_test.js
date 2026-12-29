'use strict'

const assert = require('node:assert/strict')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')

const start = {width:1040, height:694, verticalFov:Math.PI/6, model:0, longitude:115.276165,
  latitude:40.972906, range:18000, targetHeight:1248, tilt:-.26, yaw:0}
const source = {}, images = {}, spec = {source, images, camera:start, viewRestricted:true, hasBaseRing:true}
let cancels = 0
const scene = Object.assign(Object.create(TerrainScene.prototype),{
  source, images, preferVisible:true, flightActive:true, manifest:{radius:6378000,transform:'cylindrical'},
  pipeline:{rootCut:{spec}, rootForImages:()=>({spec}), renderHAL:{webgl2:true}},
  selectionProjection:{camera:start},view:start,groundGrid:{},navigation:{version:2},
  cancelImagery(){ ++cancels }, scheduleFrame(){}
})

// A small movement during flight must not drop the local cut or its image work.
scene.preview({...start, range:22000, latitude:40.971})
assert(scene.frame.reusesProjection(spec,false))
assert.equal(cancels,0)
assert(!scene.frame.reusesProjection({...spec,images:{}},false))
assert(!scene.frame.reusesProjection({...spec,source:{}},false))
assert(!scene.frame.reusesProjection({...spec,viewVersion:1},true))
const oblique = {...start,tilt:-1.2,yaw:Math.PI}
scene.preview(oblique)
assert(!scene.frame.reusesProjection({...spec,hasBaseRing:false,camera:{...oblique,yaw:0}},false))
scene.preview({...start,longitude:114.565135,latitude:38.145693,range:32000})
assert(!scene.frame.reusesProjection(spec,false))
assert.equal(cancels,1)

const {maximumBoundLevel} = require('../../sdk/js/imagery/imagery_credits')
const {flightTiles,flightImageryReady} = require('../../sdk/js/imagery/flight_imagery')
const binding = level => ({textureKey:'imagery/2/'+level+'/0/0'})
const cut = {visible:[{bindings:[binding(0)]}],resolved:[{bindings:[binding(11)]}]}
assert.equal(maximumBoundLevel(null),null)
assert.equal(maximumBoundLevel({visible:[]}),null)
assert.equal(maximumBoundLevel(cut),0)
cut.visible[0].subtiles = [{...binding(8),previousTextureKey:binding(5).textureKey,mix:0}]
assert.equal(maximumBoundLevel(cut),5)
cut.visible[0].subtiles[0].mix = .5
assert.equal(maximumBoundLevel(cut),8)

const grid = {level_zero_columns:2,level_zero_rows:1,maximum_level:17,tile_size:256}
const view = {target:{longitudeDegrees:180,latitudeDegrees:0},rangeMeters:18000}
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const pool = new ImageryResidencyPool({sourceToken:images,maximumTextureBytes:16*1024*1024})
Object.assign(scene,{adapter:{global:true,levelOffset:1,source:grid},maxSubGridDepth:6,
  imageryPool:pool,_st:{},_mt:new Set(),_nw:new Set(),_pret:new Set(),imageryJobs:new Set(),mipmaps:false,
  targetPixelError:1.25,view:{...start,latitude:0,longitude:180,targetHeight:0,tilt:0},poolSlots:new Map()})
scene.pipeline.poolTextureCapacity = () => ({availableBytes:16e6})
const views = [view,view,view]
const tiles = flightTiles(scene,views,'balanced')
assert.equal(tiles[0].key,'7/64/0')
assert(tiles.some(t=>t.column===255 && t.level===7),'crosses antimeridian')
assert.deepEqual(tiles.filter(t=>!t.column).map(t=>t.level).filter((z,i,a)=>i===a.indexOf(z)),[7,9,11,12,13])
const doubled = {...scene,view:{...scene.view,height:1388,width:2080},targetPixelError:2.5}
assert.deepEqual(flightTiles(doubled,views,'balanced'),tiles,'DPR applies to both viewport and target')
const wide = {...view,rangeMeters:400000,tiltDegrees:70,headingDegrees:80}
assert.notDeepEqual(flightTiles(scene,[wide],'balanced'),flightTiles(scene,[{...wide,tiltDegrees:0}],'balanced'))
const south = {...view,target:{longitudeDegrees:-180,latitudeDegrees:-90}}
assert(flightTiles(scene,[south],'performance').some(t=>t.key==='7/127/0'))
const mercator = {...scene,adapter:{global:true,levelOffset:2,mercator:true,source:{...grid,level_zero_columns:1}}}
const polar = {target:{longitudeDegrees:0,latitudeDegrees:86},rangeMeters:20000}
assert(flightImageryReady(mercator,polar))
assert(flightTiles(mercator,[polar,wide],'performance').every(t=>t.row>=0 && t.row<2**t.level))

// A resident L11 on its own does not help an L7 mesh.
const admit = level=>pool.admitTile({level,row:2**(level-1),column:0,handle:{level}})
admit(11)
assert(!scene.flightImageryReady(view))
admit(7)
assert(scene.flightImageryReady(view))
pool.retireTile(pool.getResident(7,64,0),'replaced')
pool.retireTile(pool.getResident(11,1024,0),'replaced')

// Descent progressively restores the final mesh and imagery anchors.
let selected
scene.navigation.setView = (v,threshold,options) => {selected = {threshold,options}}
scene.flightProgress = .9
scene.selectTerrain(start,.001)
assert(selected.threshold>.001 && selected.threshold<.006)
scene.flightProgress = 1
scene.selectTerrain(start,.001)
assert.equal(selected.threshold,.001)

async function verifyBudget() {
  const requests = []
  scene._admit = (p,tile,priority,work,options) => {
    assert.equal(p,pool)
    assert(options.noEvict)
    let resolve
    const promise = new Promise(r=>{resolve=r})
    requests.push({tile,work,priority,finish:()=>resolve({admitted:true})})
    return work.wait({promise,cancel:()=>resolve({admitted:false})})
  }
  const stop = async () => {
    scene.stopFlightPreview()
    await Promise.all(scene.imageryJobs)
    assert.equal(scene.imageryJobs.size,0)
    assert(requests.every(({work})=>work.cancelled && !work.handles.size))
    requests.length=0
  }
  for (const [quality,expected] of [['performance',2],['balanced',4],['quality',6]]) {
    scene.previewFlight(views,quality)
    scene.previewFlight(views,quality)
    assert.equal(requests.length,expected)
    assert.equal(new Set(requests.map(r=>r.tile.key)).size,expected)
    assert.equal(requests[0].priority,1)
    await stop()
  }
  // A refresh cancels the obsolete plan while preserving matching work.
  scene.previewFlight(views,'balanced')
  const first=requests[0]
  delete scene.cancelImagery
  scene.cancelImagery(true)
  scene._flightTiles(tiles,true,8)
  assert.equal(requests.length,8)
  assert(!first.work.cancelled)
  assert.equal(requests.filter(r=>r.tile.key===first.tile.key).length,1)
  await stop()
  // Over the lifetime of a long flight the rolling window can exceed 32.
  for(let i=0;i<15;i++){
    scene.previewFlight([{...view,target:{longitudeDegrees:i*12,latitudeDegrees:41}}],'balanced')
    for(const r of requests.slice(-4))r.finish()
    await Promise.all(scene.imageryJobs)
  }
  assert(new Set(requests.map(r=>r.tile.key)).size>32)
  requests.length=0
  scene.stopFlightPreview()
  // Under pressure keep the center bridge. A full pool can only retire old history.
  pool.gpuTextureBytes=pool.maximumTextureBytes*.9
  scene.previewFlight(views,'balanced')
  assert(requests.length && requests.every(r=>r.priority>=0))
  await stop()
  pool.gpuTextureBytes=pool.maximumTextureBytes
  let protectedKeys
  pool.evictForBytes=(_,opts)=>{protectedKeys=opts.excludeKeys}
  scene.previewFlight(views,'balanced')
  assert(protectedKeys.has(tiles[0].key))
  assert.equal(requests.length,0)
  await stop()
}
verifyBudget().then(()=>console.log('Flight projection, coverage, rolling budgets and handoff passed'),
  error=>{console.error(error);process.exitCode=1})
