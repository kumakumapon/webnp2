#!/usr/bin/env bash
set -euo pipefail

source_commit=0cb26c21de8bb518345cb62ed84fed1199660bf1
source_dir="$(mktemp -d)"
legacy_sdk_dir="$(mktemp -d)"
trap 'rm -rf "$source_dir" "$legacy_sdk_dir"' EXIT

git -C "$source_dir" init --quiet
git -C "$source_dir" remote add origin https://github.com/kumakumapon/MS-DOS.git
git -C "$source_dir" fetch --quiet --depth=1 origin "$source_commit"
git -C "$source_dir" checkout --quiet --detach FETCH_HEAD

# Build the separate HDD OEM profile from source. It needs only SYSINIT's
# message generation/assembly, not a rebuild of the original DOS utilities.
hdd_dosbox="${DOSBOX:-$(command -v dosbox || true)}"
if [[ -z "$hdd_dosbox" ]]; then
  if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
    echo 'Set DOSBOX to an installed DOSBox executable to build the HDD OEM profile.' >&2
    exit 1
  fi
  # Keep downloads on the same reachable archive as the signed indexes.
  # Runner mirror lists can otherwise redirect universe packages to a stalled
  # regional endpoint after a successful index update.
  apt_sources="$legacy_sdk_dir/ubuntu.list"
  timeout 60 python3 - "$source_dir/.github/scripts/apt-https.py" "$apt_sources" <<'PYTHON'
from pathlib import Path
from platform import freedesktop_os_release
from runpy import run_path
import sys

suite = freedesktop_os_release()["VERSION_CODENAME"]
mirror = run_path(sys.argv[1])["available_mirror"](suite)
key = "/usr/share/keyrings/ubuntu-archive-keyring.gpg"
pockets = (suite, suite + "-updates", suite + "-security")
Path(sys.argv[2]).write_text("".join(
    f"deb [signed-by={key}] {mirror} {pocket} main universe\n" for pocket in pockets
))
print(f"Using {mirror} for DOSBox on {suite}")
PYTHON
  apt_download=(-o "Dir::Etc::sourcelist=$apt_sources" -o Dir::Etc::sourceparts=-
                -o Acquire::Languages=none -o Acquire::https::Timeout=15 -o Acquire::Retries=2)
  timeout 240 sudo -n apt-get "${apt_download[@]}" -o APT::Update::Error-Mode=any update
  timeout 300 sudo -n apt-get "${apt_download[@]}" install -y --no-install-recommends dosbox
  hdd_dosbox="$(command -v dosbox)"
fi
hdd_jwasm="${JWASM:-$source_dir/.work/pc98-tools/JWasm/GccUnixR/jwasm}"
if [[ ! -x "$hdd_jwasm" ]]; then
  python3 "$source_dir/ports/pc98/toolchain.py" --output "$source_dir/.work/pc98-tools"
fi
hdd_sysinit_base="$(python3 -c 'import runpy,sys; print(runpy.run_path(sys.argv[1])["BASE"])' "$source_dir/tools/dos4/build.py")"
if ! git -C "$source_dir" cat-file -e "$hdd_sysinit_base^{commit}" 2>/dev/null; then
  git -C "$source_dir" fetch --quiet --depth=1 origin "$hdd_sysinit_base"
fi
SDL_VIDEODRIVER=dummy SDL_AUDIODRIVER=dummy python3 "$source_dir/ports/pc98/hdd/oem.py" \
  --dosbox "$hdd_dosbox" --jwasm "$hdd_jwasm"

python3 scripts/update-msdos4-cpanel.py "$source_dir" --with-window

python3 scripts/update-k386.py "$source_dir"
python3 scripts/update-kgui32.py "$source_dir"

# Preserve exact symbol-matched SDK diagnostics before removing the source tree.
mkdir -p test-results/practical32-sdk
cp "$source_dir/tools/k38632/build/PRACT32.debug.json" "$source_dir/tools/k38632/build/practical.ext.elf" "$source_dir/tools/k38632/build/PRACT32.EXE" test-results/practical32-sdk/

# Exact GUI code/symbols for CPU-frame diagnosis in Actions artifacts.
cp "$source_dir/tools/kgui32/build/desktop.elf" "$source_dir/tools/kgui32/build/KGUI32.EXE" test-results/practical32-sdk/

# Keep a genuinely old SDK executable alongside the new window protocol test
# client. Both are injected into a disposable HDD by the browser verifier.
legacy_sdk_commit=a0df4c59a701b3cc0a71effce43ec32516b442a9
git -C "$source_dir" fetch --quiet --depth=1 origin "$legacy_sdk_commit"
git -C "$source_dir" archive "$legacy_sdk_commit" tools | tar -x -C "$legacy_sdk_dir"
make -C "$legacy_sdk_dir/tools/kgui32" build/KGCALC.EXE
cp "$legacy_sdk_dir/tools/kgui32/build/KGCALC.EXE" test-results/practical32-sdk/LEGACYC.EXE
cp "$source_dir/tools/kgui32/build/KGWTEST.EXE" test-results/practical32-sdk/KGWTEST.EXE
printf '%s\n' "$legacy_sdk_commit" > test-results/practical32-sdk/legacy-sdk-source.txt
