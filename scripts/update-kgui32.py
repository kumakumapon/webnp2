#!/usr/bin/env python3
"""Generate an independent native PM32 desktop disk, without changing other images."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import struct
import sys

def add_workspace(image):
    """Add an empty FAT12 directory without touching the original boot files."""
    def get(c):
        value = struct.unpack_from('<H', image, 1024+c*3//2)[0]
        return value >> 4 if c & 1 else value & 4095
    cluster = next(c for c in range(2, 1223) if not get(c))
    for start in (1024, 3072):
        at = start+cluster*3//2
        old = struct.unpack_from('<H', image, at)[0]
        struct.pack_into('<H', image, at, (old & 15) | 0xfff0 if cluster & 1 else (old & 0xf000) | 0xfff)
    root = next(at for at in range(5*1024, 11*1024, 32) if image[at] == 0)
    image[root:root+32] = bytes(32)
    image[root:root+11] = b'WORK       '
    image[root+11] = 16
    struct.pack_into('<HH', image, root+24, 0x21, cluster)
    at = (9+cluster)*1024
    image[at:at+1024] = bytes(1024)
    for offset, name, child in ((0, b'.          ', cluster), (32, b'..         ', 0)):
        image[at+offset:at+offset+11] = name
        image[at+offset+11] = 16
        struct.pack_into('<HH', image, at+offset+24, 0x21, child)
    return {'name':'WORK','size':0,'attributes':16,'sha256':hashlib.sha256(b'').hexdigest()}

def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result

def workspace_hdd(root, destination):
    """New data volume only; never open or format a user's saved image."""
    image = module('kgui_hdd', root/'scripts/update-pc98-hdd-proof.py').make_hdd()
    start = 256+264*256
    for fat in (start+1024, start+21*1024):
        struct.pack_into('<H', image, fat+3*2, 0xffff)
    entry = start+41*1024+32
    image[entry:entry+11] = b'WORK       '
    image[entry+11] = 16
    struct.pack_into('<HH', image, entry+24, 0x21, 3)
    directory = start+57*1024+4096
    for offset, name, cluster in ((0,b'.          ',3),(32,b'..         ',0)):
        image[directory+offset:directory+offset+11] = name
        image[directory+offset+11] = 16
        struct.pack_into('<HH', image, directory+offset+24, 0x21, cluster)
    sha = hashlib.sha256(image).hexdigest()
    name = f'workspace-{sha[:12]}.thd'
    (destination/name).write_bytes(image)
    return {'image':name,'sha256':sha,'bytes':len(image),'filesystem':'FAT16',
            'logical_sector_bytes':1024,'initial_free_bytes':10114*4096,
            'disposable_volume_marker':'KHDPROOF'}

RELOCATED = ('KGCALC.EXE', 'KGCLOCK.EXE', 'KGCAL.EXE', 'KGSET.EXE', 'KGFILES.EXE', 'KGEDIT.EXE',
             'COUNT32.EXE', 'ARGS32.EXE', 'KGIMAGE.EXE', 'KGWORDS.EXE', 'PRACT32.EXE', 'KSH32.EXE', 'KTOOL32.EXE', 'PROCTEST.EXE')

# Keep the original K386 diagnostics and the duplicate DOS editor executable
# on their own disks. The complete GUI floppy still includes EDIT.EXE.
FD_OMITTED_DIAGNOSTICS = ('MEM32.EXE', 'XARRAY32.EXE', 'K32MIX.COM', 'KRESCHK.COM', 'K32MEM.EXE', 'K32CPU.COM','XMEM.EXE','XCHILD.EXE','KHELLO.EXE','CASE.EXE','FAULT.EXE','KFILE.EXE','EMSCHK.COM','XMSCHK.COM','P98TEST.COM','MANSMOKE.BAS','FUNCTEST.BAS',
                          'K386TEST.COM', 'XARRAY.EXE', 'BADABI.EXE', 'BADENT.EXE',
                          'BADELF.EXE', 'BADOVR.EXE', 'BADSIZE.EXE', 'BADPTR32.EXE','BADMZ.EXE','BADAPP.EXE','BADTIMER.EXE','ROMWRITE.EXE','MZTEST.EXE','FLAGS.EXE','DF.EXE','DTA.EXE','KEYCHK.EXE', 'HEAP32.EXE',
                          'FILE32.EXE','INPUT32.EXE','SPIN32.EXE','HELLO32.EXE','K386CPU.COM',
                          'PORT.EXE','FPU.EXE','TIMER.EXE','MEMORY.EXE','PROCESS.EXE','INTWAIT.EXE')
LEGACY_ONLY_OMISSIONS = ('K32RUN.EXE', 'MANDEL.BAS')
FD_OMITTED_ALIASES = ('EDIT98.EXE',)
FD_NOTICE_LINKS = ('CPLIC.TXT','KDLIC.TXT','FILERLIC.TXT','EDITLIC.TXT')
FD_SHARED_NOTICES = ('K386LIC.TXT', 'KGLIC.TXT')
FD_OMITTED = FD_OMITTED_DIAGNOSTICS + FD_OMITTED_ALIASES + FD_SHARED_NOTICES

def fd_notices(files):
    # Preserve every heading, copyright and license on both GUI floppies.
    # Combine only byte-identical texts. Never omit a changed notice.
    shared = files['KGLIC.TXT']
    guide = files['LICENSE.TXT']
    if not shared or any(files[n] != shared for n in FD_NOTICE_LINKS + FD_SHARED_NOTICES) or shared not in guide:
        raise ValueError('Review the separate K386/KGUI32 notices before packaging the FD')
    return (guide.replace(shared, b'See shared license below.\r\n') +
            b'\r\nKGUI32 original extension and shared license referenced above\r\n' + shared)

FD_KDESK_GUIDE = (
    b'Kuma Desktop (KDESK): compatibility desktop for PC-98\r\n\r\n'
    b'Use F10 in KGUI32 to return to DOS, then type KDESK.\r\n'
    b'F1 Help  F2 Launcher  F3 Files  F4 Memo  F5 About  F9 Paint\r\n'
    b'Tab switches windows. Ctrl+K opens Find. F10 returns to DOS.\r\n'
    b'Tap the top menus or taskbar. Drag a title to move its window.\r\n'
    b'Use the lower-right grip to resize. Ctrl+G maximizes or restores.\r\n'
    b'To launch in Japanese, run ECHO JA>KUMAUI.CFG from this directory.\r\n'
    b'The full KDESK.TXT guide is on the HDD and the KDESK boot disk.\r\n'
)

PACKAGES = ('KGTIMER', 'KGNOTES', 'KXCSV001')

def application_package(source, stem):
    if stem == 'KXCSV001':
        return (source/'tools/kgui32/build/KXCSV001.KGP').read_bytes()
    # Tag a conventional K32EXE01 without modifying the executable payload.
    # The guest checks the ID and the FNV checksum before copying any bytes.
    body = bytearray((source/'tools/kgui32/build'/(stem+'.EXE')).read_bytes())
    if len(body) > 65536 or body[72:80] != b'K32EXE01':
        raise ValueError(f'Invalid optional application {stem}')
    checksum = 2166136261
    for byte in body[96:]:
        checksum = ((checksum ^ byte) * 16777619) & 0xffffffff
    body[40:72] = f'{stem:<8}{checksum:08X}'.encode('ascii').ljust(32, b'\0')
    return bytes(body)

def application_hdd(root, destination, files):
    # Build offline from a NEW marked volume. No mounted/user image is opened.
    temporary = workspace_hdd(root, destination)
    image = bytearray((destination/temporary['image']).read_bytes())
    start = 256+264*256
    fat, rootdir, data = start+1024, start+41*1024, start+57*1024
    def link(cluster, value):
        for offset in (fat, fat+20*1024):
            struct.pack_into('<H', image, offset+cluster*2, value)
    link(4, 0xffff)
    entry = rootdir+64
    image[entry:entry+11] = b'APPS       '
    image[entry+11] = 16
    struct.pack_into('<HH', image, entry+24, 0x21, 4)
    directory = data+2*4096
    for offset, name, cluster in ((0,b'.          ',4),(32,b'..         ',0)):
        image[directory+offset:directory+offset+11] = name
        image[directory+offset+11] = 16
        struct.pack_into('<HH', image, directory+offset+24, 0x21, cluster)
    next_cluster = 5
    entries = []
    for index, name in enumerate((*RELOCATED, 'KGAPPS.DAT', *(stem+'.KGP' for stem in PACKAGES))):
        content = files[name]
        count = (len(content)+4095)//4096
        first = next_cluster
        if first+count > 10118:
            raise ValueError('Application volume exceeds FAT16 capacity')
        for i in range(count):
            c = next_cluster; next_cluster += 1
            link(c, c+1 if i+1<count else 0xffff)
            at = data+(c-2)*4096
            image[at:at+min(4096,len(content)-i*4096)] = content[i*4096:(i+1)*4096]
        at = directory+(index+2)*32
        base, ext = name.split('.')
        image[at:at+11] = (base.ljust(8)+ext.ljust(3)).encode('ascii')
        image[at+11] = 33  # distribution applications are read-only
        struct.pack_into('<HHI', image, at+24, 0x21, first, len(content))
        entries.append({'name': 'APPS/'+name, 'bytes': len(content),
                        'sha256': hashlib.sha256(content).hexdigest()})
    sha = hashlib.sha256(image).hexdigest()
    name = f'apps-{sha[:12]}.thd'
    (destination/name).write_bytes(image)
    return {**temporary, 'image':name, 'sha256':sha,
            'initial_free_bytes': (10118-next_cluster)*4096, 'files':entries}

def fd_free(image):
    def get(c):
        value = struct.unpack_from('<H', image, 1024+c*3//2)[0]
        return value >> 4 if c & 1 else value & 4095
    return sum(not get(c) for c in range(2, 1223))*1024

def standalone_hdd(source, destination, app_hdd, files, autoexec):
    """Compose a separate bootable volume; keep the existing FD/data pair."""
    oem = source/'ports/pc98/hdd/build/oem/IO-HDD.SYS'
    if not oem.exists():
        raise ValueError('Build ports/pc98/hdd/oem.py before generating HDD boot media')
    selected = {n:d for n,d in files.items() if n not in RELOCATED}
    selected['IO.SYS'] = oem.read_bytes()
    selected['CONFIG.SYS'] = files['CONFIG.SYS'].replace(b'DEVICE=KHD98.SYS\r\n', b'')
    selected['AUTOEXEC.BAT'] = autoexec.replace(b'@ECHO OFF\r\n', b'@ECHO OFF\r\nSET COMSPEC=A:\\COMMAND.COM\r\nPATH A:\\;A:\\APPS\r\n', 1)
    selected['HDDTEST.EXE'] = (source/'ports/pc98/hdd/build/HDDTEST.EXE').read_bytes()
    builder = module('kgui_boot_hdd', source/'ports/pc98/hdd/boot_image.py')
    image, info = builder.compose((destination/app_hdd['image']).read_bytes(), selected,
        (source/'ports/pc98/hdd/build/boot1.bin').read_bytes(),
        (source/'ports/pc98/hdd/build/boot2.bin').read_bytes())
    sha = hashlib.sha256(image).hexdigest()
    name = f'hddboot-{sha[:12]}.thd'
    (destination/name).write_bytes(image)
    free = sum(struct.unpack_from('<H', image, builder.FAT+c*2)[0]==0
               for c in range(2,builder.CLUSTERS+2))*builder.CLUSTER
    return {**info, 'image':name, 'sha256':sha, 'bytes':len(image),
            'filesystem':'FAT16','logical_sector_bytes':1024,'initial_free_bytes':free,
            'disposable_volume_marker':'KHDPROOF','base_apps_hdd_sha256':app_hdd['sha256'],
            'applications':app_hdd['files'],'hdd_boot_supported':True,
            'oem':json.loads((oem.parent/'hdd-oem.json').read_text())}

def main():
    source = Path(sys.argv[1]).resolve()
    root = Path(__file__).resolve().parents[1]
    subprocess.run(['make', '-C', str(source/'tools/kgui32'), 'all', 'csv'], check=True)
    subprocess.run(['make', '-C', str(source/'ports/pc98/hdd'), 'all'], check=True)
    base = json.loads((root/'public/k386/manifest.json').read_text())
    commit = subprocess.check_output(['git','-C',str(source),'rev-parse','HEAD'],text=True).strip()
    dirty = bool(subprocess.check_output(['git','-C',str(source),'status','--porcelain'],text=True))
    if not base.get('enabled') or base.get('source_commit') != commit or base.get('source_dirty') != dirty:
        raise ValueError('Regenerate the base K386 image from the same native source first')
    original = (root/'public/k386'/base['image']).read_bytes()
    assert hashlib.sha256(original).hexdigest() == base['sha256']
    up = module('kgui32_files', root/'scripts/update-msdos4-cpanel.py')
    files = up.disk_files(original)
    # K386's 70 KiB binary stress fixture is unrelated to the GUI. Keep its
    # original disk intact; reserve space here for recovery and FD Work.
    del files['DATA32.BIN']
    # Use the SDK's compact ELF file layout on the GUI media. Keep the MZ
    # stub, virtual addresses, ABI and every mapped byte unchanged.
    packer = module('kgui_elf', source/'tools/k38632/package.py')
    for name in ('COUNT32.EXE', 'ARGS32.EXE', 'VIEW32.EXE', 'FAULT32.EXE'):
        original_exe = files[name]
        offset, length = struct.unpack_from('<II', original_exe, 84)
        if offset+length != len(original_exe):
            raise ValueError(f'Invalid overlay length in {name}')
        compact_elf = packer.compact_elf(original_exe[offset:])
        header = bytearray(original_exe[:offset])
        struct.pack_into('<I', header, 88, len(compact_elf))
        files[name] = bytes(header)+compact_elf
    files['KHD98.SYS'] = (source/'ports/pc98/hdd/build/KHD98.SYS').read_bytes()
    files['HDDFLT.COM'] = (source/'ports/pc98/hdd/build/HDDFLT.COM').read_bytes()
    files['KXMS32.SYS'] = (source/'tools/kxms32/build/KXMS32.SYS').read_bytes()
    files['KXHIGH.SYS'] = (source/'tools/kxms32/build/KXHIGH.SYS').read_bytes()
    files['CONFIG.SYS'] = files['CONFIG.SYS'].replace(b'DEVICE=FDXMS286.SYS\r\n', b'DEVICE=KXHIGH.SYS\r\nDEVICE=FDXMS286.SYS\r\nDEVICE=KXMS32.SYS\r\n')
    files['CONFIG.SYS'] += b'LASTDRIVE=E\r\nDEVICE=KHD98.SYS\r\n'
    for name in ('KGUILDR.EXE', 'KGUI32.EXE', 'KGPROOF.COM', 'KGCALC.EXE', 'KGCLOCK.EXE', 'KGCAL.EXE', 'KGSET.EXE', 'KGBAD.EXE', 'KGFILES.EXE', 'KGDIRBAD.EXE', 'KGDIRNO.EXE', 'KGEDIT.EXE', 'KGSAVEB.EXE', 'KGSAVENO.EXE', 'KGSAVE64.EXE', 'KGRECNEG.EXE', 'KGRECNON.EXE', 'KGIMAGE.EXE', 'KGBITBAD.EXE', 'KGWORDS.EXE'):
        files[name] = (source/'tools/kgui32/build'/name).read_bytes()
    files['PRACT32.EXE'] = (source/'tools/k38632/build/PRACT32.EXE').read_bytes()
    for name in ('KSH32.EXE','KTOOL32.EXE','PROCTEST.EXE','KPRUN.COM'):
        files[name] = (source/'tools/k38632/build'/name).read_bytes()
    files['K32PROC.EXE'] = (source/'tools/kproc/build/K32PROC.EXE').read_bytes()
    files['KVEXT.COM'] = (source/'tools/kvideo/build/KVEXT.COM').read_bytes()
    files['K32IO.EXE'] = (source/'tools/k32io/build/K32IO.EXE').read_bytes()
    files['SAMPLE.BMP'] = (source/'tools/kgui32/build/SAMPLE.BMP').read_bytes()
    files['VDOS.EXE'] = (source/'tools/k386/build/VDOS.EXE').read_bytes()
    files['KGLIC.TXT'] = (source/'tools/kgui32/LICENSE').read_bytes()
    # Keep full source guides on the separate K386 disk; the complete GUI FD
    # gets a concise offline guide and usable Work capacity.
    files['K386.TXT'] = (source/'tools/kgui32/TERMINAL.TXT').read_bytes()
    files['KV98VID.EXE'] = (source/'tools/kvideo/build/KV98VID.EXE').read_bytes()
    files['KVTERM.COM'] = (source/'tools/kvideo/build/KVTERM.COM').read_bytes()
    files['TERM98.COM'] = (source/'tools/k386/build/TERM98.COM').read_bytes()
    dictionary = (source/'tools/kgui32/build/KGIME.DIC').read_bytes()
    files['KGIME.DIC'] = dictionary
    # Keep the long preview above 64 KiB and leave space on the complete FD.
    files['BROWSE.TXT'] = b''.join(f'BROWSER LINE {i:04d} - read-only {"entry" if i < 1024 else "item"}\r\n'.encode('ascii')
                                  for i in range(1800))
    files['LINES.TXT'] = b'\n'*9000+b'FINAL LINE\n'
    files['EMPTY.TXT'] = b''
    files['EDITTEST.TXT'] = b'EDITOR FIXTURE\r\nSecond line\r\n'
    files['JPDEMO.TXT'] = '日本語\u3000カタカナ\u3000ひらがな\r\n半角: ｶﾅ / Shift-JIS\r\n'.encode('shift_jis')
    files['BINARY.TXT'] = bytes(range(256))
    autoexec = b'@ECHO OFF\r\nECHO KGUI32 independent desktop\r\nK386.EXE\r\nK32IO.EXE\r\nK32HOST.EXE\r\nKV98VID.EXE\r\nK32PROC.EXE\r\nKGUILDR.EXE\r\nECHO DOS fallback: type KDESK\r\n'
    helper = module('kgui32_image', source/'ports/pc98/image.py')
    excluded = {'IO.SYS','MSDOS.SYS','COMMAND.COM','AUTOEXEC.BAT','DOSLIC.TXT'}
    # Preserve all 256 swatches at a smaller size on capacity-limited floppies.
    fd_files = {**files, 'LICENSE.TXT': fd_notices(files), 'KDESK.TXT': FD_KDESK_GUIDE,
                'COLORS.BMP': (source/'tools/window/build/COLORS-FD.BMP').read_bytes()}
    for notice in FD_NOTICE_LINKS:
        fd_files[notice] = b'See LICENSE.TXT for the full copyright notice and license.\r\n'
    image, entries = helper.make_image(original[:1024], files['IO.SYS'],
        [(name,data) for name,data in fd_files.items() if name not in excluded and name not in FD_OMITTED and name not in LEGACY_ONLY_OMISSIONS],
        kernel=files['MSDOS.SYS'],command=files['COMMAND.COM'],autoexec=autoexec)
    entries.append(add_workspace(image))
    if fd_free(image) < 24*1024:
        raise ValueError(f'The complete KGUI32 FD needs 24 KiB free in Work, has {fd_free(image)} bytes')
    sha = hashlib.sha256(image).hexdigest()
    destination = root/'public/kgui32'
    destination.mkdir(exist_ok=True)
    hdd = workspace_hdd(root, destination)
    name = f'kgui32-{sha[:12]}.xdf'
    (destination/name).write_bytes(image)
    registry = (source/'tools/kgui32/build/KGAPPS.DAT').read_bytes()
    packages = {stem+'.KGP': application_package(source, stem) for stem in PACKAGES}
    app_hdd = application_hdd(root, destination, {**files, 'KGAPPS.DAT': registry, **packages})
    app_hdd['packages'] = list(packages)
    app_hdd['registry'] = {'path': 'APPS/KGAPPS.DAT', 'version': 1,
                           'entries': (len(registry)-8)//68, 'sha256': hashlib.sha256(registry).hexdigest()}
    boot_hdd = standalone_hdd(source, destination, app_hdd, files, autoexec)
    compact_files = [(n,d) for n,d in fd_files.items() if n not in excluded and n not in RELOCATED and n not in FD_OMITTED]
    compact, compact_entries = helper.make_image(original[:1024], files['IO.SYS'],
        compact_files, kernel=files['MSDOS.SYS'], command=files['COMMAND.COM'], autoexec=autoexec)
    compact_entries.append(add_workspace(compact))
    compact_sha = hashlib.sha256(compact).hexdigest()
    compact_name = f'kgui32-apps-{compact_sha[:12]}.xdf'
    (destination/compact_name).write_bytes(compact)
    distribution = {'image':compact_name,'sha256':compact_sha,'files':compact_entries,
                    'fd_free_bytes':fd_free(compact),'legacy_fd_free_bytes':fd_free(image),
                    'hdd':app_hdd,'directory':'APPS','relocated':list(RELOCATED),
                    'hdd_boot_supported':False}
    (destination/'manifest.json').write_text(json.dumps({
        'enabled':True,'image':name,'sha256':sha,
        'source_commit':commit,'source_dirty':dirty,
        'base_image_sha256':base['sha256'],'omitted_base_fixtures':['DATA32.BIN'],'files':entries,'extended_memory_mb':16,
        'gui_bits':32,'dedicated_gui_context':True,'application_slots':2,
        'runtime_profiles':{'dynamic_pm32':True,'slot_limit':256,'dos_slot_limit':256,'memory_driven':True,'mailbox_group':4,'low_xms_kib':1024,'reclaim':True,'directory_version':3,
                            'default':{'extended_memory_mb':16,'application_slots':2},
                            'expanded':{'extended_memory_mb':32,'application_slots':4},
                            'manager_version':2,'manager_bytes':264,'pm32_private_bytes':4194304,
                            'high_memory_driver':'KXMS32.SYS','capture_driver':'KXHIGH.SYS','physical_ceiling':33554432},
        'dos_files_read_only':False,'workspace_save_api':1,'workspace_information_api':1,
        'files_workspace_browser':1,'files_editor_launch':1,
        'work_management':{'version':1,'path_components':3,'copy_max_bytes':1048576,
            'operations':['copy','move','rename','mkdir','trash','restore'],
            'trash_directory':'KTRASH','trash_hidden':True,'trash_empty_folders':True,'overwrites':False},
        'settings':{'executable':'KGSET.EXE','shortcut':'F9','boot_files':['CONFIG.SYS','AUTOEXEC.BAT'],
            'controls':['xms','ems','files','buffers','fd98-autostart'],'apply_after_reboot':True},
        'memo':{'executable':'KGEDIT.EXE','shortcut':'F4','work_file':'NOTE.TXT'},
        'v86_hdd_read_only':0,'v86_work_create':1,'v86_work_replace':1,'v86_work_edit_kib':128,
        'v86_ems_frame':{'segment':0xc000,'pages':4,'page_bytes':16384},
        'v86_ems_maps':['save','restore','multi','segments'],'v86_xms_regions':['resize','hma','umb','umb-split','a20'],
        'v86_xms_locks':255,'v86_memory_quota_kib':8192,
        'v86_work_trash':1,'v86_memory_moves':4096,'v86_clone_probe':1,'v86_private_drives':1,
        'workspace_recovery_api':1,'editor_tools':['find','replace','shift-selection','lf-crlf','adaptive-viewport','recovery'],'keyboard_modifiers':1,
        'text_encoding':'shift-jis','japanese_glyphs':'pc98-cg-rom','japanese_ime':True,
        'ui_language':{'version':1,'languages':['en','ja'],'default':'en','switch':'F8','live_apps':True,'preserves_document_and_composition':True},
        'fd_omitted_diagnostics':list(FD_OMITTED_DIAGNOSTICS),
        'fd_omitted_aliases':list(FD_OMITTED_ALIASES),
        'fd_shared_notices':list(FD_SHARED_NOTICES),
        'legacy_fd_only_omissions':list(LEGACY_ONLY_OMISSIONS),
        'process_api':{'version':1,'feature':512,'helper':'K32PROC.EXE','shell':'KSH32.EXE','tools':'KTOOL32.EXE','diagnostics':['PROCTEST.EXE','KPRUN.COM'],'gui_independent':True,'records':32,'shared_records':True,'max_children':30,'broker_version':3,'dynamic_xms':True,'parent_owns_children':True,'generation_checked':True,'orphan_cancellation':True,'message_bytes':64,'message_slots':16,'message_pool':64,'pipes':32,'pipe_bytes':512,'stream_chunk_bytes':256,'shell_pipeline_commands':5,'background_jobs':'dynamic','background_pipelines':True,'shell_services':True,'separate_console_stderr':True,'stderr_redirect':True,'work_commands':True,'batch_repeat_limit':100,'independent_ipc':'receiver-admits-live-peer','shell_line_bytes':126,'redirection_max_bytes':1048576,'retains_original_on_failure':True},
        'dos_terminal_modes':{'version':2,'grcg':['tdw','rmw','compare','indirect'],'egc':['mask','fill','cpu-rop','movsw-shift','cross-word'],'bios_line':True,'helper':'KV98VID.EXE','diagnostic':'KVTERM.COM',
            'columns':[40,80],'rows':[20,25],'gaiji_glyphs':188,'private_vram_bytes':262144,'graphics_pages':2,'independent_access_display_pages':True,'backing_bytes':950272,'private_glyph_offset':675840,'extended_diagnostic':'KVEXT.COM','bios18_functions':[10,11,12,13,14,17,18,19,22,64,65,66],'keyboard_functions':[0,1,2,3,5],'dos_console_flush':True,'word_io_ports':[96,98,160,162,164,166],'denied_io_widths':[32],
            'graphics_max_width':640,'graphics_max_height':400,'graphics_colors':16,
            'semigraphics':True,'snapshot_chunk_bytes':848,'read_only':True},
        'dos_terminal':{'version':2,'columns':80,'rows':25,'character_plane':'pc98-tvram-u16',
                        'attribute_plane':'pc98-u16','snapshot_bytes':8032,'transport_chunk_bytes':992,
                        'shift_jis_output':True,'pc98_attributes':True,'blink':True,'diagnostic':'TERM98.COM'},
        'shortened_base_guides':['K386.TXT'],
        'shortened_fd_guides':['KDESK.TXT'],
        'fd_color_chart':{'name':'COLORS.BMP','width':64,'height':48},
        'shared_kdesk_image':{'file':'WORK/KGCLIP.BMP','verified_hdd':True,'max_width':256,'max_height':192,'pixel_format':'RGB565 in BMP24'},
        'shared_kdesk_text':{'file':'WORK/KGTEXT.TXT','verified_hdd':True,'encoding':'shift-jis','max_bytes':1024},
        'practical_sdk':{'version':1,'abi':258,'resource_descriptor':'K32RES01','private_bytes':4194304,'stack_min_bytes':4096,'stack_max_bytes':262144,'guard_pages':1,'diagnostic':'PRACT32.EXE','diagnostic_stack_bytes':65536,'min_heap_bytes':1048576},
        'common_io':{'version':1,'feature':256,'helper':'K32IO.EXE','max_bytes':1048576,'chunk_bytes':4096,'gui_independent':True,'revision_checked':True,'explicit_recovery':True,'retains_original_on_failure':True},
        'image_transport':{'version':1,'request_bytes':3144,'status_header_bytes':72,'control_reply_bytes':72,'successful_upload_roundtrip_bytes':3216,'metrics_record':'KGXFER01','copy_width_bytes':4,'owner_metadata_updates':1},
        'bitmap_sdk':{'version':2,'cache_version':3,'format':'rgb565','max_width':384,'max_height':256,
                      'surfaces_per_client':2,'secondary_max_width':128,'secondary_max_height':128,'desktop_buffer_bytes':0,'desktop_cache_budget_bytes':2097152,'present_strip_rows':128,'upload_chunk_bytes':3040,'atomic_replace':True,
                      'owner_generation_checked':True,'source_crop':True,'canvas_clip':True,
                      'viewer':'KGIMAGE.EXE','boundary_test':'KGBITBAD.EXE','sample':'SAMPLE.BMP',
                      'decoder':'bmp8-16-24-32-bi-rgb','zoom_percent':[50,100,200,400],'original_preview':True,'edits':['invert','horizontal-flip','undo','reset','brush'],
                      'disk_save':True,'workspace_flag':2,'encoded_max_bytes':294966,'legacy_encoded_max_bytes':147510,'recovery':True,'compact_elf_file_alignment':16},
        'ime':{'version':2,'schemes':['romaji','jis-kana'],'scripts':['hiragana','katakana'],
               'conversion':'dictionary-phrase','common_input_api':1,'inflected_lexemes':True,'user_dictionary':{'name':'USERIME.DIC','manager':'KGWORDS.EXE','max_readings':256,'max_bytes':32768,'explicit_save':True,'editor_reload':'F9','recovery_destination':'RECIME.DIC'},'preedit_bytes':96,'candidate_limit':16,
               'learning':False,'dictionary':{'name':'KGIME.DIC','bytes':len(dictionary),
                   'readings':struct.unpack_from('<I',dictionary,16)[0],
                   'sha256':hashlib.sha256(dictionary).hexdigest(),'license':'MIT (original KGUI32)'}},
        'desktop_shell':{'version':2,'kuma_menu':True,'search_shortcut':'Ctrl+K','switch_shortcut':'GRPH+Tab',
                         'layout_file':'KGUILAY.DAT','layout_on_verified_hdd':True,
                         'recent_items':'session apps and TXT/BMP','pins_file':'KGUIPINS.DAT',
                         'restart_checks_unsaved':True,'window_keys':['Alt+arrows','Alt+F4']},
        'files_manager':{'version':3,'drive_roots_read_only':True,'tree_items':192,'tree_bytes':8388608,
                         'work_depth':3,'staged_folders':True,'reversible_folder_trash':True,'tmp_folder_recovery':'unused sibling',
                         'breadcrumbs':True,'drive_panel':True,'system_files_visible_by_default':False,
                         'tmp_text_preview_bytes':1048576,'tmp_text_search':True},
        'desktop_preferences':{'version':2,'file':'KGUIPREF.DAT','languages':['en','ja'],
                               'themes':['classic','high-contrast'],'ime':['off','romaji','jis-kana'],
                               'shared_picker':['TXT','BMP'],'picker_drive_navigation':True,
                               'text_cells':[[8,16],[16,32]]},
        'image_clipboard':{'format':'RGB565','max_width':128,'max_height':128,'scope':'desktop session','atomic':True},
        'standalone_hdd':boot_hdd,'hdd_boot_supported':True,
        'application_distribution':distribution, 'workspace_hdd':hdd,'writable_workspace':'auto: verified HDD / WORK',
        'workspace_fd_fallback':'A:\\WORK','workspace_max_bytes':65536,'workspace_extension':'TXT','workspace_extensions':['TXT','BMP'],'graphical_client_abi':1,'graphical_clients':['KGCALC.EXE','KGCLOCK.EXE','KGCAL.EXE','KGSET.EXE','KGFILES.EXE','KGEDIT.EXE','KGIMAGE.EXE','KGWORDS.EXE'],'widget_sdk':4,'window_menu':{'version':1,'activation':'titlebar-left-tap','right_click_required':False,'placement':['maximize','restore','left','right'],'shell_touch_commands':['enter','escape','cancel','eof'],'keyboard':['F1','Up','Down','Enter','Esc'],'max_items':24,'item_height':36,'paged':True,'modal_commands_disabled':True,'apps':['KGCALC.EXE','KGCLOCK.EXE','KGCAL.EXE','KGFILES.EXE','KGEDIT.EXE','KGIMAGE.EXE','KGWORDS.EXE']},'utility_apps':{'calendar':{'executable':'KGCAL.EXE','date_source':'DOS','years':[1980,2099]},'calculator_memory':['add','subtract','recall','clear'],'clock_stopwatch':{'resolution_seconds':1,'max_seconds':359999,'source':'DOS wall clock'}},'directory_api':1,'root_browser_read_only':True,'compatibility':'independent PM32 desktop with two mixed clients or four at 32 MiB; verified HDD workspace with explicit FD fallback, bounded Shift-JIS editor saves and read-only DOS drive roots',
    },indent=2)+'\n')
    (destination/'LICENSE.txt').write_bytes(files['LICENSE.TXT']+b'\r\nKGUI32 original extension\r\n'+files['KGLIC.TXT'])
    print(f'Generated independent KGUI32 disk: {name} ({sha})')

if __name__ == '__main__':
    main()
