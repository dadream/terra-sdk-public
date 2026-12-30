'use strict'

const assert = require('node:assert/strict')
const {createBrowserTaskRunner} = require('../../adapters/browser/task_runner')

// Advance the display timestamp independently of the clock seen by a task.
// A pending animation can leave the first reply late on every display frame.
function fixture(age = 8, maximumSteps) {
  let now = age
  const timeline = {currentTime: 0}, timers = new Map(), frames = new Set()
  const defaultView = {
    performance: {now: () => now},
    requestAnimationFrame(callback) { frames.add(callback); return callback },
    cancelAnimationFrame(callback) { frames.delete(callback) },
    setTimeout(callback, ms) { timers.set(callback, ms); return callback },
    clearTimeout(callback) { timers.delete(callback) }
  }
  const tasks = createBrowserTaskRunner({ownerDocument: {timeline, defaultView}},
    {frameWorkBudgetMs: 8, maximumSteps})
  tasks.setPresentationDemand(() => true)
  return {
    tasks,
    spend(ms) { now += ms },
    turn() {
      assert.equal(timers.size, 1)
      const [[callback, ms]] = timers
      assert.equal(ms, 0)
      timers.delete(callback)
      callback()
    },
    nextFrame(drawMs = 0) {
      assert.deepEqual([...timers.values()], [50])
      assert.equal(frames.size, 1)
      timeline.currentTime += 17
      now = timeline.currentTime + age
      tasks.recordForegroundWork(drawMs)
      const [resume] = frames
      frames.delete(resume)
      resume()
      assert.deepEqual([...timers.values()], [0])
    },
    done() {
      assert.equal(tasks.stats().pendingTasks, 0)
      assert.equal(timers.size + frames.size, 0)
      return tasks.destroy()
    }
  }
}

async function latePlayback(age) {
  const f = fixture(age), {tasks} = f
  tasks.setInteractionActive(true, false, true)
  const job = tasks.runBackground((function* () {
    for (let i = 0; i < 7; ++i) { f.spend(.25); yield }
    return 'published'
  })())
  f.turn()
  assert.equal(tasks.stats().steps, 4, 'yield after a short slice even with spare draw credit')
  f.turn()
  assert.equal(tasks.stats().turns, 1, 'no second late turn on the same frame')
  f.nextFrame(8)
  f.turn()
  assert.equal(tasks.stats().turns, 1, 'draw used the entire frame budget')
  f.nextFrame(7.75)
  f.turn()
  assert.equal(tasks.stats().steps, 5, 'only 0.25 ms of credit left')
  f.turn()
  f.nextFrame()
  tasks.runUploadValidation(() => f.spend(2.5))
  f.turn()
  assert.equal(tasks.stats().turns, 2, 'upload used the entire background allowance')
  f.nextFrame()
  f.turn()
  assert.equal(tasks.stats().pendingTasks, 0)
  assert.equal(await job.promise, 'published')
  await f.done()
}

async function otherMotion() {
  for (const flying of [false, true]) {
    const f = fixture(12), {tasks} = f
    tasks.setInteractionActive(true, false, true)
    tasks.setInteractionActive(true, flying)
    tasks.runBackground((function* () { return 1 })())
    f.turn()
    assert.equal(tasks.stats().turns, 0, 'the previous route must not spend gesture or flight time')
    tasks.setInteractionActive(false)
    f.turn()
    await f.done()
  }
}

async function earlyPlayback() {
  const f = fixture(1, 1), {tasks} = f
  tasks.setInteractionActive(true, false, true)
  tasks.runBackground((function* () { for (let i = 0; i < 4; ++i) yield })())
  for (let i = 0; i < 5; ++i) f.turn()
  assert.equal(tasks.stats().turns, 4, 'bound short replies even on a fresh frame')
  f.nextFrame()
  f.turn()
  await f.done()
}

Promise.all([latePlayback(8), latePlayback(14), otherMotion(), earlyPlayback()]).catch(error => {
  console.error(error)
  process.exitCode = 1
})
