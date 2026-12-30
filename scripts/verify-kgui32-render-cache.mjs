import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {toolsHarness} from './kgui32-tools-harness.mjs';

const [base='http://127.0.0.1:4173/webnp2/',output='test-results/render-cache',video='pegc',mode='cache']=process.argv.slice(2);
const h=await toolsHarness(base,output,video);

async function performance(gui,previous={},key=false) {
  const handle=await h.page().waitForFunction(({gui,previous,key})=>{
    const np2=window.np2debug.np2;
    const ram=atob(np2.readMemoryBase64(0x10000,0x90000).base64);
    const word=i=>(ram.charCodeAt(i)|ram.charCodeAt(i+1)<<8|ram.charCodeAt(i+2)<<16|ram.charCodeAt(i+3)<<24)>>>0;
    for(let at=ram.indexOf('KGPERF01');at>=0;at=ram.indexOf('KGPERF01',at+1)){
      if(word(at+8)!==1||word(at+12)!==68||word(at+16)!==gui.owner||word(at+20)!==gui.cookie||word(at+28)!==1)continue;
      const frames=word(at+36),inputs=word(at+56);
      if(frames<=(previous.frames??0)||(key&&inputs<=(previous.inputs??0)))return null;
      return {frames,inputs,hz:word(at+24),paint:word(at+40),pixels:word(at+48),input:word(at+60)};
    }
    return null;
  },{gui:{owner:gui.owner,cookie:gui.cookie},previous,key},{timeout:20000});
  try{return await handle.jsonValue();}finally{await handle.dispose();}
}

try{
  const vector=await h.bootHdd();
  let gui=(await h.inspect()).gui;
  const kib=await h.page().evaluate(runtime=>{
    const raw=atob(window.np2debug.np2.readMemoryBase64(runtime+568,4).base64);
    return raw.charCodeAt(0)|raw.charCodeAt(1)<<8;
  },gui.runtime);
  assert(kib>0&&(mode==='baseline'||kib<=2560),'desktop XMS budget includes cache heap and stack');
  let meter=await performance(gui);
  assert.equal(meter.hz,307200);

  const {x0,y0}=gui.app;
  await h.point(x0+20,y0+10);
  await h.button(1);
  await h.guiUntil(app=>app.drag,'Welcome drag starts');
  const movement=[];
  for(const delta of [20,40,60,80,60,40,20,0]){
    const before=await performance(gui);
    await h.point(x0+20+delta,y0+10);
    await h.guiUntil(app=>app.x0===x0+delta,'Welcome moves by '+delta);
    movement.push(await performance(gui,before));
  }
  await h.button(0);

  const keyboard=[];
  for(let i=0;i<4;i++){
    const before=await performance(gui);
    await h.key('F1');
    keyboard.push(await performance(gui,before,true));
  }
  assert(movement.every(sample=>sample.paint>0&&sample.pixels>0));
  assert(keyboard.every(sample=>sample.paint>0&&sample.input>0));
  const cycles=[];
  if(mode!=='baseline'){
    await h.key('CTRL+K');await h.type('calculator');await h.key('ENTER');
    // CPU and XMS snapshots are read separately. Wait for both to reflect the allocation.
    const allocated=s=>s.layers?.cache.bytes>0 && s.gui.cpu.heapPages*4096>=s.layers.cache.bytes;
    let shown=await h.until(s=>allocated(s) && s.resources.usage[0]?.program==='KGCALC.EXE',
      'Calculator raster allocated');
    const token=shown.bridge.tokens[0];
    assert(token);
    for(let i=0;i<3;i++){
      const prior=shown.layers.cache;
      await h.click(290,gui.height-16);
      const idle=await h.until(s=>s.layers?.primary[0]?.hidden===2 && s.layers.cache.bytes===0 &&
        s.layers.cache.hiddenPages>prior.hiddenPages && s.gui.cpu.heapPages<shown.gui.cpu.heapPages,'Hidden raster pages released');
      assert.equal(idle.bridge.tokens[0],token);
      assert(idle.gui.cpu.heapPages<shown.gui.cpu.heapPages);
      await h.click(230,gui.height-16);
      shown=await h.until(s=>s.layers?.primary[0]?.hidden===0 && allocated(s) &&
        s.layers.cache.builds>prior.builds,'Rebuild from retained commands');
      assert.equal(shown.bridge.tokens[0],token);
      assert(shown.layers.cache.bytes<=shown.layers.cache.budget);
      cycles.push({visible:shown.gui.cpu.heapPages,hidden:idle.gui.cpu.heapPages,cache:shown.layers.cache});
    }
    assert.equal(new Set(cycles.map(c=>c.visible)).size,1);
    h.pass('Workspace switches return and rebuild raster pages without leaking desktop heap');
  }
  await writeFile(join(output,'performance.json'),JSON.stringify({video,mode,kib,movement,keyboard,cycles},null,2)+'\n');
  await h.exit(vector);
  await h.unchangedFd();
  h.pass('Native desktop memory, actual window movement and input-to-present measurements');
  await h.finish();
}catch(error){
  await h.fail(error);
  throw error;
}finally{
  await h.close();
}
