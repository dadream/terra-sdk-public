'use strict'

const assert = require('node:assert/strict')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')
const {frustumVisibility} = require('../../sdk/js/terrain/imagery_error')
const {surfaceMethods} = require('../../sdk/js/runtime/frame_surfaces')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {ImageryAdapter} = require('../../sdk/js/imagery/terra_imagery_adapter')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {previewLevel} = require('../../sdk/js/imagery/imagery_planner')

const camera = {model:0, longitude:115, latitude:40, targetHeight:1200, range:18000,
  width:1040, height:694, verticalFov:Math.PI/6, tilt:0, yaw:0}
const source = {}, images = {}

// A complete L10 bridge for the former footprint says nothing about a
// newly exposed cell with an L11 resident and no intermediate ancestors.
{
  const pool = new ImageryResidencyPool({sourceToken:images, imageryVersion:1, epoch:0,
    maximumTextureBytes:8*1048576, tileSize:256, mipmaps:false})
  const admit = (level,row,column) => pool.admitTile({level,row,column,handle:{level}}).slot
  admit(0,0,0)
  admit(10,0,0)
  const fine = admit(11,20,20)
  pool.uniformViews = [{camera,level:12,error:1.25,tiles:[{level:12,row:0,column:0}]}]
  const view = {...camera,range:camera.range*4}
  assert.equal(previewLevel(pool,view).ceiling,10)
  const adapter = new ImageryAdapter({id:'test',kind:'global-geodetic',minimum_level:0,maximum_level:17,
    matrix_level_offset:1,tile_size:256,level_zero_columns:2,level_zero_rows:1,bounds:[[-180,-90],[180,90]]})
  const tileResolver = new TileBindingResolver({pool,adapter})
  const draw = {quadrantCells:[0,1,2,3].map(q=>({level:12,row:40+(q>>1),column:40+(q&1)}))}
  const native = {...draw,anchor:[10,20,20],subtileCapable:true,uvPattern:0}
  const plan = {state:'displayed',pinnedByName:new Map(),resolved:[draw,native],
    spec:{camera,images,dynamicBindings:true,resources:[],draws:[draw,native].map(d=>({...d,bindings:new Array(4)}))}}
  const scene = Object.assign(Object.create(TerrainScene.prototype),{
    adapter,tileResolver,imageryPool:pool,preferVisible:true,flightActive:true,
    imageryProjection:{camera:view},_cwr:new WeakMap(),_tc:new Set(),_pf:0,
    pipeline:{displayedCut:plan,rootForImages:()=>null}
  })
  scene._bindP(pool)
  function check(time,level) {
    scene._resB(plan,{time})
    assert(draw.bindings.every(b=>b.texture.level===level))
    assert.equal(native.subtiles[0].texture.level,level)
  }
  check(0,11)
  scene.flightActive=false
  check(200,0) // Ordinary pullbacks retain their uniform preview.
  scene.routeActive=true
  scene.imageryProjection={camera:{...view,longitude:view.longitude+.01}}
  check(300,11)
  scene.routeActive=false
  scene.flightActive=true
  scene.imageryProjection={camera:{...view}}
  check(400,11)
  const bridge = admit(7,1,1)
  check(600,7) // Honor the ceiling whenever it has non-root coverage.
  pool.retireTile(bridge,'replaced')
  assert(draw.bindings.every(b=>b.texture===fine.handle))
  assert.equal(native.subtiles[0].texture,fine.handle)
  pool.retireTile(fine,'replaced')
  check(800,0)
  plan.spec.release()
  scene._us()
  tileResolver.destroy()
  pool.destroy()
}

// Overlapping pivots alone cannot prove that an enlarged view still fits.
{
  const spec = {source,images,camera,viewRestricted:true,hasBaseRing:true}
  const scene = Object.assign(Object.create(TerrainScene.prototype),{
    source,images,preferVisible:true,flightActive:true,manifest:{radius:6378000,transform:'cylindrical'},
    pipeline:{rootCut:{spec},rootForImages(){return this.rootCut},renderHAL:{webgl2:true,setViewport(){}}},
    groundGrid:{},navigation:{version:1},cancelImagery(){},scheduleFrame(){}
  })
  const reuse = (changes,cut=spec) => {
    scene.preview({...camera,...changes})
    return scene.frame.reusesProjection(cut,false)
  }
  assert(reuse({range:22000,latitude:40.001}))
  assert(!reuse({range:72000},{...spec,hasBaseRing:false}))
  assert(reuse({range:72000})) // The near view still fits its ring.
  const wide = {...camera,verticalFov:Math.PI/3,width:1260,height:700,range:150000}
  assert(!reuse({...wide,range:4*wide.range},{...spec,camera:wide}))
  assert(!reuse({range:1200000}))
  assert(!reuse({range:500000,width:3000}))
  assert(!reuse({tilt:-1.4}))
  const edge = {...camera,longitude:179.999}
  assert(reuse({longitude:-179.999},{...spec,camera:edge}))
  scene.flightActive=false
  scene.routeActive=true
  scene.selectionProjection={camera:edge}
  reuse({longitude:-179.999})
  assert(scene.frame.selectionOverlaps)
  reuse({longitude:115})
  assert(!scene.frame.selectionOverlaps)
  assert(reuse({range:1200000}))
}

// Culling changes only the submitted array. A returning root uses its
// current origin and binding even if its old visibility flag was false.
{
  const draw = bounds => ({bounds,visible:false,origin:[0,0,0],anchorOrigin:[100,0,0]})
  const a=draw([100,0,0,110,1,1]), b=draw(null)
  const root={root:true,resolved:[a,b],visible:[],spec:{}}
  const pipeline={displayedCut:root,rootCut:root,renderHAL:{poll(){},drawBatch(){return true}}}
  function submit(shift) {
    const matrix=[1,0,0,shift,0,1,0,0,0,0,1,0,0,0,0,1]
    assert(surfaceMethods.renderFrame.call(pipeline,{eyeOrigin:[-shift,0,0],visible:()=>false,
      intersectsBounds:frustumVisibility(matrix)}))
    return root.visible.slice()
  }
  assert.deepEqual(submit(0),[a,b]) // A fixed root image keeps the full permanent mesh.
  root.spec.residentRoot=true
  assert.deepEqual(submit(0),[b])
  assert.deepEqual(submit(-84),[a,b]) // Within the frustum plane tolerance.
  assert.deepEqual(submit(0),[b])
  assert.deepEqual(submit(-105),[a,b])
  assert.deepEqual(a.origin,[-5,0,0])
  assert.deepEqual(root.resolved,[a,b])
}
console.log('Flight pullback, local cut footprint and reversible root culling passed')
