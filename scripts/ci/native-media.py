"""Reuse only checked media from a successful default-branch distribution run."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

MEDIA = ('public/msdos4', 'public/k386', 'public/kgui32', 'public/hdd-proof')
SDK = 'test-results/practical32-sdk'
DIRS = (*MEDIA, SDK)
INPUTS = (*MEDIA, 'scripts/prepare-msdos4-cpanel-ci.sh', 'scripts/prepare-pc98-hdd-ci.sh',
          'scripts/update-msdos4-cpanel.py', 'scripts/update-k386.py', 'scripts/update-kgui32.py',
          'scripts/update-pc98-hdd-proof.py', 'scripts/verify-window.mjs', 'scripts/msdos4_distribution.py',
          'scripts/ci/native-media.py', '.github/actions/build/action.yml')
SDK_FILES = {'PRACT32.debug.json', 'practical.ext.elf', 'PRACT32.EXE', 'desktop.elf',
             'KGUI32.EXE', 'LEGACYC.EXE', 'KGWTEST.EXE', 'legacy-sdk-source.txt'}


def output(*argv):
    return subprocess.check_output(argv, text=True, timeout=120).strip()


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def pins():
    def pin(script, name):
        return re.search(r'^'+name+r'=([a-f0-9]{40})$', Path(script).read_text(), re.M)[1]
    script = 'scripts/prepare-msdos4-cpanel-ci.sh'
    proof = 'scripts/prepare-pc98-hdd-ci.sh'
    return pin(script, 'source_commit'), pin(proof, 'source_commit'), pin(script, 'legacy_sdk_commit')


def key():
    versions = [os.environ.get('ImageOS'), os.environ.get('ImageVersion'),
                os.environ.get('DOSBOX_MEDIA_VERSION'), output('gcc', '-dumpmachine')]
    versions.extend(output(tool, '--version').splitlines()[0] for tool in ('gcc', 'as', 'ld', 'make', 'python3'))
    if not all(versions):
        return ''
    tree = output('git', 'ls-tree', '-r', 'HEAD', '--', *INPUTS)
    return hashlib.sha256(json.dumps([tree, versions, pins()]).encode()).hexdigest()


def inventory(root):
    files = {}
    for directory in DIRS:
        base = root/directory
        if base.is_symlink() or not base.is_dir():
            raise ValueError(f'Missing directory {directory}')
        for file in sorted(base.iterdir()):
            if file.is_symlink() or not file.is_file():
                raise ValueError(f'Invalid file {file}')
            files[file.relative_to(root).as_posix()] = digest(file)
    return files


def verify_images(public, checksum):
    native, proof, _ = pins()
    directories = [public/Path(path).name for path in MEDIA]
    dos, k386, gui, hdd = [json.loads((directory/'manifest.json').read_text()) for directory in directories]
    if any(doc.get('source_dirty') is not False or doc.get('source_commit') != pin
           for doc, pin in [(k386, native), (gui, native), (hdd, proof)]):
        raise ValueError('Wrong native source or dirty media')
    if (k386['base_image_sha256'] != dos['sha256'] or gui['base_image_sha256'] != k386['sha256']
            or hdd['base_fd_sha256'] != dos['sha256']
            or any(dos['sources'][component]['commit'] != native for component in ('filer','editor','control','window'))):
        raise ValueError('Base media do not match the component pins')
    apps = gui['application_distribution']
    images = [[dos], [k386], [gui, gui['standalone_hdd'], apps, apps['hdd'], gui['workspace_hdd']], [hdd['fd'], hdd['hdd']]]
    for directory, group in zip(directories, images):
        for image in group:
            name, expected = image['image'], image['sha256']
            if Path(name).name != name or not re.fullmatch(r'[a-f0-9]{64}', expected) or checksum(directory/name) != expected:
                raise ValueError(f'Image digest mismatch in {directory}: {name}')


def verify_release(root, sha, run_id):
    dist = root/'dist'
    metadata = json.loads((dist/'ci-build.json').read_text())
    native, _, _ = pins()
    if (metadata.get('webnp2'), metadata.get('run'), metadata.get('native')) != (sha, run_id, native):
        raise ValueError('Published distribution has different web, CI run or native provenance')
    verify_images(dist, digest)


def verify(root, fingerprint):
    record = json.loads((root/'ci-media.json').read_text())
    if not fingerprint or record['key'] != fingerprint or record['files'] != inventory(root):
        raise ValueError('Media key or file checksums differ')
    verify_images(root/'public', lambda file: record['files'].get(file.relative_to(root).as_posix()))
    _, _, legacy = pins()
    if {file.name for file in (root/SDK).iterdir()} != SDK_FILES or (root/SDK/'legacy-sdk-source.txt').read_text().strip() != legacy:
        raise ValueError('SDK diagnostics do not match their pin')


def install(stage, dest):
    # Replace whole directories only after preparation; a failed install can rebuild
    # from the untouched input checkout, including the seed DOS 4 image.
    with tempfile.TemporaryDirectory(dir=dest) as temporary:
        work = Path(temporary)
        moved = []
        try:
            for index, directory in enumerate(DIRS):
                target = dest/directory
                new = work/f'new-{index}'
                old = work/f'old-{index}'
                if target.exists():
                    shutil.copytree(target, new)
                shutil.copytree(stage/directory, new, dirs_exist_ok=True)
                target.parent.mkdir(parents=True, exist_ok=True)
                if target.exists():
                    target.rename(old)
                moved.append((target, old))
                new.rename(target)
        except OSError:
            for target, old in reversed(moved):
                if target.exists():
                    shutil.rmtree(target)
                if old.exists():
                    old.rename(target)
            raise


def trusted_run(run, repo, workflow):
    return (run.get('workflow_id') == workflow and run.get('event') == 'push' and run.get('head_branch') == 'master'
            and (run.get('head_repository') or {}).get('full_name', '').lower() == repo.lower()
            and run.get('status') == 'completed' and run.get('conclusion') == 'success')


def restore(fingerprint, dest):
    repo = os.environ['GITHUB_REPOSITORY']
    name = 'native-media-'+fingerprint
    def api(path):
        return json.loads(output('gh', 'api', f'repos/{repo}/actions/{path}'))
    workflow = api('workflows/ci.yml')['id']
    for artifact in api(f'artifacts?name={name}&per_page=30')['artifacts']:
        if artifact['expired'] or artifact['name'] != name:
            continue
        run_id = artifact['workflow_run']['id']
        run = api(f'runs/{run_id}')
        if not trusted_run(run, repo, workflow):
            continue
        with tempfile.TemporaryDirectory() as temp:
            stage = Path(temp)
            archive = stage/'media.zip'
            with archive.open('wb') as stream:
                subprocess.run(['gh','api',f"repos/{repo}/actions/artifacts/{artifact['id']}/zip"],
                               stdout=stream, check=True, timeout=120)
            if artifact.get('digest') != 'sha256:'+digest(archive):
                raise ValueError('Artifact archive checksum mismatch')
            with zipfile.ZipFile(archive) as bundle:
                for member in bundle.infolist():
                    if member.is_dir():
                        continue
                    path = Path(member.filename)
                    if path.as_posix() != 'ci-media.json' and path.parent.as_posix() not in DIRS:
                        raise ValueError('Unexpected media archive path')
                    if path.is_absolute() or '..' in path.parts:
                        raise ValueError('Invalid media archive path')
                    bundle.extract(member, stage)
            verify(stage, fingerprint)
            install(stage, dest)
        print(f'Reused checked native media from master run {run_id}', flush=True)
        return True
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['restore', 'record', 'release'])
    args = parser.parse_args()
    root = Path.cwd()
    if args.action == 'release':
        verify_release(root, os.environ['SHA'], os.environ['RUN_ID'])
        print('Verified the web and native commits, CI run and all nine distribution images')
        return
    try:
        fingerprint = key()
    except (OSError, ValueError, TypeError, subprocess.SubprocessError):
        fingerprint = ''
        print('Unidentified media inputs or toolchain; using a clean build')
    if args.action == 'restore':
        hit = False
        if fingerprint:
            try:
                hit = restore(fingerprint, root)
            except (OSError, ValueError, KeyError, TypeError, AttributeError, zipfile.BadZipFile, RuntimeError, subprocess.SubprocessError) as error:
                print(f'Using a clean media build ({type(error).__name__})')
        with open(os.environ['GITHUB_OUTPUT'], 'a') as f:
            print(f'hit={str(hit).lower()}\nkey={fingerprint}', file=f)
    elif fingerprint:
        # A changed Ubuntu package can still build the release, but cannot seed this key.
        if output('dpkg-query', '-W', '-f=${Version}', 'dosbox') != os.environ['DOSBOX_MEDIA_VERSION']:
            print('DOSBox package differs from the reusable media toolchain')
            return
        (root/'ci-media.json').write_text(json.dumps({'key':fingerprint,'files':inventory(root)}, indent=2)+'\n')
        verify(root, fingerprint)
        with open(os.environ['GITHUB_OUTPUT'], 'a') as f:
            print('publish=true', file=f)


if __name__ == '__main__':
    main()
