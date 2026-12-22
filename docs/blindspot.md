# Blind spot camera: native service (experimental, iDrive 8)

The video program behind [Blind Spot](https://github.com/SzymonStach19/szs-blindspot) by SzymonStach19,
`szs-sidecam`, ported into `native/szs-sidecam` for an experimental build on this car (2023 G80, iDrive 8). It takes
the camera unit's video off the head unit's media bus, decodes the asked side on the Intel decoder and draws it over
the cluster's map through `cluster-render`. The app side (turn signal, gear, asking the camera unit) is integrated
separately; this page covers the service, its packaging and how to check it.

**Status: not built, not installed, not tested in a car.** Upstream ran it in one G05 on **iDrive 7**. Nothing here
shows that it works on iDrive 8. This repository does not ship a binary, and the Store does not offer the tool until
you build and check one yourself (below). Bishal's M3 installs and runs as before whether or not you do.

## What was ported, and what was not

| | |
|---|---|
| taken | all of upstream's `native/szs-sidecam` at commit `fd35123b` (0.4.1): sources, vendored parts, tests, container build, ABI check, systemd units. Every file was checked against its git blob id |
| not taken | upstream's prebuilt `package/szs-sidecam`. It is linked and checked against an **iDrive 7** unit's libraries. Changing its manifest to `"mguHmi": ["ID8"]` would not change what it links against, so it is never deployed here |
| changed for iDrive 8 | `--map WxH`: the map area the app's boxes are checked against (iDrive 7: 1088x480, fixed). The renderer's backend and targets are logged when it connects. `make package-id8` replaces `make package`. Every changed file has a notice (see `native/szs-sidecam/NOTICE`) |
| added | `package-id8/`: tool `szs-sidecam-id8`, `mguHmi ["ID8"]` only, optional and uninstallable. `id8/abi_from_libs.py` lists the car's library names. `id8/check_package.js` gates the package |

## Licences

- `native/szs-sidecam`: **GPL-3.0-or-later** (`COPYING`). It contains Robert Nisipeanu's Waze on Cluster parts (GPL-3.0),
  the cluster-render C++ client (MPL-2.0, `vendor/cluster-render/LICENSE`) and Intel Media SDK headers (MIT,
  `vendor/waze-on-cluster/mfx/LICENSE`). Sources and authors: `native/szs-sidecam/NOTICE`.
- The service is its own program. The app talks to it over a unix socket, and the app and kit stay MIT.
- A built package carries `COPYING`, `NOTICE`, both third-party licences and `BUILD_INFO` (the source id that
  `--version` prints). Its corresponding source is this repository at the commit that adds the binary. Keep it that way
  if you publish a build.

## Platform and ABI: what is known

The program has to load on the head unit and find the same libraries, symbols, users and services it found on iDrive 7.

| Requirement | iDrive 7 (upstream) | This car (iDrive 8) |
|---|---|---|
| CPU, loader, C library | x86-64, `/lib/ld-linux-x86-64.so.2`, glibc 2.27 | likely the same: this repo's `idrive7-renderd` is built for the same target and is in use on this car. `abi_from_libs.py` checks it |
| C++ runtime | GLIBCXX 3.4.24, CXXABI 1.3.11, GCC_7 at most | **unknown**, checked by `abi_from_libs.py` |
| H.264 decoder | `libmfxhw64.so` (Media SDK 2017, API 1.24), `libva.so.1`, `libva-drm.so.1`, `/dev/dri/renderD128` | **unknown**. If the unit has `libva.so.2` or no `libmfxhw64.so`, the script stops: the decoder code would need porting |
| media bus | `libias-media_transport-avb_ufipc_bridge.so.1`, stream `media_transport.avb_streaming.1` | **unknown**. The stream can be changed with `--stream` |
| which camera a frame came from | a tag in the stream, read from a G05's camera unit | **unknown** for the G80's camera unit. Needs the surround-view cameras (Parking Assistant Plus) |
| service user and groups | `hmi_5000`, `mgu_ufipc`, `tm_oap_app` | `tm_oap_app` exists (the renderer's socket uses it). The others are **unverified**: a missing group makes the unit fail with `216/GROUP` |
| cluster renderer | `cluster-render` ≥ 0.9.2, map target 1088x480 | its protocol has an iDrive 8 backend whose map target is **874x749**. A video layer is at most 1920x720 and its width a multiple of 4, so the unit runs `--map 872x720`. On iDrive 8, `yield`, `guide_hold` and `preload` do nothing on the map, so stock pop-ups and the assisted-driving view may cover the picture |

Do not treat the unknown rows as settled until the stationary checks below have answered them.

## Building and staging offline

From the repository root, run `python3 native/szs-sidecam/id8/package.py --dry-run` to check inputs without
writing files or starting a container (`python` on this Windows PC). Missing inputs cause a nonzero exit.
A build needs Python 3, Node (Node 8 works), and a Linux or macOS Docker host with local bind mounts and
linux/amd64 support (native or emulated). No host make, compiler, WSL, or ELF utilities are needed.
The Windows preflight finds `.scratch/tools/node8.exe` if Node is not on PATH; use `--node PATH` to override.

1. **Local build image.** Load a previously prepared `szs-sidecam-build:1` linux/amd64 image into Docker.
   On a connected build host, prepare it with `docker build --platform linux/amd64 -t szs-sidecam-build:1 native/szs-sidecam/docker`,
   then transfer it via `docker save` / `docker load` if needed. Image preparation can need network access;
   the packaging command never pulls or builds an image and runs the container with networking disabled.

2. **The car's libraries.** On the head unit, copy the libraries without changing anything (read-only; `cp -L`
   follows symlinks). Then move the folder to `native/szs-sidecam/id8/libs/`. It is gitignored: never commit BMW's or
   Intel's libraries.
   ```
   mkdir -p /tmp/abi && cp -L /usr/lib/libmfxhw64*.so* /usr/lib/libva.so.1* /usr/lib/libva-drm.so.1* \
     /usr/lib/libias-media_transport-avb_ufipc_bridge.so.1* /lib/libc.so.6 /usr/lib/libstdc++.so.6 /lib/libgcc_s.so.1 /tmp/abi/
   ```
   (Paths are iDrive 7's. If a file is missing, look for it with `ls /usr/lib /lib | grep -E 'mfx|libva|avb|stdc'`.)
3. **One command on that host:**
   ```sh
   python3 native/szs-sidecam/id8/package.py --stage-store
   ```
   Omit `--stage-store` to stage the package without adding a Store entry. `--libs PATH` selects a different
   library-copy directory; `--jobs N` controls parallelism. The command generates the ABI from those copies
   (never ID7's), runs the sanitizer-enabled unit/socket/screen/decoder tests, and builds in Ubuntu 18.04 using
   `docker/car.mk` and `docker/check.sh`. The standard image does not include FFmpeg, so it does not run the optional
   real H.264 stream tests. The packaging container receives a clean source snapshot and the generated ABI,
   not the head unit libraries. The image build uses `docker/` as its context and includes only the Dockerfile.
   Use the Python workflow with OEM copies present; the legacy Makefile Docker targets bind the native tree.
4. **Result:** the command prints a validated staging path under `native/szs-sidecam/build/id8-stage-*`.
   Inside are repo-relative `native/szs-sidecam/id8/abi/` and `native/szs-sidecam/package-id8/` directories,
   plus the candidate `mgu-repo.json`. It runs `check_package.js` against that tree, including snapshots of
   the app manifests for dependency checks. No live files are replaced, no files are staged in Git, and nothing
   is installed. Failed builds leave no candidate staging tree.

This PC has Python and the portable Node, but lacks the ID8 library copies and Docker. The offline build and
Docker tests cannot run here.

`make car-test RENDERER_SRC=<cluster-render>` still runs upstream's whole-program scenes with stand-ins. It uses
iDrive 7's names and a 1088x480 map, so it proves behaviour, not iDrive 8 compatibility.

## Installing (optional)

Only after the staging workflow passes, and on a branch:

1. Copy the staged `package-id8/` and `id8/abi/` to their corresponding paths. Do not copy the app manifest
   snapshots or the input libraries. The Store installs from git, so the validated binary and its ABI tables have
   to be in the repository to publish the package.
2. Review the staged `mgu-repo.json` and apply only the intended entry to the live manifest:
   ```json
   "tools": [
     { "id": "szs-sidecam-id8", "path": "native/szs-sidecam/package-id8", "title": "Side camera video (iDrive 8, experimental)",
       "optional": true, "uninstallable": true, "mguHmi": ["ID8"] }
   ]
   ```
   Do **not** add it to any app's `requires`, or to `apps.requires`. Then `check_package.js` must still print `ok`.
3. MGU Store: install **Side camera video (iDrive 8, experimental)**, then restart the head unit. To remove it, uninstall
   it in the Store.

The tool installs to `/var/opt/szs-sidecam-id8/current/`, `szs-sidecam-id8.socket` listens on
`/dev/shm/szs-sidecam/sidecam.sock` (group `tm_oap_app`, the same path as iDrive 7's), and the first connection starts
`szs-sidecam-id8.service`. With no app connected for a minute, it exits.

## For the app side

The protocol is one JSON object per line (`native/szs-sidecam/src/ask.h`): `hello`, `show` (camera, lease 200-5000 ms,
box, optional lit/zoom/across/down/mirror), `hide`, `sample`. On iDrive 8 a box must lie within **872x720** from the map
target's top-left, or it is refused as `the box is not on the map`. Bishal's M3 asks for exactly that
(`apps/bishal_m3/blindconfig.js` `map`; `kit/tools/test_blindspot.js` holds it against the unit's `--map`). The service replies with a state line about twice
a second while asked. Its `fault` (`renderer`, `refused`, `held`, `stream`, `decoder`) says what is missing.

The Blind Spot page also shows an optional, read-only BMW **Lane Change Warning** status for each side.
It uses OEM `statusLaneChangeWarning` reports from `LateralCollisionAvoidance`, not camera frames, and can
show a report even when the video service is offline. **Warning** and **Acute** are OEM-reported levels;
**Inactive** means a fresh report explicitly says that side is inactive. **Unavailable** means there is no
fresh, recognized status for that side (for example, no report, an unsupported value, or a report that expired).
A report expires two seconds after receipt unless refreshed. Neither Inactive nor Unavailable means the lane
is clear. This app does not support audio alerts for this readout.

## Stationary checks (parked, P, ignition on)

Run these one at a time and stop at the first failure. None of them needs the car to move. Do not rely on the picture
while driving until all of them have passed, and even then it is only an aid: use the mirrors.

1. `systemctl status szs-sidecam-id8.socket` shows it listening.
   `/var/opt/szs-sidecam-id8/current/szs-sidecam --version` shows the version, and its `source` matches `BUILD_INFO`.
   If it does not start at all, the loader or a library is wrong.
2. In one shell, `journalctl -u szs-sidecam-id8 -f`. In another,
   `/var/opt/szs-sidecam-id8/current/szs-sidecam ask '{"op":"hello","v":1,"app":"hand"}' 5`.
   The log should say `map area 872x720` and `cluster: renderer there (id8, map:874x749,...)`, with no `the map target
   is` warning. `216/GROUP` or `216/USER` means a user or group in the unit does not exist on this unit.
3. A `stream:` error (`create_receiver(...) failed`) means the media bus library or stream name differs.
4. With the side camera asked for by the app's test (or the car's own surround view showing a side camera), take a
   sample: `... ask '{"op":"sample","secs":10}' 12`, then copy `/run/szs-sidecam/stream.h264` off the car. The state
   line's `size`, `alone` and camera show whether the tag is read. Upstream's README describes what a sample tells.
5. One picture by hand, for at most 5 s:
   `... ask '{"op":"show","camera":"left","lease":5000,"box":{"x":0,"y":0,"w":872,"h":720}}' 6`. Watch the cluster and
   the state line's `map` (`shown`, `waiting`, `blocked`). Repeat with `right`.
6. Uninstall from the Store and check that `szs-sidecam-id8` units are gone. After a restart,
   `/dev/shm/szs-sidecam` should also be gone.

Record what each step showed (log lines, samples) before you change anything. The unknown rows in the table above get
answered here.

## Limitations

- No compatibility is claimed. The whole iDrive 8 path is unverified: decoder libraries, media bus, camera tag, users,
  and the renderer's behaviour on the iDrive 8 map.
- The picture is at most 872x720 on a 874x749 map. On iDrive 8 stock pop-ups can cover it.
- Bandwidth to the cluster is shared with every other cluster app (upstream measured about 22 fps for a picture where
  everything moves).
- No build has been made from this tree. The C++ changes (`--map`, the hello log, its unit test) have not been
  compiled here.

## Read-only BMW lane warning

When the controller is awake, `model().laneWarning` reports each side as `unknown`, `inactive`, `warning`, or
`acute`. The optional BMW subscription expires after two seconds of silence. Unknown or inactive does not mean
that the lane is clear.

`model().laneAlert` exposes `{ side, reports, matches }` independently of camera enablement and video availability:

- `side` is `left` or `right` only in D when the real directional signal and a fresh warning or acute warning
  agree. Hazards, a manual camera test, and camera hold after cancellation cannot trigger it. Stop all, quiet,
  forced demo, and shutdown suppress it. Demo data never supplies any alert input.
- `reports` counts each valid BMW side field received (including inactive and repeated reports); a payload with
  two valid side fields counts twice. Missing, malformed, or unknown values do not count.
- `matches` counts the start of each continuous same-side overlap. Either input can arrive first. Repeated
  reports and severity changes do not start a new match; loss of eligibility or expiry ends the overlap.

Both counts are in-memory for the controller session. The alert does not play audio or send car commands.
The offline tests use simulated report delivery, not the car's SOME/IP service.
