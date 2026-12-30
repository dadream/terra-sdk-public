'use strict'
const assert = require('node:assert/strict')
const {getEventListeners} = require('node:events')
const {TerraViewer, TerraViewerError} = require('../../sdk/js/api/viewer_api')

const destination = [114.5, 38.05]
const orbit = {schema:'terra.view-state.v2', mode:'globe',
  target:{longitudeDegrees:115.8, latitudeDegrees:40.1, heightMeters:125},
  rangeMeters:50000, headingDegrees:12, tiltDegrees:37}

function harness(changes = {}) {
  let time = 0, view = orbit
  const frames = new Set(), timers = new Map(), events = []
  const runtime = {
    manifest:{transform:'globe', radius:6371000}, options:{}, fovRadians:Math.PI / 6,
    frameClock:{
      now: () => time,
      request(_, fn) { frames.add(fn); return fn },
      cancel: fn => frames.delete(fn),
      setTask(fn, ms) { timers.set(fn, time + ms); return fn },
      clearTask: fn => timers.delete(fn)
    },
    cancelAnimation() { return false }, destroy() {},
    getView: () => view, setView(value) { view = value },
    normalizeView: value => value, rangeLimits: () => ({minimum:1, maximum:10000000}),
    queryTerrain: () => ({available:true, heightMeters:254}),
    sampleRenderedSurface: () => ({status:'approximate', heightMeters:151}),
    ready: false,
    status() {
      return {error:this.error,
        resources:{achievedLodError:1, requestedLodThreshold:2},
        terrainSelection:{desiredViewRevision:1, preparedViewRevision:1, presentedViewRevision:1},
        renderer:{draws:{submitted:1}, quality:{cameraCurrent:true, terrainSelectionCurrent:true,
          geometryTargetComplete:true, covered:true, missingCount:0, targetMet:true, resolvedMaxPixelError:1,
          targetPixelError:2, settled:this.ready, quiescent:this.ready},
        transition:{gpuSubmission:{pending:false}, handoff:{phase:'presented'}}}}
    },
    ...changes
  }
  const viewer = new TerraViewer(runtime)
  viewer.on('cameramotion', event => events.push(event))
  function advance(ms) {
    time += ms
    for (const [fn, end] of [...timers]) if (end <= time && timers.delete(fn)) fn()
    for (const fn of [...frames]) if (frames.delete(fn)) fn()
  }
  return {viewer, camera:viewer.camera, runtime, events, frames, timers, advance}
}

async function test() {
  {
    let activity
    const {camera,viewer,advance} = harness({
      setInteractionActive(...args) { activity = args }
    })
    const play = () => camera.playRoute([destination,[115,39]], {durationMs:500})
    play()
    advance(50)
    assert.deepEqual(activity, [true,false,true])
    camera.pauseMotion()
    assert.deepEqual(activity, [false,false,false])
    camera.resumeMotion()
    assert.deepEqual(activity, [true,false,true])
    advance(500)
    assert.deepEqual(activity, [false,false,false])
    play()
    camera.flyTo(destination, {durationMs:200})
    assert.deepEqual(activity, [true,true,false])
    camera.stopMotion()
    assert.deepEqual(activity, [false,false,false])
    viewer.destroy()
  }
  {
    let requests = 0
    const {viewer,camera,events,advance} = harness({queryTerrain() { requests++ }})
    const f = camera.flyTo([...destination, 21], {durationMs:100})
    assert.equal(f.flightId, camera.getMotionState().flightId)
    assert.equal(f.flightId, viewer.getSceneState().camera.flightId)
    advance(40)
    assert.equal(camera.pauseMotion(), true)
    advance(100)
    assert.equal(camera.resumeMotion(), true)
    advance(60)
    assert.deepEqual(await f, {flightId:f.flightId,status:'arrived',reason:'flying_complete'})
    assert.equal(camera.getView().target.heightMeters, 21)
    assert.equal(f.cancel(), false)
    assert.equal(requests, 0)
    assert(events.every(state => state.flightId === f.flightId))
    assert(viewer.getSceneState().camera.arrived)
    const g = camera.flyTo(orbit,{durationMs:0,headingDegrees:33})
    assert.equal((await g).status,'arrived')
    assert.deepEqual(camera.getView(),{...orbit,headingDegrees:33})
    assert(g.flightId > f.flightId)
    viewer.route = {coordinates:[destination,[115,39]]}
    const view = viewer.getRouteView()
    await camera.flyTo(view, {durationMs:0})
    assert.deepEqual(camera.getView(),view)
    viewer.destroy()
  }
  {
    const {camera,viewer,frames} = harness()
    const f = camera.flyTo(destination)
    for (const target of [[190,2], {...orbit,mode:'planar'}, {...orbit,schema:'terra.eye-view.v1'}])
      assert.throws(() => camera.flyTo(target), {code:'invalid_camera_motion'})
    for (const bad of [{signal:{}}, {altitudeMode:'x'}, {surfaceTimeoutMs:-1}, {path:'bad'}])
      assert.throws(() => camera.flyTo(destination,bad), {code:'invalid_camera_motion'})
    assert.throws(() => camera.startOrbit([0,92]), {code:'invalid_camera_motion'})
    assert.throws(() => camera.playRoute([destination]), {code:'invalid_camera_motion'})
    const signal = AbortSignal.abort()
    assert.equal((await camera.flyTo(destination,{signal})).status,'aborted')
    assert.equal(camera.getMotionState().flightId,f.flightId)
    assert.equal(camera.getMotionState().mode,'flying')
    const controller = new AbortController()
    const g = camera.flyTo(destination,{signal:controller.signal})
    assert.equal((await f).status,'replaced')
    assert.equal(f.cancel(),false)
    assert.equal(frames.size,1)
    controller.abort()
    assert.equal((await g).status,'aborted')
    assert.equal(getEventListeners(controller.signal,'abort').length,0)
    assert.equal(frames.size,0)
    for (const [status, act] of [
      ['cancelled', f => {assert(f.cancel()); assert(!f.cancel())}],
      ['cancelled', () => assert(camera.stopMotion())],
      ['cancelled', () => assert(camera.cancelAnimation())],
      ['interaction', () => viewer.interaction.begin({pointers:[{id:1,x:10,y:20}], timeMs:0})],
      ['programmatic', () => camera.setView(orbit)],
      ['replaced', () => camera.startOrbit(destination)],
      ['replaced', () => camera.playRoute([destination,[115,39]])],
      ['destroyed', () => viewer.destroy()]
    ]) {
      const next = camera.flyTo(destination)
      const wait = next.whenSettled()
      act(next)
      assert.equal((await next).status,status)
      assert.deepEqual(await wait, await next)
    }
    assert.throws(() => camera.flyTo(destination), {code:'invalid_camera_motion'})
    assert.equal(frames.size,0)
  }
  {
    const {camera, runtime, timers, viewer} = harness()
    const surface = {altitudeMode:'surface', durationMs:0}
    const f = camera.flyTo([...destination,6],surface)
    assert.equal(camera.getMotionState().phase,'waiting_for_terrain')
    assert.equal(camera.pauseMotion(),true)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(camera.getView(),orbit)
    assert.equal(camera.resumeMotion(),true)
    assert.equal((await f).status,'arrived')
    assert.equal(camera.getView().target.heightMeters,260)
    runtime.queryTerrain = () => {throw Error('offline')}
    await camera.flyTo(orbit, surface)
    assert.equal(camera.getView().target.heightMeters,276)
    runtime.queryTerrain = () => ({available:true,heightMeters:500})
    await camera.flyTo(destination,{...surface,surfaceTimeoutMs:0})
    assert.equal(camera.getView().target.heightMeters,151)
    runtime.queryTerrain = () => ({available:false,heightMeters:null})
    runtime.sampleRenderedSurface = () => ({status:'unavailable',heightMeters:null})
    await camera.flyTo(orbit,surface)
    assert.equal(camera.getView().target.heightMeters,125)
    assert.equal(timers.size,0)
    viewer.destroy()
  }
  {
    const queries = []
    const {camera,viewer,timers,advance} = harness({queryTerrain(x,y,{timeoutMs,signal}) {
      return new Promise(resolve => queries.push({resolve,timeoutMs,signal}))
    }})
    const surface = {altitudeMode:'surface',durationMs:0}
    const first = camera.flyTo(destination,surface)
    const abort = new AbortController()
    const second = camera.flyTo(destination,{...surface,signal:abort.signal})
    assert.equal((await first).status,'replaced')
    abort.abort()
    assert.equal((await second).status,'aborted')
    const last = camera.flyTo(destination,surface)
    assert.equal(queries[2].timeoutMs,350)
    advance(350)
    assert.equal((await last).status,'arrived')
    assert.equal(camera.getView().target.heightMeters,151)
    const replaced = camera.flyTo(destination,surface)
    camera.startOrbit(destination)
    assert.equal((await replaced).status,'replaced')
    const pending = camera.flyTo(destination,surface)
    viewer.destroy()
    assert.equal((await pending).status,'destroyed')
    assert.equal(timers.size,0)
    for (const q of queries) {
      assert(q.signal.aborted)
      q.resolve({available:true,heightMeters:2000})
    }
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(camera.getView().target.heightMeters,151)
  }
  {
    const {viewer,camera,runtime,advance,timers} = harness()
    const f = camera.flyTo(destination,{durationMs:80})
    const early = f.whenSettled({timeoutMs:20})
    const wait = f.whenSettled()
    advance(20)
    assert.equal((await early).status,'timeout')
    assert.equal(camera.getMotionState().mode,'flying')
    advance(60)
    assert.equal((await f).status,'arrived')
    assert.equal((await f.whenSettled({timeoutMs:0})).status,'timeout')
    runtime.ready = true
    viewer.events.emit('statechange')
    assert.equal((await wait).status,'settled')
    assert.equal((await wait).scene.camera.flightId,f.flightId)
    assert.equal(timers.size,0)
    assert.equal(viewer.events.has('statechange'),false)
    runtime.ready = false
    const stale = f.whenSettled()
    const g = camera.flyTo(destination,{durationMs:0})
    assert.equal((await stale).status,'replaced')
    assert.equal((await f).status,'arrived')
    assert.equal((await f.whenSettled()).status,'replaced')
    runtime.error = 'Scene error'
    assert.equal((await g.whenSettled()).status,'failed')
    runtime.error = null
    const interrupted = g.whenSettled()
    camera.setView(orbit)
    assert.equal((await interrupted).status,'programmatic')
    assert.equal(viewer.getSceneState().camera.arrived,false)
    const overview = camera.showGlobe({durationMs:0})
    assert.equal((await overview).status,'arrived')
    const beforeRoute = overview.whenSettled()
    camera.playRoute([destination,[115,39]])
    assert.equal((await beforeRoute).status,'replaced')
    const closing = camera.flyTo(destination,{durationMs:0}).whenSettled()
    viewer.destroy()
    assert.equal((await closing).status,'destroyed')
    assert.equal(timers.size,0)
  }
  {
    let ready
    const {camera,viewer,advance} = harness({waitForInitialFlightSurface(callback) {
      ready = callback; return () => {}
    }})
    const f = camera.flyTo(destination)
    ready(null)
    assert.equal((await f).status,'failed')
    assert.equal((await f).reason,'surface_failed')
    const g = camera.flyTo(destination,{durationMs:100})
    assert.equal(camera.getMotionState().waitingForSurface,true)
    ready(0)
    advance(100)
    assert.equal((await g).status,'arrived')
    viewer.destroy()
  }
  {
    const {camera,viewer,advance} = harness({setView() {throw Error('Bad view ?tk=private')}})
    for (const durationMs of [0,100]) {
      const f = camera.flyTo(destination,{durationMs})
      advance(10)
      assert.equal((await f).status,'failed')
      assert((await f).error instanceof TerraViewerError)
      assert(!String((await f).error).includes('private'))
    }
    camera.flyTo(destination,{altitudeMode:'surface',durationMs:0})
    await new Promise(resolve => setImmediate(resolve))
    viewer.destroy()
  }
  {
    const planar = harness({manifest:{transform:'planar'}})
    const eye = harness({getView:() => ({schema:'terra.eye-view.v1'})})
    for (const {camera,viewer} of [planar,eye]) {
      assert.throws(() => camera.flyTo(destination), {code:'invalid_camera_motion'})
      viewer.destroy()
    }
  }
  {
    const {camera,viewer} = harness()
    let nested
    const first = camera.flyTo(destination)
    viewer.on('cameramotion', state => {
      if (state.reason === 'replaced' && state.flightId === first.flightId)
        nested = camera.flyTo(orbit,{durationMs:0})
    })
    const second = camera.flyTo(destination)
    assert.equal((await first).status,'replaced')
    assert.equal((await second).status,'replaced')
    assert.equal((await nested).status,'arrived')
    assert.equal(camera.getMotionState().flightId,nested.flightId)
    viewer.destroy()
  }
}

const deadline = setTimeout(() => { throw Error('A camera flight did not resolve') }, 5000)
test().then(() => {
  clearTimeout(deadline)
  console.log('Camera flight handles, terrain fallback, interruptions and scene settlement passed')
}, error => {clearTimeout(deadline); throw error})
