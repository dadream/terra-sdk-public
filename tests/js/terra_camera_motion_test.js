'use strict'

const assert = require('node:assert/strict')
const {TerraCameraMotionController} = require('../../sdk/js/camera/terra_camera_motion')

const start = {schema:'terra.view-state.v2', mode:'globe',
  target:{longitudeDegrees:115.276165, latitudeDegrees:40.972906, heightMeters:1248},
  rangeMeters:18000, headingDegrees:10, tiltDegrees:15}
const destination = [114.565135, 38.145693, 74]

function clock(options = {}, initial = start) {
  let now = 0, nextFrame, view = initial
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

const highView = {...start, rangeMeters:1530000,
  target:{longitudeDegrees:0,latitudeDegrees:0,heightMeters:0}}

// A large zoom keeps approximately constant screen speed. An arc with
// no room to climb must use the first half for the descent as well.
for (const path of ['direct','arc']) {
  const {controller,advance} = clock({}, highView)
  controller.flyTo([10,0],{path,durationMs:3200,rangeMeters:18000})
  const mid = advance(1600)
  assert(Math.abs(mid.rangeMeters - Math.sqrt(1530000 * 18000)) < 1e-6)
  const late = advance(1280)
  assert(late.rangeMeters > 20300 && late.rangeMeters < 20400)
  for (const view of [mid,late]) {
    const ground = (1530000 - view.rangeMeters) / (1530000 - 18000)
    assert(Math.abs(view.target.longitudeDegrees / 10 - ground) < 1e-10)
  }
  const end = advance(320)
  assert.equal(end.rangeMeters,18000)
  assert.equal(end.target.longitudeDegrees,10)
  assert.equal(controller.state().path,path)
}

// Equal or almost equal ranges retain ordinary great-circle interpolation.
for (const rangeMeters of [1530000,1530000.00001]) {
  const {controller,advance} = clock({}, highView)
  controller.flyTo([10,0],{path:'direct',rangeMeters,durationMs:1000})
  assert(Math.abs(advance(500).target.longitudeDegrees - 5) < 1e-10)
  assert.equal(advance(500).rangeMeters,rangeMeters)
}

// Check both sides of every phase boundary. There must be neither a
// stationary frame nor a jump in ground speed at the top of a zoom leg.
for (const path of ['staged','arc']) {
  const {controller,advance} = clock({}, {...highView,rangeMeters:18000})
  controller.flyTo([10,0],{path,durationMs:4000,cruiseRangeMeters:850000,rangeMeters:32000})
  let elapsed = 0
  for (const boundary of path === 'staged' ? [1000,3000] : [2000]) {
    const left = advance(boundary - elapsed - 1)
    const top = advance(1)
    const right = advance(1)
    const before = top.target.longitudeDegrees - left.target.longitudeDegrees
    const after = right.target.longitudeDegrees - top.target.longitudeDegrees
    assert.equal(top.rangeMeters,850000)
    assert(before > .001 && after > .001)
    assert(Math.abs(before / after - 1) < .005)
    elapsed = boundary + 1
  }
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
  assert.equal(advance(250).rangeMeters,12000 * Math.pow(10, .25))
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
    assert.equal(view.target.latitudeDegrees,destination[1])
    assert.equal(view.tiltDegrees,45)
    assert.equal(view.rangeMeters,12000)
    return ready
  }})
  controller.flyTo(destination,{durationMs:1000,maxWaitMs:400,cruiseRangeMeters:900000})
  advance(749)
  assert.equal(reads,0)
  const first = advance(10)
  assert(controller.state().progress > .75 && controller.state().progress < .759)
  assert.equal(controller.state().phase,'waiting_for_imagery')
  controller.pause()
  advance(5000)
  assert.equal(reads,1)
  controller.resume()
  const later = advance(191)
  assert(later.rangeMeters < first.rangeMeters)
  assert(Math.abs(controller.state().progress - (.75 + .2 * 250 / 650)) < 1e-10)
  ready = true
  const release = advance(50)
  assert.equal(controller.state().phase,'descend')
  assert(release.rangeMeters < later.rangeMeters)
  ready = false
  assert(advance(150).rangeMeters < release.rangeMeters)
  assert.equal(controller.state().mode,'flying')
  advance(4)
  assert.equal(reads,3,'A completed wait must not restart')
  assert.equal(controller.state().reason,'flying_complete')
}

{
  let reads = 0
  const {controller,advance,previews} = clock({flightImageryReady() { ++reads; return false }})
  controller.flyTo(destination,{durationMs:1000,maxWaitMs:100})
  advance(750)
  assert.equal(controller.state().progress,.75)
  const during = advance(200)
  assert(Math.abs(controller.state().progress - (.75 + .2 * 250 / 350)) < 1e-10)
  const last = advance(149)
  assert(last.rangeMeters < during.rangeMeters)
  assert.equal(controller.state().mode,'flying')
  advance(1)
  assert.equal(controller.state().reason,'flying_complete')
  controller.flyTo([116,41],{path:'staged',durationMs:1000})
  advance(800)
  assert.equal(controller.state().progress,.8)
  assert.equal(reads,3,'Default flight must not block on imagery')
  controller.stop()
  const before = previews.length
  advance(5000)
  controller.flyTo(destination,{durationMs:0})
  assert.equal(previews.length,before)
  assert.equal(controller.state().reason,'flying_complete')
}

// Predictions made while slowing use the stretched clock too.
{
  const {controller,advance,previews} = clock({flightImageryReady:()=>false})
  controller.flyTo(destination,{durationMs:4000,maxWaitMs:1000})
  advance(3000)
  const [{views}] = previews
  assert.deepEqual(advance(300),views[0])
  assert.deepEqual(advance(500),views[1])
  assert.deepEqual(advance(1200),views[2])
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
