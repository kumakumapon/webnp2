# CI, source pins and distribution maintenance

Status: maintained. Node 24 LTS is recorded in `.nvmrc` and package engines.
Root and MCP installs use committed lockfiles and `npm ci`. Vite/Vitest and the
MCP runtime are audited in CI. Playwright serves the DOS and protected-mode browser suites. Shared DOS
verifiers use a small adapter that preserves their wait, input, viewport and
assertion contracts.

## Fast feedback and the full browser suite

The independent **Host checks** job runs lint, TypeScript, unit and packaging tests,
both npm audits, and the MCP bundle/stdio smoke. The build job creates production
assets and checks their distribution links. Both jobs start immediately.

[The suite catalog](../scripts/ci/suites.json) defines 137 cases. DOS 2, the DOS 4
desktop and DOS 4 applications have separate cases. Each writer checks its own
files after a real reload. The planner distributes cases over 36 runner groups
by descending verifier time. The weights take the median of three full runs with
the current case boundaries and the previous #91–#93 weight where available. Each case
starts a fresh verifier and server, enforces its own timeout and keeps its logs
and screenshots under its case ID. A group continues after a failed case.
Retry an individual case with `gh workflow run ci.yml -f case=browser-dos4-desktop`.
An empty manual dispatch runs the full matrix.

**CI acceptance** requires both host and distribution results and exactly one
successful receipt per scheduled case. A matrix cancellation, missing group or
duplicate receipt fails it. The job summary and the `ci-plan` / `ci-observation`
artifacts show the selected, executed, omitted and missed cases.

To enforce this result on merges, a repository administrator can open
**Settings → Rules → Rulesets**, target the default branch and require the
`CI acceptance` status check from the **GitHub Actions** app. This single
check covers both a full matrix and a PR with zero scheduled browser cases.
The GitHub API requires the repository **Administration (write)** permission to
activate the ruleset.

### Selective PR validation

Passive help text and isolated MCP code/docs qualify for selective PR validation.
The help comparison includes tags, attributes, scripts and styles. Dependencies,
native pins, media, shared code, validators, uncertain diffs and renames select
all cases. README/docs-only Markdown changes use the existing distribution/link
checks. Non-documentation master pushes always run the full matrix.

The [reviewed comparisons](../scripts/ci/scope-evidence.json) include 22 complete
historical PR runs. They cover the mobile boot and Cirrus I/O failures in the
[original run](https://github.com/kumakumapon/webnp2/actions/runs/46670028887).
Two additional full runs compared changes confined to
[MCP](https://github.com/kumakumapon/webnp2/actions/runs/46902501727) and
[help text](https://github.com/kumakumapon/webnp2/actions/runs/46902480781).
Runs without complete browser results are excluded.

The planner compares a candidate against the complete suite first. Re-evaluate
completed run IDs from a full Git checkout with:
```sh
node scripts/ci/evaluate.mjs --out /tmp/scope-evidence.json RUN_ID ...
```
The report records the first host result, wall p50/p95, cumulative runner minutes,
retry rate and failed cases outside the candidate. Historical comparisons use the
first attempt, including failures fixed on retry. Review the output before
updating `scripts/ci/scope-evidence.json`. Promotion needs 20 distinct complete
comparisons with the matching policy, zero missed failures and a comparison for
that particular class. Set the repository variable `WEBNP2_FORCE_FULL=true` to
restore full validation immediately. The same report accepts `--metrics-only
--repo kumakumapon/MS-DOS` for native runs.

### Native media and release provenance

The build can restore media from an immutable artifact of a successful
`ci.yml` push on this repository's master. Its key includes the clean source,
HDD-proof and legacy SDK pins, generator inputs, compiler/binutils, DOSBox
package version and runner image. A staged restore checks the archive digest,
file inventory, all nine disk digests, base-image relationships and SDK symbols.
A miss, expiry, altered file or inaccessible artifact falls back to a clean build.
The current checkout builds its own help links and web assets and records both
commits and the current run ID in `dist/ci-build.json`.

## Native pairing

[MS-DOS pairing procedure](https://github.com/kumakumapon/MS-DOS/blob/main/docs/ci-pairing.md)
defines staged updates using immutable commits reachable from the default branch.
The `source_commit` in `scripts/prepare-msdos4-cpanel-ci.sh` identifies the normal,
KDESK/386 and KGUI32 media source. The HDD proof has its separate explicit pin.
Generated manifests preserve exact component commits, clean-source state and
hashes; `dist/ci-build.json` records the web commit, native commit and Actions run.

After native main CI passes, update the web pin, run the full E2E matrix and merge.
Then advance the native emulator pin to the new web master commit and verify
native DOS 2/4 boot again. Do not use a development-only SHA as a release pin.

## Links and managed images

`python3 scripts/msdos4_distribution.py` derives both READMEs and help boot links
from the DOS4 manifest and verifies the image checksum. Both import/update tools
call it with pruning after writing the new manifest. Pruning only removes
unreferenced `public/msdos4/msdos4-retrobasic-<12 hex>.xdf` files; referenced
archives, other filenames, user files and symlinks are retained. Old managed
snapshots remain in Git history. Current shared links should use the boot button.

## Pages and MCP release

A successful master **push** CI run triggers Pages using that exact run's
production artifact. Fork/PR/manual CI artifacts cannot enter that automatic
publish path. Obsolete commits are skipped after comparing against current
master. Manual Pages dispatch on master also requires the successful push artifact for the current SHA.
Both paths verify the committed source pins, build run and digests of all nine disk images before deployment.
See [Pages retry procedure](pages-deployment.md).

MCP releases use the independent locked `mcp/` dependency tree, connection tests,
audit, single-file bundle and stdio smoke test before publishing `mcp-*` tags.
Protocol v0.2 requires the private startup pairing URL; see [MCP setup](../mcp/README.md).


## Guest CPU clock

The browser matrix uses the shared `clk=32` from
[e2e-clock.mjs](../scripts/e2e-clock.mjs). Its regression suites cover the
large-text DOS terminal repaint, Files → Editor window registration and the
Images bitmap picker. These races were reported in [MS-DOS #87](https://github.com/kumakumapon/MS-DOS/issues/87).
Set `WEBNP2_E2E_CLK` to a multiplier from 1 to 32 when reproducing a case locally.

## One verifier per long case

`kgui32`, `hdd-applications` and `hdd-workspace` previously ran four, six and
three verifiers one after another in a single job, which made them the critical
path (up to 47 minutes). Each verifier is now its own case with a 30-minute
timeout, so they run in parallel. The original case names identify the first
verifier of each former group.

Practical32 input and I/O waits sample compact runtime records. The maximum
image replacement test arms a single-owner in-page observation before sending
input and checks the old front bytes using current guest-owned PTEs. The full
image, Canvas, peer progress and resource recovery assertions remain in place.


## Optional PC-98 engine comparison

From a DOS 4 native build and a production webnp2 distribution, run:
```sh
CHROMIUM=/usr/bin/chromium python3 scripts/ci/compare-pc98.py msdos4-pc98.xdf \
  --dist dist --dosbox-x /path/to/dosbox-x
```
Both engines receive the same disposable image. Its AUTOEXEC records VER,
the output and return status of P98TEST.COM. The driver compares all three
files, times the runs, checks the source image and shuts down its loopback server
and emulators. A mismatch exits with failure. On Debian DOSBox-X 2025.02.01
(SDL2, machine=pc98, normal core, 24,000 cycles), the guest hit repeated
invalid-opcode/STOP interrupts before writing the files. webnp2 at clk=8
returned DOS 4.00, the COM output and PASS. Distribution acceptance uses webnp2;
the native CI also exercises common IBM DOS file I/O under QEMU.
