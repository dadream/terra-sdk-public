'use strict'

const assert = require('node:assert/strict')
const {TerraViewer, createTmsImagerySource} = require('../../sdk/js/api/viewer_api')
const {LightweightViewerRuntime, modelManifest} = require('../../sdk/js/runtime/lightweight_viewer')
const {lightweightProfile} = require('../../sdk/js/runtime/lightweight_profile')
const {referenceManifest} = require('../../sdk/js/terrain/reference_sphere')

const initial = Math.PI / 4, narrow = 2 * Math.atan(Math.tan(initial / 2) / 2)
const eye = {schema:'terra.eye-view.v1', mode:'globe', headingDegrees:90, pitchDegrees:-45,
  position:{longitudeDegrees:101.5, latitudeDegrees:30, heightMeters:4400}}
const fixed = {...eye, fixedPosition:true}
const moved = {...fixed, position:{...eye.position, longitudeDegrees:101.6}}
const animated = {animate:true, durationMs:200}

// Run camera, clearance, viewport and projection code with a deterministic frame clock.
// Record the actual inputs handed to terrain selection without requesting tiles.
function harness() {
  const imagery = createTmsImagerySource({id:'roots', url:'https://example.test/{z}/{x}/{y}'})
  const options = {mode:'globe', terrain:false, imagery, canvas:{}, verticalFovRadians:initial}
  const manifest = modelManifest(referenceManifest(options), options)
  const runtime = new LightweightViewerRuntime(options, {}, manifest, lightweightProfile('desktop'))
  const frames = new Set()
  let now = 0
  runtime.frameClock = {
    now:() => now, markCamera() {}, submitCameraPreview() {}, cancelWork() {},
    setPaused() {}, destroy() {},
    enqueueWork(_, fn) { fn(now) },
    request(_, fn) { frames.add(fn); return fn },
    cancel(fn) { frames.delete(fn) }
  }
  runtime.hal = {maximumTextureSize:4096}
  runtime.tasks = {}
  runtime.updateViewport({width:800, height:450, devicePixelRatio:2})
  runtime.camera = runtime.createInitialCamera()
  runtime.scene = {
    navigation:{version:1}, pause() {}, resume() {}, destroy() {},
    pipeline:{surfaceEpoch:1, displayedCut:{spec:{id:1, revision:1}, visible:[{}]}},
    preview(view, snapshot) { this.view = view; return snapshot },
    setView(view, threshold, budget, snapshot) { Object.assign(this, {view, threshold, snapshot}) }
  }
  runtime.refresh()
  function advance(ms) {
    now += ms
    for (const frame of [...frames]) if (frames.delete(frame)) frame()
  }
  return {viewer:new TerraViewer(runtime), runtime, advance}
}

async function run() {
  const {viewer, runtime, advance} = harness()
  const {camera} = viewer, {scene} = runtime
  const orbit = camera.getView(), threshold = scene.threshold
  viewer.route = {coordinates:[[101.5,30],[101.6,30.1]]}
  const routeView = viewer.getRouteView()
  function checkDefault() {
    assert.throws(() => camera.setVerticalFovRadians(narrow), {code:'invalid_camera_change'})
    assert.equal(camera.getVerticalFovRadians(), initial)
    assert.equal(scene.view.verticalFov, initial)
    assert.equal(scene.threshold, threshold)
  }
  checkDefault()
  camera.setView(eye)
  assert.deepEqual(camera.getView(), eye)
  checkDefault()
  assert.throws(() => camera.setView(fixed, animated))
  assert.throws(() => camera.setView({...eye, fixedPosition:'false'}))
  camera.setView(fixed)
  assert.deepEqual(camera.getView(), fixed)
  runtime.present(scene.snapshot)
  const pixel = {x:440, y:250}, ground = viewer.pickGround(pixel)
  assert(ground)
  const changes = []
  runtime.options.onCameraEvent = (type, event) => {
    if (type === 'camerachange') changes.push(event.verticalFovRadians)
  }
  camera.setVerticalFovRadians(narrow)
  const snapshot = scene.snapshot
  camera.setVerticalFovRadians(narrow)
  assert.equal(scene.snapshot, snapshot)
  assert.deepEqual(changes, [narrow])
  assert.equal(camera.getVerticalFovRadians(), narrow)
  assert.deepEqual(camera.getView(), fixed)
  assert.deepEqual(viewer.getRouteView(), routeView)
  assert.equal(scene.view.verticalFov, narrow)
  assert(Math.abs(scene.threshold / threshold - .5) < 1e-8)
  // Between proposal and presentation the old frame may be invalidated, but
  // it must never be picked through the new lens.
  const pending = viewer.pickGround(pixel)
  if (pending) assert.deepEqual(pending.coordinate, ground.coordinate)
  runtime.present(scene.snapshot)
  const projected = viewer.project(ground.coordinate)
  assert(projected.visible && Math.hypot(projected.x - 480, projected.y - 275) < .01)
  const back = viewer.pickGround(projected)
  assert(Math.hypot(back.longitudeDegrees - ground.longitudeDegrees, back.latitudeDegrees - ground.latitudeDegrees) < 1e-7)

  for (const value of [NaN, Infinity, -1, 0, Number.MIN_VALUE, Math.PI - 1e-9, Math.PI, 4, '0.5', null])
    assert.throws(() => camera.setVerticalFovRadians(value), {code:'invalid_camera_change'})
  assert.deepEqual(changes, [narrow])
  assert.throws(() => camera.zoomBy(.5))
  assert.throws(() => camera.setView(eye, animated))
  assert.throws(() => camera.setView(moved, animated))
  const walk = camera.walkBy({forwardMeters:1})
  assert(!camera.getWalkState().pending)
  await assert.rejects(walk, {code:'camera_walk_failed'})
  assert.equal(camera.getVerticalFovRadians(), narrow)
  assert.deepEqual(camera.getView(), fixed)
  camera.setView({...fixed, headingDegrees:150}, animated)
  advance(100)
  const mid = camera.getView()
  assert(mid.fixedPosition && mid.headingDegrees > eye.headingDegrees && mid.headingDegrees < 150)
  assert.deepEqual(mid.position, fixed.position)
  advance(100)
  assert.equal(camera.getView().headingDegrees, 150)
  assert.equal(camera.getVerticalFovRadians(), narrow)
  camera.orbitBy({headingDegrees:-10, tiltDegrees:5})
  const turned = camera.getView()
  assert(turned.fixedPosition && Math.abs(turned.headingDegrees - 140) < 1e-8)
  assert.deepEqual(turned.position, fixed.position)
  camera.topDown()
  camera.setView(camera.getView())
  assert.deepEqual(camera.getView().position, fixed.position)
  assert.equal(camera.getVerticalFovRadians(), narrow)
  camera.setView(moved)
  assert.deepEqual(camera.getView(), moved)

  camera.setVerticalFovRadians(narrow)
  camera.setView({...eye, fixedPosition:false})
  assert.deepEqual(camera.getView(), eye)
  checkDefault()
  const ordinaryWalk = camera.walkBy({forwardMeters:1})
  assert.throws(() => camera.setVerticalFovRadians(narrow), {code:'invalid_camera_change'})
  assert(camera.getWalkState().pending)
  camera.stopWalking()
  await assert.rejects(ordinaryWalk, {code:'camera_walk_cancelled'})
  for (const leave of [() => camera.setView(orbit), () => camera.reset()]) {
    camera.setView(fixed)
    camera.setVerticalFovRadians(narrow)
    leave()
    assert.deepEqual(camera.getView(), orbit)
    checkDefault()
  }
  camera.zoomBy(.8)
  assert(Math.abs(camera.getView().rangeMeters / orbit.rangeMeters - .8) < 1e-8)

  // A paused display can retain a previously fixed pose while another view
  // is queued. A stale frame must never grant permission for the next view.
  for (const next of [eye, orbit]) {
    camera.setView(fixed)
    camera.setVerticalFovRadians(narrow)
    viewer.pause()
    if (next === orbit) camera.reset()
    else camera.setView(next)
    assert.throws(() => camera.setVerticalFovRadians(narrow), {code:'invalid_camera_change'})
    viewer.resume()
    assert.deepEqual(camera.getView(), next)
    checkDefault()
  }
  // Gestures after a queued model change must edit that pose. The displayed
  // frame and its pick ray stay valid until rendering resumes.
  runtime.present(scene.snapshot)
  viewer.pause()
  const displayed = scene.view, hit = viewer.pickGround(pixel)
  assert(hit)
  camera.setView(fixed)
  camera.setVerticalFovRadians(narrow)
  camera.orbitBy({headingDegrees:3})
  assert.equal(camera.getView().fixedPosition, true)
  assert.throws(() => camera.zoomBy(.8), {code:'invalid_camera_change'})
  assert.equal(scene.view, displayed)
  assert.deepEqual(viewer.pickGround(pixel).coordinate, hit.coordinate)
  viewer.resume()
  assert.deepEqual(camera.getView().position, fixed.position)
  assert(Math.abs(camera.getView().headingDegrees - 93) < 1e-8)
  assert.equal(scene.view.verticalFov, narrow)
  viewer.pause()
  camera.reset()
  camera.orbitBy({headingDegrees:-5})
  assert.throws(() => camera.setVerticalFovRadians(narrow), {code:'invalid_camera_change'})
  viewer.resume()
  assert.deepEqual(camera.getView(), {...orbit, headingDegrees:-5})
  checkDefault()
  camera.setView(fixed)
  camera.setVerticalFovRadians(narrow)
  viewer.resize({width:400, height:225, devicePixelRatio:1})
  assert.equal(scene.view.verticalFov, narrow)
  assert(Math.abs(scene.threshold / threshold - 1) < 1e-8)
  camera.setVerticalFovRadians(initial)
  assert(Math.abs(scene.threshold / threshold - 2) < 1e-8)
  await viewer.destroy()
  assert.throws(() => camera.setVerticalFovRadians(narrow))
  console.log('Fixed eye field of view, terrain selection, picking and camera transitions passed')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
