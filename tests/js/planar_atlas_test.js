'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {validatePlanarManifest} = require('../../sdk/js/core/viewer_common')

const wasm=fs.readFileSync(process.argv[2])
const root=fs.readFileSync('tests/fixtures/golden/planar_root_record.bin')
const atlas={depth:1,cells:[[0,1,-400,5000],[1,1,-400,5000]]}
const bounds=[[0,0],[4096,4096]]
const raw={schema:'terra.dataset-manifest',schema_version:1,format_version:1,dataset_id:'city',
  transform:{kind:'planar',radius:0,bounds},patch_dim:64,height_scale:1/512,
  endpoints:{root:'/roots/{i}/{j}/{k}',detail:'/patches/{i}/{j}/{k}'},planar_atlas:atlas,
  textures:[{id:'ortho',kind:'planar-tms',matrix_level_offset:0,maximum_level:6,bounds,
    url_template:'/imagery/{z}/{x}/{y}.jpg'}]}
assert.deepEqual(validatePlanarManifest(raw).planarAtlas,atlas)
for (const cells of [[],[[1,0,0,5],[1,0,0,5]],[[-1,1,0,1]],[[1,2,0,1]],[[1,1,4,0]]])
  assert.throws(()=>validatePlanarManifest({...raw,planar_atlas:{depth:1,cells}}),/planar/)

async function run(){
  const config={dimension:64,heightScale:9.76563e-5,radius:0,bounds:bounds.flat(),planarLevel:4}
  const core=await instantiate(wasm,{...config,planarAtlas:atlas})
  try {
    core.setCamera({width:960,height:640,longitude:2048,latitude:1024,range:6000})
    const step=()=>core.step(.002,{topologyChanges:0})
    let state=step()
    const rows=core.readRequests(state.revision,true,16,32).requests
    assert.deepEqual(rows.map(r=>r.id),[[0,0,0],[0,0,1]])
    assert.deepEqual(core.submitRecords(rows.map(r=>({...r,status:0,data:root}))),[0,0])
    for(let i=0;i<8;i++) {
      state=step()
      if (state.snapshotReady && !state.pendingInputs && !state.pendingHeights) break
    }
    const cut=core.captureCut(core.beginCut(state.revision).handle,16)
    assert.ok(cut.complete)
    const draws=core.readDraws(cut.handle,0,16).draws
    assert.deepEqual(draws.map(d=>d.anchor),[[1,1,0],[1,1,0],[1,1,1],[1,1,1]])
    assert.ok(draws.every(d=>d.uvPattern<4))
    const a=core.groundSample(cut.handle,0,512,512), b=core.groundSample(cut.handle,0,2560,512)
    assert.ok(a.found && b.found && a.slot<2 && b.slot>=2)
    assert.equal(a.heightMeters,b.heightMeters)
    core.releaseCut(cut.handle)
    const detail=core.step(.002)
    assert.ok(detail.patchCount>8)
    let h=core.heightWork({id:1,action:'begin',u:2560,v:512,sampleSpacingMeters:1,maximumLevel:4,maximumBytes:1048576},[])
    for(let i=0;!h.requests.length && i<1024;++i) h=core.heightWork({id:1,action:"step"},[])
    assert.deepEqual(h.requests[0].id,[0,0,1])
    core.heightWork({id:1,action:'end'},[])
  } finally {core.destroy()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
