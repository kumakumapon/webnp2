// Actions-only acceptance: real single-finger Canvas taps, never RAM writes.
import assert from 'node:assert/strict';
import {endWindowTask} from './kgui32-task-controls.mjs';
import {fnv} from './practical32-harness.mjs';
import {assertOnlyWindowLayoutChanged} from './kgui32-hdd-fat.mjs';
import {shellInput} from './process32-tests.mjs';
const ITEM=24576,BACK=24608,NEXT=24610;
export async function menuTests(p,video){
 const {h,until,samples}=p;assert.equal(h.manifest.window_menu.right_click_required,false);
 const vector=await h.bootHdd();
 await h.page().evaluate(()=>{window.menuTouchProof={starts:0,ends:0,right:0};const c=document.querySelector('#canvas');c.addEventListener('touchstart',()=>window.menuTouchProof.starts++);c.addEventListener('touchend',()=>window.menuTouchProof.ends++);c.addEventListener('mousedown',e=>{if(e.button===2)window.menuTouchProof.right++;});});
 const draws=(s,id)=>s.bitmaps[id]?.draws??[];
 async function tap(x,y){
  const c=h.page().locator('#canvas');await c.scrollIntoViewIfNeeded();const box=await c.boundingBox();assert(box);
  const s=await p.inspect();await h.page().touchscreen.tap(box.x+x*box.width/s.gui.width,box.y+y*box.height/s.gui.height);
 }
 async function control(id,code){
  const s=await h.until(s=>s.canvases[id]?.controls.includes(code),'touch control '+code);
  const d=s.canvases[id].buttons.find(d=>d.id===code),origin=h.canvasOrigin(s,id);
  await tap(origin.x+d.x+Math.floor(d.w/2),origin.y+d.y+Math.floor(d.h/2));
 }
 // Inspect the actual hit targets, including rows beside custom content.
 async function checkRow(id,keys){
  await h.until(s=>{
   const canvas=s.canvases[id];
   if(!canvas)return false;
   const row=keys.map(key=>canvas.buttons.find(b=>b.id===key));
   return row.every((b,i)=>b&&b.x>=0&&b.y>=0&&b.w>=12&&b.h>=18&&b.x+b.w<=canvas.width&&b.y+b.h<=canvas.height&&
    (!i||(b.y===row[0].y&&b.h===row[0].h&&b.x===row[i-1].x+row[i-1].w+4)));
  },'Shared control row '+keys.join(','));
 }
 async function open(id){const s=await p.inspect(),r=s.bitmaps[id].window;await tap(r.x+36,r.y+16);return until(s=>draws(s,id).some(d=>d.op===3&&d.handle===BACK),'titlebar Menu '+id);}
 async function choose(id,item,section=0){
  await open(id);
  if(section){
   const tab=24612+section;
   await control(id,tab);
   await until(s=>draws(s,id).some(d=>d.handle===tab&&d.color===0x2768d3),'Tap menu section '+section);
  }
  for(let page=0;page<12;page++){
   const s=await p.inspect(),entries=draws(s,id).filter(d=>d.op===3&&d.handle>=ITEM&&d.handle<ITEM+24);
   const target=entries.find(d=>typeof item==='string'?d.text===item:d.handle===ITEM+item);
   if(target){await control(id,target.handle);await until(s=>s.expanded.slots[id].state===0||!draws(s,id).some(d=>d.handle===BACK),'menu command acknowledged: '+item);return;}
   if(!draws(s,id).some(d=>d.handle===NEXT))break;
   const first=entries[0]?.handle;assert(first!==undefined);
   await control(id,NEXT);await until(s=>draws(s,id).some(d=>d.handle>=ITEM&&d.handle<ITEM+24&&d.handle!==first)&&!draws(s,id).some(d=>d.handle===first),'touch menu next page');
  }
  throw Error('Menu item not reached '+item);
 }
 async function welcome(x,y){const s=await p.inspect();await tap(60,s.gui.height-16);await until(s=>s.gui.app.active===0,'touch Welcome');await tap(x,y);}
 async function endByTap(id){
  let s=await p.inspect();
  if(s.gui.app.active!==id+2){
   await tap(330+146*id,s.gui.height-16);
   s=await until(s=>s.gui.app.active===id+2,'touch taskbar slot '+id);
  }
  const frame=s.bitmaps[id].window;
  await endWindowTask(tap,frame,s.expanded,id);
  await until(s=>s.expanded.slots[id].state===0,'touch End '+id);
 }
 await welcome(130,192);await until(s=>samples(s)[0]===0x3243474b&&samples(s)[2]>0,'real calculator from mobile launcher');
 await checkRow(0,[55,56,57,47]);
 for(const key of [52,50]){await control(0,key);await until(s=>samples(s)[6]===(key===52?4:42),'touch calculator digit');}
 await choose(0,0);await until(s=>!draws(s,0).some(d=>d.handle===BACK),'memory add exits menu');
 await control(0,99);await until(s=>samples(s)[6]===0,'clear calculation preserves memory');
 await choose(0,2);await until(s=>samples(s)[6]===42,'paged touch memory recall');
 await choose(0,3);await choose(0,4);await choose(0,2);await until(s=>samples(s)[6]===0,'touch memory clear');
 await h.key('F1');await until(s=>draws(s,0).some(d=>d.handle===BACK),'keyboard F1 opens menu');await h.key('TAB');await until(s=>s.gui.app.active===2&&draws(s,0).some(d=>d.handle===BACK),'Tab belongs to the open menu');await h.key('ESC');await until(s=>!draws(s,0).some(d=>d.handle===BACK),'Esc closes keyboard menu');
 p.pass('390px browser: single-finger launcher/titlebar menu, paged memory add/recall/clear and normal calculator controls', {video});
 await welcome(292,192);await until(s=>samples(s,1)[0]===0x324b474b&&samples(s,1)[2]>0,'second real clock owner');
 await open(1);
 // The minimum clock client shows two menu entries per page.
 await control(1,NEXT);
 await until(s=>draws(s,1).some(d=>d.text==='Start / stop')&&
  !draws(s,1).some(d=>d.handle===ITEM+2),'clock mode renders Start / stop without a hit target');
 await control(1,BACK);
 await until(s=>!draws(s,1).some(d=>d.handle===BACK)&&draws(s,1).some(d=>d.handle===119),'clock returns from the disabled menu page');
 await choose(1,1);await until(s=>samples(s,1)[14]===1,'touch stopwatch mode');
 await checkRow(1,[115,114,113]);
 await control(1,115);
 await until(s=>samples(s,1)[6]>=1&&samples(s,1)[15]===1,'stopwatch advances');
 await open(1);const before=samples(await p.inspect(),1)[6];await until(s=>samples(s,1)[6]>before&&draws(s,1).some(d=>d.handle===BACK)&&draws(s,1).some(d=>d.text==='[x] Stopwatch'),'checked Stopwatch and timer continue under the menu');
 await control(1,BACK);await until(s=>draws(s,1).some(d=>d.handle===115),'return from menu to stopwatch');await control(1,115);
 const stopped=await until(s=>samples(s,1)[15]===0,'stop stopwatch'),seconds=samples(stopped,1)[6];await h.page().waitForTimeout(1300);assert.equal(samples(await p.inspect(),1)[6],seconds);
 await control(1,114);await until(s=>samples(s,1)[6]===0,'touch stopwatch reset');
 p.pass('Independent clock/stopwatch starts, advances through a menu, stops and resets with only visible taps');
 await choose(0,5);await until(s=>s.expanded.slots[0].state===0,'calculator menu close');
 await welcome(130,266);await until(s=>samples(s)[0]===0x3345474b&&samples(s)[2]>0,'touch Editor launcher');
 await checkRow(0,[601,602,603,604,605]);
 await p.appType(0,'menu memo');let s=await until(s=>samples(s)[4]===9&&samples(s)[5]===fnv('menu memo'),'all actual text bytes acknowledged');const hash=samples(s)[5];assert.equal(samples(s)[8],1);
 const r=s.bitmaps[0].window;await tap(r.x+17,r.y+78);await until(s=>samples(s)[6]===0&&samples(s)[7]===0,'touch selection start');await choose(0,'Selection mode');await tap(r.x+49,r.y+78);await until(s=>samples(s)[6]===4&&samples(s)[7]===0&&samples(s)[5]===hash,'selection mode uses a tapped endpoint');await choose(0,'Selection mode');
 await choose(0,'Select all',2);await until(s=>samples(s)[6]!==samples(s)[7],'touch select all');
 await choose(0,'Copy');await until(s=>!draws(s,0).some(d=>d.handle===BACK),'touch copy');
 await choose(0,'Use CRLF');await until(s=>draws(s,0).some(d=>d.text?.includes('CRLF')),'touch CRLF');
 await choose(0,'Find');await until(s=>samples(s)[9]===5,'touch find dialog');
 const dialog=await h.until(s=>s.canvases[0]?.window&&s.canvases[0].controls.includes(843),'Find has its own modal window');
 await tap(r.x+36,r.y+16);
 await h.until(s=>s.gui.app.heartbeat>dialog.gui.app.heartbeat+3&&s.canvases[0]?.window===dialog.canvases[0].window&&
  s.canvases[0].controls.includes(843)&&!s.primaryCanvases[0].controls.includes(BACK),'The parent menu stays blocked while Find is open');
 assert.equal(samples(await p.inspect())[5],hash);
 await control(0,843);await until(s=>samples(s)[9]===0,'cancel find');
 await choose(0,'Close');await until(s=>samples(s)[9]===2,'menu Close requires unsaved confirmation');assert.equal(samples(await p.inspect())[5],hash);await control(0,802);await until(s=>samples(s)[9]===0&&samples(s)[8]===1,'cancel close retains document');
 await choose(0,'Close');await until(s=>samples(s)[9]===2,'repeat explicit close');await control(0,801);await until(s=>s.expanded.slots[0].state===0,'explicit discard closes Editor');
 p.pass('Editor menu reaches selection/copy/EOL/find; modal sheet prevents commands; cancelled close preserves the exact dirty document');
 await welcome(292,230);await until(s=>samples(s)[0]===0x3246474b&&samples(s)[2]>0,'touch Files launcher');
 await checkRow(0,[100,101,102,103]);
 await choose(0,2,1);await until(s=>samples(s)[9]&32,'Files menu switches to Work');await choose(0,6);await until(s=>s.expanded.slots[0].state===0,'Files menu close');
 await welcome(292,266);await until(s=>samples(s)[0]===0x3149474b&&samples(s)[2]>0&&s.bitmaps[0].consistent,'touch Images launcher');s=await p.inspect();const imageHash=s.bitmaps[0].hash;
 await choose(0,4,1);s=await until(s=>s.bitmaps[0].consistent&&s.bitmaps[0].hash!==imageHash,'Images menu invert with filename focus');
 const inverted=s.bitmaps[0].hash;
 await checkRow(0,[105,104,117,112]);
 await choose(0,13);
 await h.until(s=>s.canvases[0]?.window&&s.canvases[0].controls.includes(27),'Images close opens a separate confirmation');
 await control(0,27);
 await until(s=>s.bitmaps[0].consistent&&s.bitmaps[0].hash===inverted&&samples(s)[14]&&!(samples(s)[15]>>4),
   'Cancel keeps the edited image and returns to its controls');
 await choose(0,6);await until(s=>s.bitmaps[0].consistent&&s.bitmaps[0].hash===imageHash,'Images menu undo');
 await choose(0,13);await until(s=>s.expanded.slots[0].state===0,'Images menu closes clean original');
 await welcome(292,164);await until(s=>samples(s)[0]===0x32574b47&&samples(s)[2]>0,'touch dictionary launcher');
 await checkRow(0,[101,102,103,104]);
 await checkRow(0,[105,106]);
 await open(0);await control(0,24614);
 await until(s=>draws(s,0).some(d=>d.handle===ITEM+4)&&!draws(s,0).some(d=>d.handle===ITEM),'Dictionary Recovery tab');
 await control(0,BACK);await until(s=>!draws(s,0).some(d=>d.handle===BACK),'Dismiss dictionary menu');
 await choose(0,7);await until(s=>samples(s)[19]!==0,'dictionary IME menu');await choose(0,8);await until(s=>s.expanded.slots[0].state===0,'dictionary menu close');
 p.pass('Files, Images and dictionary menus execute owned commands; invert/Undo restores every image pixel without saving');
 const monthDrawn=(s,month)=>draws(s,0).some(d=>d.text===String(month).replace(/(\d{4})(\d{2})/,'$1-$2'));
 function calendarLayout(s){
  const frame=s.bitmaps[0].window,width=frame.w-16,height=frame.h-64;
  if(samples(s)[8]!==width||samples(s)[9]!==height)return false;
  // The shared grid keeps a four-pixel gap and bottom inset after resizing.
  const rowHeight=height>=188?36:28;
  const keys=['p','t','n','q'];
  const edge=i=>8+Math.floor(i*(width-12)/keys.length);
  return keys.every((key,i)=>draws(s,0).some(d=>d.op===3&&d.handle===key.charCodeAt(0)&&
   d.x===edge(i)&&d.x+d.w===edge(i+1)-4&&d.h===rowHeight&&d.y+d.h===height-4));
 }
 await welcome(292,302);
 // The retained calendar frame and the driver's window geometry are
 // published separately when Calendar replaces a differently sized app.
 s=await until(s=>samples(s)[0]===0x314c4143&&samples(s)[2]>0&&
  monthDrawn(s,samples(s)[6])&&calendarLayout(s),'mobile DOS calendar publishes its month and window');
 const today=samples(s)[6],day=samples(s)[7],calendarFrame=s.bitmaps[0].window;
 assert(today>=198001&&today<=209912&&day>=1&&day<=31);
 await control(0,'n'.charCodeAt(0));
 const next=today%100===12?today+89:today+1;
 await until(s=>samples(s)[6]===next&&samples(s)[7]===0&&monthDrawn(s,next),'calendar next month');
 await control(0,'t'.charCodeAt(0));
 await until(s=>samples(s)[6]===today&&samples(s)[7]===day&&monthDrawn(s,today),'Today uses the DOS date');
 await tap(calendarFrame.x+calendarFrame.w-72,calendarFrame.y+14);
 s=await until(s=>s.bitmaps[0].window.w===s.gui.width-16&&calendarLayout(s),'touch maximize and client resize');
 let frame=s.bitmaps[0].window;
 await tap(frame.x+frame.w-72,frame.y+14);
 await until(s=>Object.keys(calendarFrame).every(k=>s.bitmaps[0].window[k]===calendarFrame[k])&&calendarLayout(s),'restore exact original rectangle and controls');
 for(const placement of ['left','right','restore']){
  frame=(await p.inspect()).bitmaps[0].window;
  await tap(frame.x+frame.w-106,frame.y+14);
  await until(s=>{
   const w=s.bitmaps[0].window;
   return calendarLayout(s)&&(placement==='left'?w.x===8:placement==='right'?w.x+w.w===s.gui.width-8:
    Object.keys(calendarFrame).every(k=>w[k]===calendarFrame[k]));
  },'touch tile '+placement);
 }
 await control(0,'q'.charCodeAt(0));
 await until(s=>s.expanded.slots[0].state===0,'close mobile calendar');
 p.pass('Calendar uses the DOS date. Touch month selection, Today, maximize, tile and restore use the real CPL3 window');

 await endByTap(1); // The 16 MiB profile needs its second slot for a shell child.
 await welcome(130,302);
 frame=(await until(s=>s.gui.app.active===2&&samples(s)[0]===0x3248534b,'mobile shell launcher')).bitmaps[0].window;
 await shellInput(p,'KTOOL32.EXE cat\r');
 await p.untilProcess(s=>samples(s)[1]===2,'foreground cat waits for input');
 await tap(frame.x+300,frame.y+frame.h-16);
 await p.untilProcess(s=>samples(s)[8]===1&&samples(s)[1]===1&&samples(s)[7]===0,'visible EOF closes stdin');
 await shellInput(p,'KTOOL32.EXE wait\r');
 await p.untilProcess(s=>samples(s)[1]===2&&s.process.tasks.some(t=>t.parent&&t.state===2),'foreground wait');
 await tap(frame.x+236,frame.y+frame.h-16);
 await p.untilProcess(s=>samples(s)[8]===2&&samples(s)[7]===0xffffff7e,'visible Cancel reaps foreground child');
 await endByTap(0);
 p.pass('Single-finger EOF and Cancel reach the active protected shell through its terminal');
 const touch=await h.page().evaluate(()=>window.menuTouchProof);assert(touch.starts>40&&touch.ends>40);assert.equal(touch.right,0);assertOnlyWindowLayoutChanged(p.original,await h.disk('hdd'));
 await p.cleanup(vector);p.pass('Actual browser touch events, zero right clicks, only the intended HDD layout change, unchanged FD and complete CPU/XMS/handle reclamation',touch);
}
