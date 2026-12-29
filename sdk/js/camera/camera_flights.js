'use strict'
const {invariant} = require('../core/viewer_common')

function timeout(value, fallback) {
  if (value === undefined) return fallback
  invariant(Number.isFinite(value) && value >= 0 && value <= 120000, 'Flight timeout is outside [0, 120000]')
  return value
}

// A completed animation is not proof that its view has been presented.
// Observe public scene changes only on demand, while this flight owns the view.
function whenSettled(flight, {timeoutMs} = {}) {
  const ms = timeout(timeoutMs, 10000)
  if (!flight.owner) return Promise.resolve(flight.result)
  const {viewer, clock, failure} = flight.owner
  return new Promise(resolve => {
    let timer
    const check = expired => {
      let result = flight.result
      if (flight.owner) {
        if (!expired && !result) return
        try {
          const scene = viewer.getSceneState()
          const status = scene.status === 'failed' ? 'failed' :
            result && scene.settled ? 'settled' : expired ? 'timeout' : null
          if (!status) return
          result = {flightId: flight.flightId, status, reason: status === 'failed' ? 'scene_failed' : status, scene}
          if (status === 'failed') result.error = failure(scene.error || 'Scene failed')
        } catch (error) {
          result = {flightId: flight.flightId, status: 'failed', reason: 'scene_failed', error: failure(error)}
        }
      }
      if (timer !== undefined) clock.clearTask(timer)
      viewer.off('statechange', changed)
      flight.waiters.delete(changed)
      resolve(result)
    }
    const changed = () => check(false)
    flight.waiters.add(changed)
    viewer.on('statechange', changed)
    if (ms) timer = clock.setTask(() => check(true), ms)
    check(ms === 0)
  })
}

function makeFlight(flightId) {
  let resolve
  const done = new Promise(complete => { resolve = complete })
  const flight = {flightId, resolve, waiters: new Set()}
  flight.handle = {
    flightId,
    then: done.then.bind(done),
    cancel: () => !flight.result && !!flight.owner?.stop('cancelled'),
    whenSettled: options => whenSettled(flight, options)
  }
  return flight
}

class CameraFlights {
  constructor(viewer, failure) {
    this.viewer = viewer
    this.controller = viewer.motionController
    this.clock = viewer.runtime.frameClock
    this.failure = failure
    this.serial = 0
  }

  finish(flight, reason, error) {
    const status = reason === 'flying_complete' ? 'arrived' :
      reason === 'stopped' ? 'cancelled' : reason.endsWith('_failed') ? 'failed' : reason
    const result = {flightId: flight.flightId, status, reason}
    if (status === 'failed') result.error = this.failure(error || reason)
    if (status !== 'arrived') {
      if (this.current === flight) this.current = null
      flight.owner = null
    }
    flight.result = result
    flight.cleanup?.()
    flight.cleanup = null
    flight.pending = null
    // Resolves exactly once. Later motion can interrupt a scene wait without
    // changing the result of awaiting the animation itself.
    flight.resolve(result)
    for (const changed of flight.waiters) changed()
  }

  onState(state, error) {
    const flight = this.current
    if (!flight) return
    if (state.mode === 'idle' && state.flightId === flight.flightId) this.finish(flight, state.reason, error)
    // Orbit and route playback can also supersede a pending terrain query
    // or a scene wait. Only a validated command publishes a new motion.
    else if (state.mode !== 'idle' && state.flightId !== flight.flightId) this.finish(flight, 'replaced')
  }

  stop(reason, error) {
    const flight = this.current
    if (flight?.result) {
      if (reason === 'stopped' || reason === 'cancelled') return false
      this.finish(flight, reason)
    } else if (flight && !this.controller.motion) {
      // No animation actor exists during the height query or an immediate setView.
      this.controller.publish('idle', 0, false, reason, {flightId: flight.flightId}, error)
      return true
    }
    return this.controller.stop(reason, error)
  }

  pause(paused) {
    const pending = this.current?.pending
    if (!pending) return paused ? this.controller.pause() : this.controller.resume()
    if (paused === pending.paused) return false
    pending.paused = paused
    if (!paused && pending.resume) pending.resume()
    else this.controller.publish('flying', 0, paused, paused ? 'paused' : 'resumed', this.controller.state())
    return true
  }

  flyTo(target, options) {
    const settings = {...options}
    if (!Array.isArray(target)) {
      invariant(target?.schema === 'terra.view-state.v2' && target.mode === 'globe' && target.target &&
        Number.isFinite(target.rangeMeters) && Number.isFinite(target.headingDegrees) && Number.isFinite(target.tiltDegrees),
      'Fly-to view must be a globe orbit view')
      const {longitudeDegrees, latitudeDegrees, heightMeters = 0} = target.target
      for (const field of ['rangeMeters', 'headingDegrees', 'tiltDegrees'])
        if (settings[field] === undefined) settings[field] = target[field]
      target = [longitudeDegrees, latitudeDegrees, heightMeters]
    }
    const {altitudeMode = 'absolute', signal} = settings
    invariant(altitudeMode === 'absolute' || altitudeMode === 'surface', 'Invalid fly-to altitude mode')
    const ms = timeout(settings.surfaceTimeoutMs, 350)
    invariant(signal === undefined || typeof signal?.aborted === 'boolean' &&
      typeof signal.addEventListener === 'function' && typeof signal.removeEventListener === 'function',
    'Invalid fly-to abort signal')
    let flight
    try {
      this.controller.flyTo(target, settings, (coordinate, detail) => {
        flight = makeFlight(++this.serial)
        if (!signal?.aborted) this.stop('replaced')
        // A stop listener may have issued another command or destroyed the viewer.
        if (signal?.aborted || this.serial !== flight.flightId || this.viewer.destroyed || this.controller.motion) {
          this.finish(flight, signal?.aborted ? 'aborted' : this.viewer.destroyed ? 'destroyed' : 'replaced')
          return false
        }
        this.current = flight
        flight.owner = this
        detail.flightId = flight.flightId
        if (signal) {
          const cancel = () => { if (this.current === flight) this.stop('aborted') }
          signal.addEventListener('abort', cancel, {once: true})
          flight.cleanup = () => signal.removeEventListener('abort', cancel)
        }
        if (altitudeMode === 'absolute') return true
        if (!ms) {
          coordinate[2] += this.renderedHeight(coordinate)
          return true
        }
        this.query(flight, coordinate, settings, detail, ms)
        return false
      })
    } catch (error) {
      if (!flight || flight !== this.current || flight.result) throw error
      this.stop('flight_failed', error)
    }
    return flight.handle
  }

  renderedHeight(coordinate) {
    try {
      const sample = this.viewer.sampleRenderedSurface(coordinate)
      if (sample.status !== 'unavailable' && Number.isFinite(sample.heightMeters)) return sample.heightMeters
    } catch { /* An unavailable rendered surface leaves just the requested offset. */ }
    return 0
  }

  query(flight, coordinate, settings, detail, ms) {
    const pending = flight.pending = {paused: false}
    const abort = typeof AbortController === 'function' ? new AbortController() : null
    // Query cancellation may wait for a worker to drain. Bound the camera
    // independently and never apply a late answer to an in-progress trajectory.
    const finish = sample => {
      if (flight.pending !== pending || pending.resume) return
      this.clock.clearTask(timer)
      flight.cleanup = removeSignal
      coordinate[2] += sample?.available && Number.isFinite(sample.heightMeters)
        ? sample.heightMeters : this.renderedHeight(coordinate)
      pending.resume = () => {
        flight.pending = null
        try {
          this.controller.flyTo(coordinate, settings, (_, next) => {
            next.flightId = flight.flightId
            return true
          })
        } catch (error) {
          if (flight === this.current && !flight.result) this.stop('flight_failed', error)
        }
      }
      if (!pending.paused) pending.resume()
    }
    const timer = this.clock.setTask(() => {
      abort?.abort()
      finish(null)
    }, ms)
    const removeSignal = flight.cleanup
    flight.cleanup = () => {
      this.clock.clearTask(timer)
      abort?.abort()
      removeSignal?.()
    }
    this.controller.publish('flying', 0, false, 'waiting_for_terrain', {...detail, phase: 'waiting_for_terrain'})
    if (this.current === flight)
      this.viewer.queryTerrain(coordinate, {signal: abort?.signal, timeoutMs: ms}).then(finish, () => finish(null))
  }
}
module.exports = {CameraFlights}
