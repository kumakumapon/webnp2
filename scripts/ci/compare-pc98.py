"""Compare VER, COM return and FAT writeback from one PC-98 DOS 4 FD on two engines."""
import argparse
from functools import partial
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import signal
from pathlib import Path
import struct
import subprocess
import tempfile
from threading import Event, Thread
import time

BATCH = b'@ECHO OFF\r\nVER >VERS.TXT\r\nP98TEST >EXEC.TXT\r\nIF ERRORLEVEL 1 GOTO FAIL\r\nECHO PASS>FINISH.TXT\r\nGOTO END\r\n:FAIL\r\nECHO FAIL>FINISH.TXT\r\n:END\r\nECHO PC98-PROBE-DONE\r\n'
PROOFS = (b'VERS    TXT', b'EXEC    TXT', b'FINISH  TXT')


def entry(disk, name):
    for offset in range(5120, 11264, 32):
        if disk[offset:offset+11] == name:
            size = struct.unpack_from('<I', disk, offset+28)[0]
            cluster = struct.unpack_from('<H', disk, offset+26)[0]
            if not 2 <= cluster < 1223 or size > 1024:
                raise ValueError('Expected a one-cluster diagnostic file')
            return offset, (11+cluster-2)*1024, size
    return None


def prepare(source):
    disk = bytearray(source)
    if len(disk) != 1261568 or disk[1024:3072] != disk[3072:5120] or any(entry(disk,n) for n in PROOFS):
        raise ValueError('Expected an unused native PC-98 1.23 MB FAT12 image')
    offset, start, _ = entry(disk, b'AUTOEXECBAT')
    disk[start:start+len(BATCH)] = BATCH
    struct.pack_into('<I', disk, offset+28, len(BATCH))
    return bytes(disk)


def result(disk):
    files = {}
    for name in PROOFS:
        found = entry(disk,name)
        if found:
            _, start, size = found
            files[name.decode().strip()] = disk[start:start+size].decode('ascii')
    return files


def webnp2(dist, disk, work, timeout):
    class Handler(SimpleHTTPRequestHandler):
        def do_GET(self):
            if self.path.split('?')[0] != '/ci-probe.xdf':
                return super().do_GET()
            self.send_response(200)
            self.send_header('Content-Length', str(len(disk)))
            self.end_headers()
            self.wfile.write(disk)

        def log_message(self, *args):
            pass
    with ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(dist))) as server:
        thread = Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            url = f'http://127.0.0.1:{server.server_port}/?run=1&fd1=./ci-probe.xdf&clk=8&worklet=0'
            out = work/'browser.xdf'
            with subprocess.Popen(['node', Path(__file__).with_name('pc98-probe.mjs'), url, out, str(timeout)],
                                  start_new_session=True) as driver:
                try:
                    status = driver.wait(timeout+12)
                finally:
                    if driver.poll() is None:
                        os.killpg(driver.pid, signal.SIGKILL)
                        driver.wait()
                if status:
                    raise subprocess.CalledProcessError(status, driver.args)
            return result(out.read_bytes())
        finally:
            server.shutdown()
            thread.join()


def dosbox(binary, disk, work, timeout):
    image = work/'guest.xdf'
    image.write_bytes(disk)
    conf = work/'probe.conf'
    conf.write_text('[sdl]\noutput=surface\n[dosbox]\nmachine=pc98\n[mixer]\nnosound=true\n'
                    '[cpu]\ncore=normal\ncycles=fixed 24000\n[autoexec]\nboot "'+str(image)+'"\n')
    env = dict(os.environ,SDL_VIDEODRIVER='dummy',SDL_AUDIODRIVER='dummy')
    proc = subprocess.Popen([binary,'-conf',conf,'-fastlaunch','-nogui','-nomenu'],env=env,cwd=work,
                            stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    faults = Event()
    def read_log():
        count = 0
        for line in proc.stdout:
            if b'Invalid opcode or unhandled PC-98 STOP key interrupt' in line:
                count += 1
                if count >= 5: faults.set()
    reader = Thread(target=read_log,daemon=True)
    reader.start()
    reason = 'timeout'
    try:
        end = time.monotonic()+timeout
        while time.monotonic()<end and proc.poll() is None:
            if faults.wait(0.1):
                reason = 'repeated PC-98 invalid opcode/STOP interrupt'
                break
            if result(image.read_bytes()).get('FINISH  TXT'):
                reason = 'completed'
                break
    finally:
        if proc.poll() is None:
            proc.terminate()
            try: proc.wait(2)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        reader.join()
        proc.stdout.close()
    return result(image.read_bytes()), reason


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image',type=Path)
    parser.add_argument('--dist',type=Path,required=True)
    parser.add_argument('--dosbox-x',required=True)
    parser.add_argument('--timeout',type=int,default=60)
    args = parser.parse_args()
    source = args.image.read_bytes()
    disk = prepare(source)
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        start = time.monotonic()
        browser = webnp2(args.dist.resolve(),disk,work,args.timeout)
        web_seconds = round(time.monotonic()-start,2)
        start = time.monotonic()
        other, reason = dosbox(args.dosbox_x,disk,work,args.timeout)
        expected = ('4.00' in browser.get('VERS    TXT','') and browser.get('EXEC    TXT')=='DOS4 EXEC OK\r\n'
                    and browser.get('FINISH  TXT')=='PASS\r\n')
        print(json.dumps({'source_sha256':hashlib.sha256(source).hexdigest(), 'probe_sha256':hashlib.sha256(disk).hexdigest(),
                          'webnp2':browser,'web_seconds':web_seconds,'dosbox_x':other,'dosbox_seconds':round(time.monotonic()-start,2),
                          'dosbox_outcome':reason,'match':expected and browser==other},indent=2))
        if args.image.read_bytes()!=source or not expected or browser!=other: raise SystemExit(1)
