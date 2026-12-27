import {inspectTerminal} from './kgui32-terminal-inspect.mjs';
import {inspectExpanded} from './kgui32-expanded-inspect.mjs';
// Locate private CPL3 GUI pages by actual PTEs and all CPU-published samples.
// No addresses or screen content are taken from an executable; no RAM writes.
export async function inspectBitmaps(page){
 const s=await inspectTerminal(page);if(!s?.terminals)return null;
 const expanded=await inspectExpanded(page);if(!expanded)return null;
 const bitmapState=await page.evaluate(({runtime,address,capacity,slots,tokens})=>{
  const read=(p,n)=>atob(window.np2debug.np2.readMemoryBase64(p,n).base64),w=(b,o)=>b.charCodeAt(o)|b.charCodeAt(o+1)<<8,d=(b,o)=>(w(b,o)|w(b,o+2)<<16)>>>0;
  const r=read(runtime,1024),g=read(address,256),heap=window.Module.HEAPU8,base=window.kguiTerminalXmsBacking;
  if(base===undefined||!w(r,40)||d(r,944)!==16||d(r,880)!==0x3147554b)return null;
  const table=read(d(r,24)+8192,4096);let first=-1;
  for(let i=0;i<1024;i++)if((d(table,i*4)&7)===7){first=i;break;}if(first<0)return null;
  const start=base+(d(table,first*4)&0xfffff000);if(start<0||start+308>heap.length)return null;
  const u=o=>(heap[start+o]|heap[start+o+1]<<8|heap[start+o+2]<<16|heap[start+o+3]<<24)>>>0;
  // inspectTerminal already bound this backing using all actual CPU samples.
  // Read current private pages atomically, rather than comparing live frame
  // counters with an earlier context switch's sample.
  if(u(0)!==d(r,880)||u(4)!==d(r,884)||u(64)!==0x3254474b)return null;
  const dynamic=u(236)===3;
  if(u(192)!==0x3153474b||u(132)!==capacity||!(dynamic?u(204)===8:[196608,393216].includes(u(204))))return null;
  function app(ptr,n){
   if(ptr<0x800000||n>0x100000||ptr>0xc00000-n)return null;
   const out=new Uint8Array(n);for(let at=0;at<n;){const v=ptr+at,p=d(table,((v-0x800000)>>>12)*4);if((p&5)!==5)return null;const len=Math.min(n-at,4096-(v&4095)),from=base+(p&0xfffff000)+(v&4095);if(from<0||from+len>heap.length)return null;out.set(heap.subarray(from,from+len),at);at+=len;}return new DataView(out.buffer);
  }
  function plane(ptr,stride,id,front,bytes){
   const at=dynamic?app(ptr+id*stride+front*4,4)?.getUint32(0,true):ptr+id*stride+front*(stride/2);
   return at?app(at,bytes):null;
  }
  const bitmaps=Array.from({length:capacity},(_,id)=>{
   const m=app(u(196)+id*36,36);if(!m)return null;const v=o=>m.getUint32(o,true),width=v(12),height=v(16),front=v(28);
   if(width>384||height>256||front>1)return null;
   const raw=width&&height&&v(32)?plane(u(200),u(204),id,front,width*height*2):null;
   const frame=app(u(208)+id*3144,3144),draws=[];
   if(frame&&frame.getUint32(8,true)===2&&frame.getUint32(36,true)<=40){
    for(let i=0;i<frame.getUint32(36,true);i++){const p=72+i*76;draws.push({op:frame.getUint32(p,true),x:frame.getInt32(p+4,true),y:frame.getInt32(p+8,true),w:frame.getInt32(p+12,true),h:frame.getInt32(p+16,true),color:frame.getUint32(p+20,true),handle:frame.getUint32(p+24,true),text:[2,3].includes(frame.getUint32(p,true))?Array.from(new Uint8Array(frame.buffer,p+28,48),v=>String.fromCharCode(v)).join('').split('\0')[0]:undefined,sourceWidth:frame.getUint16(p+28,true),sourceHeight:frame.getUint16(p+30,true),clipX:frame.getUint16(p+32,true),clipY:frame.getUint16(p+34,true),clipW:frame.getUint16(p+36,true),clipH:frame.getUint16(p+38,true)});}
   }
   const pixels=raw?Array.from({length:width*height},(_,i)=>raw.getUint16(i*2,true)):[];
   let hash=2166136261;for(const value of pixels){hash=Math.imul(hash^(value&255),16777619)>>>0;hash=Math.imul(hash^(value>>8),16777619)>>>0;}
   let secondary=null;
   if(dynamic?u(248)===8:u(236)===2&&u(248)===65536){
    const e=app(u(240)+id*36,36);if(!e)return null;const ev=o=>e.getUint32(o,true),ew=ev(12),eh=ev(16),ef=ev(28);
    if(ew>128||eh>128||ef>1)return null;
    const ep=ew&&eh&&ev(32)?plane(u(244),u(248),id,ef,ew*eh*2):null;
    const pixels=ep?Array.from({length:ew*eh},(_,i)=>ep.getUint16(i*2,true)):[];let hash=2166136261;for(const value of pixels){hash=Math.imul(hash^(value&255),16777619)>>>0;hash=Math.imul(hash^(value>>8),16777619)>>>0;}
    secondary={generation:ev(0),token:ev(4),handle:ev(8),width:ew,height:eh,uploaded:ev(20),revision:ev(24),front:ef,valid:ev(32),pixels,hash};
   }
   const gen=d(g,232+id*4),handle=d(g,184+id*4),uploaded=d(g,200+id*4),pending=d(g,216+id*4),geometry=id<2?84+id*24:144+(id-2)*24;
   return {generation:v(0),token:v(4),handle:v(8),width,height,uploaded:v(20),revision:v(24),front,valid:v(32),pixels,hash,
    native:{generation:gen,handle,uploaded,pending},window:Object.fromEntries(['x','y','w','h','sx','sy'].map((key,i)=>[key,u(geometry+i*4)])),
    secondary,surfacesVersion:u(236),surfaceBudget:u(252),draws,consistent:!!v(32)&&v(0)===slots[id].generation&&gen===v(0)&&v(4)===tokens[id]&&handle===v(8)&&uploaded===width*height*2&&v(20)===uploaded&&!pending};
  });
  const canvasBytes=u(276)===0x3257474b&&u(300)===0x3143474b?u(304):0;
  // Read both front/back pointers for both planes, even before an owner
  // has published a valid frame. A non-image allocation can share this heap.
  function emptyBanks(ptr){
   const banks=app(ptr,capacity*8);
   if(!banks)return false;
   for(let i=0;i<capacity*8;i+=4)if(banks.getUint32(i,true))return false;
   return true;
  }
  const noImageBuffers=dynamic&&u(248)===8&&emptyBanks(u(200))&&emptyBanks(u(244));
  return {bitmaps,heapPages:d(r,788),canvasBytes,noImageBuffers};
 },{runtime:s.gui.runtime,address:s.gui.address,capacity:expanded.capacity,slots:expanded.slots,tokens:expanded.bridge?.clients.map(c=>c.token)??[]});
 return {...s,expanded,bitmaps:bitmapState?.bitmaps??null,bitmapHeap:bitmapState&&{pages:bitmapState.heapPages,canvasBytes:bitmapState.canvasBytes,noImageBuffers:bitmapState.noImageBuffers}};
}
