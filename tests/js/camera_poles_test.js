'use strict'

const assert=require('node:assert/strict')
const {LightweightViewerRuntime}=require('../../sdk/js/runtime/lightweight_viewer')
const rad=Math.PI/180, anchor={x:195,y:422,gesture:1}
function create(latitudeDegrees,distance=1e6,tilt=0) {
  const r=Object.create(LightweightViewerRuntime.prototype)
  const camera={model:'orbit',longitudeDegrees:179.98,latitudeDegrees,yawRadians:0,
    tiltRadians:-tilt*rad,distance,targetHeightMeters:0}
  Object.assign(r,{options:{terrain:false},manifest:{radius:6371000,transform:'cylindrical'},
    fovRadians:Math.PI/4,budget:{physicalWidth:780,physicalHeight:1688,cssWidth:390,cssHeight:844},
    camera,groundDemands:{options:{enabled:false}}})
  r.lastFrame=r.guardCamera()
  return r
}
function check(r,point,x,y,limit=.001) {
  const m=r.lastFrame.projectionView
  const dot=i=>m[i]*point[0]+m[i+1]*point[1]+m[i+2]*point[2]+m[i+3]
  const error=Math.hypot(195*(1+dot(0)/dot(12))-x,422*(1-dot(4)/dot(12))-y)
  assert.ok(error<limit,'screen displacement '+error)
  assert.ok(Math.abs(r.camera.latitudeDegrees)<=90 && Math.abs(r.camera.longitudeDegrees)<=180)
}
for (const sign of [-1,1]) {
  for (const lat of [89.8,90]) for (const distance of [10000,1e6,5e6]) {
    for (const [dx,dy,tilt] of [[0,8*sign,0],[8,0,0],[8,0,45]]) {
      const r=create(sign*lat,distance,tilt)
      const ref=r.zoomReference(r.camera,anchor)
      for (let i=1;i<=24;i++) {
        const old=r.lastFrame.viewMatrix, k=i<=12?1:-1
        r.editCamera('pan')
        assert.ok(r.panGround(k*dx,k*dy,anchor))
        r.lastFrame=r.guardCamera()
        const current=r.lastFrame.viewMatrix
        assert.ok(old[0]*current[0]+old[1]*current[1]+old[2]*current[2]>.999,'view flipped crossing a pole')
        const n=Math.min(i,24-i)
        check(r,ref.point,anchor.x+dx*n,anchor.y+dy*n,.1)
        assert.equal(r.camera.distance,distance)
        assert.equal(r.camera.tiltRadians,-tilt*rad)
      }
    }
  }
  const zoom=create(sign*89.8)
  const ref=zoom.zoomReference(zoom.camera,{x:275,y:422})
  for (const k of [.65,1/.65]) {
    const camera=zoom.editCamera('zoom')
    camera.distance*=k
    zoom.reanchorZoom(camera,ref)
    zoom.lastFrame=zoom.guardCamera()
    check(zoom,ref.point,ref.x,ref.y)
  }
  assert.ok(Math.abs(zoom.camera.yawRadians)<1e-7)
  const mid=create(sign*45)
  mid.editCamera('pan')
  mid.panGround(65,0,anchor)
  mid.guardCamera()
  assert.equal(mid.camera.yawRadians,0)
}
