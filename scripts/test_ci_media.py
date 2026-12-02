"""The cross-run artifact must prove its origin, inputs, nine images and symbol files."""
import hashlib
import json
from pathlib import Path
import runpy
import shutil
from tempfile import TemporaryDirectory
import unittest

MEDIA = runpy.run_path(str(Path(__file__).parent/'ci/native-media.py'))


class MediaTest(unittest.TestCase):
    def test_only_successful_master_pushes_from_the_workflow_qualify(self):
        run = dict(workflow_id=4, event='push', head_branch='master', head_repository={'full_name':'owner/web'},
                   status='completed', conclusion='success')
        trusted = MEDIA['trusted_run']
        self.assertTrue(trusted(run, 'Owner/web', 4))
        for key, value in dict(workflow_id=9, event='pull_request', head_branch='feature',
                               head_repository=None, status='in_progress', conclusion='failure').items():
            self.assertFalse(trusted({**run, key:value}, 'owner/web', 4))

    def test_mutated_image_manifest_symbol_and_key_require_a_clean_build(self):
        native, proof, legacy = MEDIA['pins']()
        with TemporaryDirectory() as temp:
            root = Path(temp)
            for path in MEDIA['DIRS']:
                (root/path).mkdir(parents=True)
            def image(directory, name):
                data = name.encode()
                (root/'public'/directory/name).write_bytes(data)
                return {'image':name, 'sha256':hashlib.sha256(data).hexdigest()}
            dos = image('msdos4','dos.xdf')
            dos['sources'] = {key:{'commit':native} for key in ('filer','editor','control','window')}
            k386 = dict(image('k386','k.xdf'),source_dirty=False,source_commit=native,base_image_sha256=dos['sha256'])
            gui = dict(image('kgui32','desktop.xdf'),source_dirty=False,source_commit=native,base_image_sha256=k386['sha256'])
            gui.update(standalone_hdd=image('kgui32','stand.thd'),workspace_hdd=image('kgui32','work.thd'),
                       application_distribution=dict(image('kgui32','app.xdf'),hdd=image('kgui32','app.thd')))
            hdd = dict(source_dirty=False,source_commit=proof,base_fd_sha256=dos['sha256'],fd=image('hdd-proof','boot.xdf'),hdd=image('hdd-proof','data.thd'))
            for path, obj in zip(MEDIA['MEDIA'], (dos,k386,gui,hdd)):
                (root/path/'manifest.json').write_text(json.dumps(obj))
            for name in MEDIA['SDK_FILES']:
                (root/MEDIA['SDK']/name).write_text(legacy if name.endswith('.txt') else name)
            def index():
                (root/'ci-media.json').write_text(json.dumps({'key':'k','files':MEDIA['inventory'](root)}))
            index()
            MEDIA['verify'](root,'k')
            dist = root/'dist'
            shutil.copytree(root/'public', dist)
            metadata = {'webnp2':'a'*40, 'native':native, 'run':'123'}
            (dist/'ci-build.json').write_text(json.dumps(metadata))
            verify_release = MEDIA['verify_release']
            verify_release(root, 'a'*40, '123')
            for sha, run in [('b'*40, '123'), ('a'*40, '999')]:
                with self.assertRaises(ValueError): verify_release(root, sha, run)
            (dist/'ci-build.json').write_text(json.dumps({**metadata, 'native':'c'*40}))
            with self.assertRaises(ValueError): verify_release(root, 'a'*40, '123')
            (dist/'ci-build.json').write_text(json.dumps(metadata))
            (dist/'kgui32/work.thd').write_bytes(b'corrupt')
            with self.assertRaises(ValueError): verify_release(root, 'a'*40, '123')
            with self.assertRaises(ValueError): MEDIA['verify'](root,'different')
            file = root/'public/kgui32/work.thd'
            file.write_bytes(b'new')
            with self.assertRaises(ValueError): MEDIA['verify'](root,'k')
            index()
            with self.assertRaises(ValueError): MEDIA['verify'](root,'k')
            file.write_bytes(b'work.thd')
            (root/MEDIA['SDK']/'KGWTEST.EXE').unlink()
            index()
            with self.assertRaises(ValueError): MEDIA['verify'](root,'k')
