import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {KGUI32_BOOT_URL,KGUI32_FD_BOOT_URL,KGUI32_HIGH_COLOR_BOOT_URL,KGUI32_PAIRED_BOOT_URL,KGUI32_EXPANDED_BOOT_URL,KGUI32_EXPANDED_HIGH_COLOR_BOOT_URL} from '../src/bundled-kgui32';
import {fullHdd,withHddFile,inspectHdd} from '../scripts/kgui32-hdd-fat.mjs';
import {fatReadFile,fatList,fatFreeSpace,openDiskImage} from '../src/api/fat';
import {wideWorkspace,inspectFat} from '../scripts/kgui32-workspace-fat.mjs';
const manifest=JSON.parse(readFileSync('public/kgui32/manifest.json','utf8'));
describe('independent native PM32 GUI image',()=>{
 it('reserves both 64 KiB file generations in the disposable ASCII FD fixture',()=>{
  if(!manifest.enabled)return;
  const original=readFileSync('public/kgui32/'+manifest.image),before=createHash('sha256').update(original).digest('hex'),fixture=wideWorkspace(original),disk=inspectFat(fixture),source=inspectFat(original);
  expect(createHash('sha256').update(original).digest('hex')).toBe(before);
  let free=0;for(let c=2;c<1223;c++)if(!disk.next(c))free+=1024;expect(free).toBeGreaterThanOrEqual(131072);
  for(const name of ['IO.SYS','MSDOS.SYS','COMMAND.COM','K386.EXE','K32IO.EXE','K32HOST.EXE','K32PROC.EXE','KGUILDR.EXE','KGUI32.EXE','KGEDIT.EXE','KGSAVE64.EXE'])expect(disk.files.get(name)).toEqual(source.files.get(name));
 });
 it('offers separate explicit boot choices only after generation',()=>{
  expect(KGUI32_FD_BOOT_URL).toBe(manifest.enabled?`./?fd1=./kgui32/${manifest.image}&run=1&mem=16`:undefined);
  expect(KGUI32_PAIRED_BOOT_URL).toBe(manifest.enabled&&manifest.application_distribution?`./?fd1=./kgui32/${manifest.application_distribution.image}&hdd=./kgui32/${manifest.application_distribution.hdd.image}&run=1&mem=16`:KGUI32_FD_BOOT_URL&&manifest.workspace_hdd?`${KGUI32_FD_BOOT_URL}&hdd=./kgui32/${manifest.workspace_hdd.image}`:KGUI32_FD_BOOT_URL);
  expect(KGUI32_BOOT_URL).toBe(manifest.enabled&&manifest.standalone_hdd?.hdd_boot_supported?`./?hdd=./kgui32/${manifest.standalone_hdd.image}&run=1&mem=16`:KGUI32_PAIRED_BOOT_URL);
  expect(KGUI32_HIGH_COLOR_BOOT_URL).toBe(KGUI32_BOOT_URL?KGUI32_BOOT_URL+'&video=cirrus':undefined);
  expect(KGUI32_EXPANDED_BOOT_URL).toBe(KGUI32_BOOT_URL&&manifest.runtime_profiles?.expanded?KGUI32_BOOT_URL.replace('mem=16','mem=32'):undefined);
  expect(KGUI32_EXPANDED_HIGH_COLOR_BOOT_URL).toBe(KGUI32_EXPANDED_BOOT_URL?KGUI32_EXPANDED_BOOT_URL+'&video=cirrus':undefined);
 });
 it('ships a separate native HDD boot profile with exact system files and no duplicate driver',()=>{
  if(!manifest.enabled)return;
  const h=manifest.standalone_hdd;
  expect(h.hdd_boot_supported).toBe(true);expect(h.fd_required).toBe(false);expect(h.dos_boot_drive).toBe('A:');
  const bytes=readFileSync('public/kgui32/'+h.image);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(h.sha256);
  expect(bytes.toString('ascii',256+4,256+8)).toBe('IPL1');expect(bytes.toString('ascii',256+4*256+3,256+4*256+11)).toBe('KHDS2V1!');
  const disk=openDiskImage(bytes,h.image),fd=openDiskImage(readFileSync('public/kgui32/'+manifest.image),manifest.image);
  for(const name of ['MSDOS.SYS','COMMAND.COM','K386.EXE','K32IO.EXE','K32HOST.EXE','K32PROC.EXE','KV98VID.EXE','KVTERM.COM','KGUILDR.EXE','KGUI32.EXE'])expect(fatReadFile(disk,name)).toEqual(fatReadFile(fd,name));
  const io=fatReadFile(disk,'IO.SYS');expect(createHash('sha256').update(io).digest('hex')).toBe(h.oem.io_sha256);
  expect(new TextDecoder().decode(io)).toContain('KHDDIOP1');
  expect(new TextDecoder().decode(fatReadFile(disk,'CONFIG.SYS'))).not.toContain('DEVICE=KHD98.SYS');
  expect(new TextDecoder().decode(fatReadFile(disk,'AUTOEXEC.BAT'))).toContain('SET COMSPEC=A:\\COMMAND.COM');
  expect(fatList(disk,'/WORK')).toEqual([]);
  expect(fatFreeSpace(disk).free).toBe(h.initial_free_bytes);
  const entries=inspectHdd(bytes).entries;
  for(const name of ['CONFIG.SYS','AUTOEXEC.BAT'])expect(entries.get(name)?.attr).toBe(32);
  expect(entries.get('COMMAND.COM')?.attr).toBe(33);
  for(const app of manifest.application_distribution.relocated){
   expect(fatList(disk,'/').some(e=>e.name===app)).toBe(false);
   expect(createHash('sha256').update(fatReadFile(disk,'APPS/'+app)).digest('hex')).toBe(h.applications.find((e:{name:string})=>e.name==='APPS/'+app).sha256);
  }
 });
 it('pins native sources, preserves the base disk and packages the private GUI ABI',()=>{
  if(!manifest.enabled)return;
  expect(manifest.source_dirty).toBe(false);
  const pin=readFileSync('scripts/prepare-msdos4-cpanel-ci.sh','utf8').match(/source_commit=([a-f0-9]{40})/)?.[1];
  const base=JSON.parse(readFileSync('public/k386/manifest.json','utf8'));
  expect(manifest.source_commit).toBe(pin);expect(base.source_commit).toBe(pin);expect(manifest.base_image_sha256).toBe(base.sha256);
  const image=readFileSync('public/kgui32/'+manifest.image);
  expect(createHash('sha256').update(image).digest('hex')).toBe(manifest.sha256);
  expect(manifest.files_workspace_browser).toBe(1);expect(manifest.files_editor_launch).toBe(1);expect(manifest.workspace_recovery_api).toBe(1);expect(manifest.keyboard_modifiers).toBe(1);expect(manifest.editor_tools).toEqual(['find','replace','shift-selection','lf-crlf','adaptive-viewport','recovery']);
  expect(manifest.text_encoding).toBe('shift-jis');expect(manifest.japanese_glyphs).toBe('pc98-cg-rom');expect(manifest.japanese_ime).toBe(true);
  const jp=fatReadFile(openDiskImage(image,manifest.image),'JPDEMO.TXT');expect(new TextDecoder('shift_jis').decode(jp)).toContain('日本語');expect(new TextDecoder('shift_jis').decode(jp)).toContain('ｶﾅ');
  expect(manifest.v86_hdd_read_only).toBe(0);expect(manifest.v86_work_create).toBe(1);expect(manifest.v86_work_replace).toBe(1);expect(manifest.v86_work_edit_kib).toBe(128);
  expect(manifest.v86_work_trash).toBe(1);expect(manifest.v86_memory_moves).toBe(4096);expect(manifest.v86_private_drives).toBe(1);
  const vdos=fatReadFile(openDiskImage(image,manifest.image),'VDOS.EXE');expect(new TextDecoder().decode(vdos.slice(28,36))).toBe('K386APP1');
  expect(manifest.bitmap_sdk).toMatchObject({format:'rgb565',max_width:384,max_height:256,upload_chunk_bytes:3040,atomic_replace:true,owner_generation_checked:true,source_crop:true,canvas_clip:true,viewer:'KGIMAGE.EXE',disk_save:true,compact_elf_file_alignment:16});
  expect(manifest.window_menu).toMatchObject({version:1,activation:'titlebar-left-tap',right_click_required:false,paged:true,modal_commands_disabled:true,item_height:36});expect(manifest.window_menu.apps).toHaveLength(7);expect(manifest.window_menu.apps).toContain('KGCAL.EXE');
  expect(manifest.window_menu.placement).toEqual(['maximize','restore','left','right']);
  expect(manifest.utility_apps.calendar).toEqual({executable:'KGCAL.EXE',date_source:'DOS',years:[1980,2099]});expect(manifest.utility_apps.calculator_memory).toEqual(['add','subtract','recall','clear']);expect(manifest.utility_apps.clock_stopwatch.resolution_seconds).toBe(1);
  expect(manifest.widget_sdk).toBe(4);expect(manifest.graphical_clients).toContain('KGEDIT.EXE');
  const editor=fatReadFile(openDiskImage(image,manifest.image),'KGEDIT.EXE');expect(new TextDecoder().decode(editor.slice(72,80))).toBe('K32EXE01');expect(editor[92]).toBe(231);
  const files=Buffer.from(fatReadFile(openDiskImage(image,manifest.image),'KGFILES.EXE'));expect(files.readUInt32LE(92)).toBe(487);
  expect(manifest.work_management).toMatchObject({version:1,path_components:3,copy_max_bytes:1048576,trash_hidden:true,trash_empty_folders:true,overwrites:false});
  expect(manifest.files_manager).toMatchObject({breadcrumbs:true,drive_panel:true,system_files_visible_by_default:false,tmp_text_preview_bytes:1048576,tmp_text_search:true});
  expect(manifest.settings).toMatchObject({executable:'KGSET.EXE',shortcut:'F9',boot_files:['CONFIG.SYS','AUTOEXEC.BAT'],apply_after_reboot:true});
  expect(manifest.memo).toEqual({executable:'KGEDIT.EXE',shortcut:'F4',work_file:'NOTE.TXT'});
  expect(manifest.runtime_profiles).toEqual({dynamic_pm32:true,slot_limit:256,dos_slot_limit:256,memory_driven:true,mailbox_group:4,low_xms_kib:1024,reclaim:true,directory_version:3,default:{extended_memory_mb:16,application_slots:2},expanded:{extended_memory_mb:32,application_slots:4},manager_version:2,manager_bytes:264,pm32_private_bytes:4194304,high_memory_driver:'KXMS32.SYS',capture_driver:'KXHIGH.SYS',physical_ceiling:33554432});expect(manifest.dedicated_gui_context).toBe(true);expect(manifest.application_slots).toBe(2);expect(manifest.gui_bits).toBe(32);expect(manifest.dos_files_read_only).toBe(false);expect(manifest.workspace_save_api).toBe(1);expect(manifest.workspace_information_api).toBe(1);expect(manifest.writable_workspace).toBe('auto: verified HDD / WORK');expect(manifest.workspace_fd_fallback).toBe('A:\\WORK');expect(manifest.root_browser_read_only).toBe(true);
  expect(manifest.omitted_base_fixtures).toEqual(['DATA32.BIN']);
  expect(manifest.files.some((f:{name:string})=>f.name==='DATA32.BIN')).toBe(false);
  const disk=openDiskImage(image,manifest.image),old=openDiskImage(readFileSync('public/k386/'+base.image),base.image);
  for(const name of ['IO.SYS','MSDOS.SYS','COMMAND.COM','KDESK.EXE','K386.EXE','K32HOST.EXE'])expect(fatReadFile(disk,name)).toEqual(fatReadFile(old,name));
  expect(new TextDecoder().decode(fatReadFile(disk,'CONFIG.SYS'))).toBe(new TextDecoder().decode(fatReadFile(old,'CONFIG.SYS')).replace('DEVICE=FDXMS286.SYS\r\n','DEVICE=KXHIGH.SYS\r\nDEVICE=FDXMS286.SYS\r\nDEVICE=KXMS32.SYS\r\n')+'LASTDRIVE=E\r\nDEVICE=KHD98.SYS\r\n');
  expect(fatReadFile(disk,'KHD98.SYS').length).toBeGreaterThan(0);expect(fatReadFile(disk,'HDDFLT.COM').length).toBeGreaterThan(0);
  const auto=new TextDecoder().decode(fatReadFile(disk,'AUTOEXEC.BAT'));
  expect(auto).toContain('K386.EXE\r\nK32IO.EXE\r\nK32HOST.EXE\r\nKV98VID.EXE\r\nK32PROC.EXE\r\nKGUILDR.EXE\r\n');expect(auto).not.toContain('\r\nKDESK.EXE\r\n');
  expect(auto).not.toContain('HDDFLT');
  const exe=fatReadFile(disk,'KGUI32.EXE');expect(new TextDecoder().decode(exe.slice(72,80))).toBe('K32EXE01');expect(exe[80]|exe[81]<<8).toBe(257);expect(exe[92]).toBe(23);
  for(const name of ['KGUILDR.EXE','KGUI32.EXE']){const b=fatReadFile(disk,name);expect(b[0]|b[1]<<8).toBe(0x5a4d);}
 });
 it('ships the same bounded original IME dictionary on all boot profiles',()=>{
  if(!manifest.enabled)return;
  expect(manifest.ime.schemes).toEqual(['romaji','jis-kana']);expect(manifest.ime.scripts).toEqual(['hiragana','katakana']);
  expect(manifest.ime.conversion).toBe('dictionary-phrase');expect(manifest.ime.learning).toBe(false);
  expect(manifest.ime.preedit_bytes).toBe(96);expect(manifest.ime.candidate_limit).toBe(16);
  const info=manifest.ime.dictionary;
  for(const image of [manifest.image,manifest.application_distribution.image,manifest.standalone_hdd.image]){
   const d=fatReadFile(openDiskImage(readFileSync('public/kgui32/'+image),image),info.name);
   expect(d.length).toBe(info.bytes);expect(d.length).toBeLessThanOrEqual(32768);expect(createHash('sha256').update(d).digest('hex')).toBe(info.sha256);
   const b=Buffer.from(d);expect(b.subarray(0,8).toString('ascii')).toBe('KGIMED1\0');expect(b.readUInt32LE(8)).toBe(1);expect(b.readUInt32LE(12)).toBe(b.length);expect(b.readUInt32LE(16)).toBe(info.readings);expect(info.readings).toBeGreaterThan(700);
   let h=2166136261;for(const c of b.subarray(32))h=Math.imul(h^c,16777619)>>>0;expect(h).toBe(b.readUInt32LE(20));
   let count=0;for(let at=32;at<b.length;){const end=at+b.readUInt16LE(at);expect(end).toBeGreaterThan(at+4);expect(end).toBeLessThanOrEqual(b.length);const n=b[at+2],c=b[at+3];expect(n).toBeGreaterThan(0);expect(c).toBeGreaterThan(0);expect(c).toBeLessThanOrEqual(12);let p=at+4+n;for(let i=0;i<c;i++)p+=1+b[p];expect(p).toBe(end);count++;at=end;}expect(count).toBe(info.readings);
  }
 });
 it('ships resource declarations and GUI-independent binary I/O on HDD and complete FD',()=>{
  if(!manifest.enabled)return;
  expect(manifest.practical_sdk).toMatchObject({abi:258,resource_descriptor:'K32RES01',private_bytes:4194304,guard_pages:1});
  expect(manifest.common_io).toMatchObject({feature:256,helper:'K32IO.EXE',chunk_bytes:4096,max_bytes:1048576,gui_independent:true,revision_checked:true});
  expect(manifest.ime.user_dictionary).toMatchObject({name:'USERIME.DIC',manager:'KGWORDS.EXE',max_readings:256,explicit_save:true});
  for(const [name,prefix] of [[manifest.image,''],[manifest.standalone_hdd.image,'APPS/']]){
   const disk=openDiskImage(readFileSync('public/kgui32/'+name),name);
   expect(fatReadFile(disk,'K32IO.EXE').length).toBeGreaterThan(1000);
   for(const app of ['PRACT32.EXE','KGEDIT.EXE','KGIMAGE.EXE','KGWORDS.EXE']){
    const packed=Buffer.from(fatReadFile(disk,prefix+app)),resource=packed.readUInt32LE(84)-24;
    expect(packed.readUInt16LE(80)).toBe(258);expect(packed.readUInt32LE(92)&256).toBe(256);
    expect(packed.toString('ascii',resource,resource+8)).toBe('K32RES01');expect(packed.readUInt16LE(resource+10)).toBe(24);
    expect(packed.readUInt32LE(resource+12)).toBe(app==='PRACT32.EXE'?65536:16384);
   }
  }
 });
 it('ships native DOS Japanese terminal planes, diagnostic and concise guide',()=>{
  if(!manifest.enabled)return;
  expect(manifest).toMatchObject({v86_ems_frame:{segment:0xc000,pages:4,page_bytes:16384},v86_ems_maps:['save','restore','multi','segments'],v86_xms_regions:['resize','hma','umb','umb-split','a20'],v86_xms_locks:255,v86_memory_quota_kib:8192});
  expect(manifest.dos_terminal_modes).toMatchObject({grcg:['tdw','rmw','compare','indirect'],egc:['mask','fill','cpu-rop','movsw-shift','cross-word'],bios_line:true,version:2,helper:'KV98VID.EXE',diagnostic:'KVTERM.COM',columns:[40,80],rows:[20,25],gaiji_glyphs:188,private_vram_bytes:262144,graphics_pages:2,independent_access_display_pages:true,graphics_colors:16,semigraphics:true,snapshot_chunk_bytes:848,read_only:true});
  expect(manifest.dos_terminal).toMatchObject({version:2,columns:80,rows:25,character_plane:'pc98-tvram-u16',attribute_plane:'pc98-u16',snapshot_bytes:8032,transport_chunk_bytes:992,shift_jis_output:true,pc98_attributes:true,blink:true,diagnostic:'TERM98.COM'});
  expect(manifest.shortened_base_guides).toEqual(['K386.TXT']);
  expect(manifest.shortened_fd_guides).toEqual(['KDESK.TXT']);
  for(const image of [manifest.image,manifest.application_distribution.image,manifest.standalone_hdd.image]){
   const disk=openDiskImage(readFileSync('public/kgui32/'+image),image);
   expect(fatReadFile(disk,'TERM98.COM').length).toBeGreaterThan(100);
   const guide=fatReadFile(disk,'K386.TXT');expect(guide.length).toBeLessThan(4096);expect(new TextDecoder().decode(guide)).toContain('TERM98.COM');
   const kdesk=fatReadFile(disk,'KDESK.TXT');
   if(image===manifest.standalone_hdd.image)expect(kdesk.length).toBeGreaterThan(4096);
   else {
    expect(kdesk.length).toBeLessThanOrEqual(1024);
    expect(new TextDecoder().decode(kdesk)).toContain('then type KDESK');
   }
  }
  const disk=openDiskImage(readFileSync('public/kgui32/'+manifest.image),manifest.image);
  const chart=fatReadFile(disk,'COLORS.BMP');
  const chartInfo=new DataView(chart.buffer,chart.byteOffset,chart.byteLength);
  expect(manifest.fd_color_chart).toEqual({name:'COLORS.BMP',width:64,height:48});
  expect([chartInfo.getInt32(18,true),chartInfo.getInt32(22,true),chartInfo.getUint16(28,true)]).toEqual([64,48,8]);
  expect(new Set(chart.subarray(chartInfo.getUint32(10,true))).size).toBe(256);
  const sample=fatReadFile(disk,'SAMPLE.BMP');expect(sample[0]).toBe(66);expect(sample[1]).toBe(77);
  const packed=Buffer.from(fatReadFile(disk,'KGIMAGE.EXE'));expect(packed.readUInt32LE(92)).toBe(495);const elf=packed.subarray(packed.readUInt32LE(84)),ph=elf.readUInt32LE(28);expect(elf.readUInt32LE(ph+28)).toBe(16);expect(elf.readUInt32LE(ph+8)%4096).toBe(0);
  expect(manifest.application_distribution.legacy_fd_free_bytes).toBeGreaterThanOrEqual(24*1024);
 });
 it('ships protected processes and stream-aware shell on HDD and complete FD',()=>{
  if(!manifest.enabled)return;
  expect(manifest.process_api).toMatchObject({version:1,feature:512,helper:'K32PROC.EXE',gui_independent:true,parent_owns_children:true,stderr_redirect:true,work_commands:true,batch_repeat_limit:100,generation_checked:true,message_bytes:64,pipe_bytes:512,stream_chunk_bytes:256,retains_original_on_failure:true});
  expect(manifest.image_transport).toMatchObject({request_bytes:3144,status_header_bytes:72,control_reply_bytes:72,successful_upload_roundtrip_bytes:3216,metrics_record:'KGXFER01'});
  expect(manifest.process_api).toMatchObject({broker_version:3,records:32,shared_records:true,max_children:30,dynamic_xms:true,message_slots:16,message_pool:64,pipes:32,shell_pipeline_commands:5,background_jobs:'dynamic',background_pipelines:true,shell_services:true,separate_console_stderr:true,independent_ipc:'receiver-admits-live-peer'});
  expect(manifest.fd_omitted_diagnostics).toEqual(['MEM32.EXE','XARRAY32.EXE','K32MIX.COM','KRESCHK.COM','K32MEM.EXE','K32CPU.COM','XMEM.EXE','XCHILD.EXE','KHELLO.EXE','CASE.EXE','FAULT.EXE','KFILE.EXE','EMSCHK.COM','XMSCHK.COM','P98TEST.COM','MANSMOKE.BAS','FUNCTEST.BAS',
   'K386TEST.COM','XARRAY.EXE','BADABI.EXE','BADENT.EXE','BADELF.EXE','BADOVR.EXE','BADSIZE.EXE','BADPTR32.EXE','BADMZ.EXE','BADAPP.EXE','BADTIMER.EXE','ROMWRITE.EXE','MZTEST.EXE','FLAGS.EXE','DF.EXE','DTA.EXE','KEYCHK.EXE','HEAP32.EXE',
   'FILE32.EXE','INPUT32.EXE','SPIN32.EXE','HELLO32.EXE','K386CPU.COM',
   'PORT.EXE','FPU.EXE','TIMER.EXE','MEMORY.EXE','PROCESS.EXE','INTWAIT.EXE']);
  expect(manifest.legacy_fd_only_omissions).toEqual(['K32RUN.EXE','MANDEL.BAS']);
  const standalone=openDiskImage(readFileSync('public/kgui32/'+manifest.standalone_hdd.image),manifest.standalone_hdd.image);
  expect(fatReadFile(standalone,'MANDEL.BAS').length).toBeGreaterThan(0);
  expect(fatReadFile(standalone,'K32RUN.EXE').length).toBeGreaterThan(1024);
  expect(manifest.fd_omitted_aliases).toEqual(['EDIT98.EXE']);
  for(const [image,prefix] of [[manifest.image,''],[manifest.standalone_hdd.image,'APPS/']]){
   const d=openDiskImage(readFileSync('public/kgui32/'+image),image);
   for(const app of ['KSH32.EXE','KTOOL32.EXE','PROCTEST.EXE']){
    const b=Buffer.from(fatReadFile(d,prefix+app)),elf=b.readUInt32LE(84);
    expect(b.readUInt16LE(80)).toBe(258);
    expect(b.readUInt32LE(92)).toBe(783);
    expect(b.toString('ascii',elf-24,elf-16)).toBe('K32RES01');
    expect(b.readUInt32LE(elf-4)).toBe(65536);
   }
   const calendar=Buffer.from(fatReadFile(d,prefix+'KGCAL.EXE'));
   expect(calendar.toString('ascii',72,80)).toBe('K32EXE01');
   const settings=Buffer.from(fatReadFile(d,prefix+'KGSET.EXE'));
   expect(settings.toString('ascii',72,80)).toBe('K32EXE01');
   expect(settings.readUInt16LE(80)).toBe(257);expect(settings.readUInt32LE(92)).toBe(295);
   for(const helper of ['K32PROC.EXE','KPRUN.COM','KVEXT.COM'])expect(fatReadFile(d,helper).length).toBeGreaterThan(100);
  }
  const fd=openDiskImage(readFileSync('public/kgui32/'+manifest.image),manifest.image),hd=openDiskImage(readFileSync('public/kgui32/'+manifest.standalone_hdd.image),manifest.standalone_hdd.image);
  expect(manifest.fd_shared_notices).toEqual(['K386LIC.TXT','KGLIC.TXT']);
  const shared=Buffer.from(fatReadFile(hd,'KGLIC.TXT'));
  expect(shared.length).toBeGreaterThan(1000);
  expect(Buffer.from(fatReadFile(hd,'K386LIC.TXT'))).toEqual(shared);
  for(const image of [manifest.image,manifest.application_distribution.image]){
   const disk=openDiskImage(readFileSync('public/kgui32/'+image),image);
   const guide=Buffer.from(fatReadFile(disk,'LICENSE.TXT'));
   for(const name of ['CPLIC.TXT','KDLIC.TXT','FILERLIC.TXT','EDITLIC.TXT']){
    expect(Buffer.from(fatReadFile(hd,name))).toEqual(shared);
    expect(Buffer.from(fatReadFile(disk,name)).toString()).toContain('LICENSE.TXT');
   }
   expect(guide.subarray(-shared.length)).toEqual(shared);
   const original=Buffer.from(fatReadFile(hd,'LICENSE.TXT')).toString('latin1');
   expect(guide.toString('latin1').split('\r\nKGUI32 original extension')[0].replaceAll('See shared license below.\r\n',shared.toString('latin1'))).toBe(original);
   expect(fatReadFile(disk,'EMM386.EXE')).toEqual(fatReadFile(hd,'EMM386.EXE'));
  }
  expect(fatReadFile(fd,'KDATA.TXT')).toEqual(fatReadFile(hd,'KDATA.TXT'));
  expect(fatReadFile(fd,'KDATA.TXT')).toHaveLength(16);
  const excluded=[...manifest.fd_omitted_diagnostics,...manifest.fd_omitted_aliases,...manifest.fd_shared_notices];
  expect(fatList(fd,'/').some(e=>excluded.includes(e.name))).toBe(false);
  expect(fatReadFile(fd,'EDIT.EXE')).toEqual(fatReadFile(hd,'EDIT98.EXE'));
  for(const name of ['FILE32.EXE','INPUT32.EXE','SPIN32.EXE','HELLO32.EXE','K386CPU.COM',
   'PORT.EXE','FPU.EXE','TIMER.EXE','MEMORY.EXE','PROCESS.EXE','INTWAIT.EXE']){
   expect(fatReadFile(hd,name).length).toBeGreaterThan(100);
  }
  expect(fatReadFile(hd,'MEM32.EXE').length).toBeGreaterThan(65536);
  for(const name of ['K386TEST.COM','XARRAY.EXE','BADABI.EXE','BADENT.EXE','BADELF.EXE','BADOVR.EXE','BADSIZE.EXE','BADPTR32.EXE','BADMZ.EXE','BADAPP.EXE','BADTIMER.EXE','ROMWRITE.EXE','MZTEST.EXE','FLAGS.EXE','DF.EXE','DTA.EXE','KEYCHK.EXE'])
   expect(fatReadFile(hd,name).length).toBeGreaterThan(100);
 });
 it('pairs a new marked FAT16 workspace with the unchanged FD fallback',()=>{
  if(!manifest.enabled)return;
  const hdd=manifest.workspace_hdd,bytes=readFileSync('public/kgui32/'+hdd.image);
  expect(bytes.length).toBe(hdd.bytes);expect(bytes.length).toBe(41564416);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(hdd.sha256);
  expect(hdd.filesystem).toBe('FAT16');expect(hdd.logical_sector_bytes).toBe(1024);
  const volume=openDiskImage(bytes,hdd.image);
  expect(new TextDecoder().decode(fatReadFile(volume,'HDD.ID'))).toBe('KHDPROOF');
  expect(fatList(volume,'/').some(e=>e.name==='WORK'&&e.isDir)).toBe(true);
  expect(fatList(volume,'/WORK')).toEqual([]);
  expect(fatFreeSpace(volume)).toEqual({total:41435136,free:hdd.initial_free_bytes});
  expect(hdd.initial_free_bytes).toBe(41426944);
 });
 it('ships relocated apps only on HDD and preserves an explicit complete FD',()=>{
  if(!manifest.enabled)return;
  const d=manifest.application_distribution;
  const compact=readFileSync('public/kgui32/'+d.image),hdd=readFileSync('public/kgui32/'+d.hdd.image);
  expect(createHash('sha256').update(compact).digest('hex')).toBe(d.sha256);
  expect(createHash('sha256').update(hdd).digest('hex')).toBe(d.hdd.sha256);
  const fd=openDiskImage(compact,d.image),hd=openDiskImage(hdd,d.hdd.image);
  const legacy=openDiskImage(readFileSync('public/kgui32/'+manifest.image),manifest.image);
  for(const name of d.relocated){
   expect(fatList(fd,'/').some(e=>e.name===name)).toBe(false);
   expect(fatReadFile(hd,'APPS/'+name)).toEqual(fatReadFile(legacy,name));
  }
  expect(d.hdd.packages).toEqual(['KGTIMER.KGP','KGNOTES.KGP','KXCSV001.KGP']);
  const boot=openDiskImage(readFileSync('public/kgui32/'+manifest.standalone_hdd.image),manifest.standalone_hdd.image);
  for(const name of d.hdd.packages){
   const pkg=Buffer.from(fatReadFile(hd,'APPS/'+name));
   expect(pkg.length).toBeLessThanOrEqual(65536);
   expect(pkg.subarray(72,80).toString()).toBe('K32EXE01');
   expect(pkg.subarray(40,48).toString().trim()).toBe(name.slice(0,-4));
   expect(pkg[56]).toBe(0);
   const external=name.startsWith('KX');
   if(external){
    expect(pkg.toString('ascii',160,164)).toBe('KGP2');
    expect(pkg.readUInt32LE(164)).toBe(2);
    expect(pkg.toString('ascii',192,195)).toBe('CSV');
    expect(pkg.toString('ascii',172,182)).toBe('CSV Viewer');
   }
   const checked=external?Buffer.concat([pkg.subarray(0,48),pkg.subarray(56)]):pkg.subarray(96);
   const checksum=checked.reduce((h,c)=>Math.imul(h^c,16777619)>>>0,2166136261);
   expect(pkg.subarray(48,56).toString()).toBe(checksum.toString(16).padStart(8,'0').toUpperCase());
   expect(Buffer.from(fatReadFile(boot,'APPS/'+name))).toEqual(pkg);
   expect(fatList(hd,'APPS').some(e=>e.name===name.replace('.KGP','.EXE'))).toBe(false);
  }
  expect(fatReadFile(fd,'MANDEL.BAS')).toEqual(fatReadFile(boot,'MANDEL.BAS'));
  expect(fatFreeSpace(fd).free).toBe(d.fd_free_bytes);
  expect(d.fd_free_bytes).toBeGreaterThan(d.legacy_fd_free_bytes+65536);
  expect(fatFreeSpace(hd).free).toBe(d.hdd.initial_free_bytes);
  expect(d.hdd_boot_supported).toBe(false);
 });

 it('fills an HDD fixture without orphaning pre-existing Work files',()=>{
  if(!manifest.enabled)return;
  const original=readFileSync('public/kgui32/'+manifest.standalone_hdd.image);
  const payload=Buffer.from('pre-existing BMP bytes');
  const before=withHddFile(original,'NOTE.BMP',payload);
  for(const directoryFull of [false,true]){
   const after=inspectHdd(fullHdd(before,{directoryFull}));
   expect(after.files.get('WORK/NOTE.BMP')).toEqual(payload);
   expect(after.files.get('WORK/BASE.TXT')?.toString()).toBe('preserve me\n');
   expect(after.files.get('WORK/NOTE.TXT')?.toString()).toBe('original on HDD\n');
   expect(after.free).toBe(directoryFull?1:0);
  }
 });

});
