'use strict'

const assert = require('node:assert/strict')
const {TerraCameraMotionController} = require('../../sdk/js/camera/terra_camera_motion')

const start = {schema:'terra.view-state.v2', mode:'globe',
  target:{longitudeDegrees:115.276165, latitudeDegrees:40.972906, heightMeters:1248},
  rangeMeters:18000, headingDegrees:10, tiltDegrees:15}
const destination = [114.565135, 38.145693, 74]

function clock(options = {}) {
  let now = 0, nextFrame, view = start
  const frames = [], previews = [], states = []
  const controller = new TerraCameraMotionController({
    getView() { return view },
    setView(value) { view = value; frames.push(value) }
  }, {
    radius:6371000, verticalFovRadians:Math.PI/6, now:() => now,
    requestFrame(fn) { assert.equal(nextFrame, undefined); nextFrame = fn; return fn },
    cancelFrame(fn) { assert.equal(nextFrame, fn); nextFrame = undefined },
    onState(state) { states.push(state) },
    onFlightPreview(views, quality) {
      assert.equal(states.at(-1).mode, 'flying')
      assert.equal(states.at(-1).paused, false)
      previews.push({views,quality})
    },
    ...options
  })
  function advance(ms) {
    now += ms
    const fn = nextFrame
    nextFrame = undefined
    if (fn) fn()
    return view
  }
  return {controller, frames, previews, states, advance}
}

// Predictions and rendering follow the same exact path, with no extra camera writes.
for (const path of ['direct','arc','staged']) {
  const {controller,frames,previews,advance} = clock()
  controller.flyTo(destination, {path,durationMs:1000,rangeMeters:32000,cruiseRangeMeters:850000,quality:'performance'})
  advance(0)
  assert.equal(frames.length,1)
  const {views,quality} = previews[0]
  assert.equal(quality,'performance')
  advance(100)
  assert.equal(previews.length,1)
  assert.deepEqual(advance(200),views[0])
  const mid = advance(200)
  if (path !== 'direct') assert.equal(mid.rangeMeters,850000)
  assert.deepEqual(advance(300),views[1])
  assert.deepEqual(advance(200),views[2])
  assert.deepEqual(views[2].target, {longitudeDegrees:destination[0], latitudeDegrees:destination[1], heightMeters:74})
  assert.equal(controller.state().reason,'flying_complete')
  assert.equal(previews.length,4)
}

{
  const {controller,previews,advance} = clock()
  controller.flyTo(destination,{durationMs:1000})
  assert.equal(controller.state().path,'staged')
  assert.equal(controller.state().quality,'balanced')
  assert.equal(controller.state().prefetch,true)
  const top = advance(250)
  assert(top.rangeMeters > 740000 && top.rangeMeters < 750000)
  assert.equal(top.tiltDegrees,0)
  assert.equal(previews.length,1)
  advance(750)
  controller.flyTo(destination,{path:'direct',durationMs:1000})
  advance(500)
  assert.equal(previews.length,1,'Fixed pivot must not prefetch')
  controller.flyTo([110,39],{path:'direct',durationMs:1000,rangeMeters:120000,prefetch:false,easing:'linear'})
  assert.equal(advance(250).rangeMeters,39000)
  assert.equal(previews.length,1)
  for (const bad of [{quality:'stale'},{easing:'slow'},{prefetch:1},{maxWaitMs:Infinity},{cruiseRangeMeters:0}]) {
    assert.throws(()=>controller.flyTo(destination,bad))
  }
  assert.equal(controller.state().progress,.25,'Rejected options must leave the active flight alone')
}

{
  let ready = false, reads = 0
  const {controller,advance} = clock({flightImageryReady(view) {
    ++reads
    assert.equal(view.target.longitudeDegrees,destination[0])
    assert.equal(view.tiltDegrees,0)
    assert.equal(view.rangeMeters,900000)
    return ready
  }})
  controller.flyTo(destination,{durationMs:1000,maxWaitMs:400,cruiseRangeMeters:900000})
  advance(749)
  assert.equal(reads,0)
  const parked = advance(10)
  assert.equal(controller.state().progress,.75)
  assert.equal(controller.state().phase,'waiting_for_imagery')
  controller.pause()
  advance(5000)
  assert.equal(reads,1)
  controller.resume()
  assert.deepEqual(advance(191),parked)
  ready = true
  advance(50)
  assert.equal(controller.state().phase,'descend')
  assert(advance(125).rangeMeters<parked.rangeMeters)
  advance(125)
  assert.equal(controller.state().reason,'flying_complete')
}

{
  let reads = 0
  const {controller,advance,previews} = clock({flightImageryReady() { ++reads; return false }})
  controller.flyTo(destination,{durationMs:1000,maxWaitMs:100})
  advance(750)
  assert.equal(controller.state().progress,.75)
  advance(200)
  assert.equal(controller.state().progress,.85)
  advance(150)
  assert.equal(controller.state().reason,'flying_complete')
  controller.flyTo([116,41],{path:'staged',durationMs:1000})
  advance(800)
  assert.equal(controller.state().progress,.8)
  assert.equal(reads,1,'Default flight must not block on imagery')
  controller.stop()
  const before = previews.length
  advance(5000)
  controller.flyTo(destination,{durationMs:0})
  assert.equal(previews.length,before)
  assert.equal(controller.state().reason,'flying_complete')
}

// A cold viewer starts prediction only after its first surface. A slow frame
// that already missed the wait window must not add a new delay.
{
  let submitRoot
  const {controller,advance,previews} = clock({
    waitForFlightSurface(submit) { submitRoot = submit; return () => {} },
    flightImageryReady() { assert.fail('The descent checkpoint has expired') }
  })
  controller.flyTo(destination,{durationMs:1000,maxWaitMs:100})
  advance(400)
  assert.equal(previews.length,0)
  assert.equal(controller.state().waitingForSurface,true)
  submitRoot(400)
  advance(0)
  assert.equal(previews.length,1)
  advance(1000)
  assert.equal(controller.state().reason,'flying_complete')
}

{
  const {controller,advance,previews} = clock({flightImageryReady:()=>false})
  controller.flyTo(destination,{durationMs:1000,maxWaitMs:500})
  advance(750)
  assert.equal(controller.state().phase,'waiting_for_imagery')
  controller.flyTo([116,40],{path:'arc',durationMs:400,prefetch:false})
  advance(400)
  assert.equal(controller.state().reason,'flying_complete')
  assert.equal(previews.length,1,'Replaced flight must not submit later previews')
}

console.log('Flight trajectory, predictive samples and bounded imagery wait passed')
