'use strict'

const {dispatchWheels}=require('./lightweight_wheel_cdp')

module.exports=async function({call,evaluate,deadline},execution) {
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  let state
  while(Date.now()<deadline) {
    state=await evaluate('window.terrainTrusted||({error:document.documentElement && document.documentElement.dataset.terraStatus})')
    if(state?.ready && state.execution===execution)break
    if(state&&state.error==='failed')return
    await sleep(40)
  }
  if(!state?.ready || state.execution!==execution)throw Error('Public SDK trusted input startup timed out')
  const {x,y}=state
  const delivery=await dispatchWheels(call,{x,y},frame=>frame<40?-100:140)
  await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x,y})
  try {await call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:x+14,y:y+8})}
  finally {await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:x+14,y:y+8})}
  await evaluate('Object.assign(window.terrainTrusted,'+JSON.stringify({done:true,delivery})+')')
}
