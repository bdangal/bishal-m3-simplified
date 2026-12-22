#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Build and stage the optional ID8 camera package without network access."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ID8 = Path(__file__).resolve().parent
NATIVE = ID8.parent
ROOT = NATIVE.parents[1]
REL = NATIVE.relative_to(ROOT)
IMAGE = 'szs-sidecam-build:1'
TOOL = 'szs-sidecam-id8'

# The image is the same one used by make package-id8; neither tests nor the car
# build need the host's compiler, make, or copies of the actual libraries.
BUILD = '''
mkdir -p /tmp/src/id8
cp -R /src/Makefile /src/COPYING /src/NOTICE /src/src /src/car /src/vendor /src/test /src/docker /tmp/src/
mkdir /tmp/src/package-id8
cp /src/package-id8/component.json /tmp/src/package-id8/
ln -s /abi /tmp/src/id8/abi
cd /tmp/src
make -j"$1" B=/tmp/sidecam-test test
id=$(sh docker/source-id.sh)
test "${#id}" -eq 12
make -f docker/car.mk -j"$1" ID="$id" OUT=/tmp/sidecam-car SYMS=id8/abi
cp /tmp/sidecam-car/szs-sidecam /tmp/sidecam-car/BUILD_INFO COPYING NOTICE /stage/
cp vendor/cluster-render/LICENSE /stage/LICENSE-MPL-2.0.txt
cp vendor/waze-on-cluster/mfx/LICENSE /stage/LICENSE-MFX-MIT.txt
chmod 755 /stage/szs-sidecam
'''


def run(*args, **kwargs):
    return subprocess.run([str(arg) for arg in args], cwd=ROOT, **kwargs)


def copy_build_sources(dest, libs):
    def ignore(directory, names):
        skipped = []
        for name in names:
            src = Path(directory) / name
            if src.is_symlink() or src.resolve() == libs or (
                    not src.is_dir() and name != 'LICENSE' and src.suffix not in ('.cpp', '.h', '.symbols', '.sh')):
                skipped.append(name)
        return skipped

    dest.mkdir()
    for name in ('Makefile', 'COPYING', 'NOTICE', 'docker/Dockerfile', 'docker/car.mk',
                 'docker/check.sh', 'docker/source-id.sh', 'docker/stub.awk', 'package-id8/component.json'):
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(NATIVE / name, target)
    for name in ('src', 'car', 'vendor', 'test'):
        if (NATIVE / name).is_symlink() or (NATIVE / name).resolve() == libs:
            raise ValueError('not a clean source directory: ' + name)
        shutil.copytree(NATIVE / name, dest / name, ignore=ignore)


def stage_metadata(stage, offer):
    for src in (ROOT / 'apps').glob('*/app.json'):
        dest = stage / src.relative_to(ROOT)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dest)
    manifest = stage / 'mgu-repo.json'
    if not offer:
        shutil.copyfile(ROOT / manifest.name, manifest)
        return
    repo = json.loads((ROOT / manifest.name).read_text(encoding='utf-8'))
    tools = repo.setdefault('tools', [])
    entry = {'id': TOOL, 'path': (REL / 'package-id8').as_posix(),
             'title': 'Side camera video (iDrive 8, experimental)',
             'optional': True, 'uninstallable': True, 'mguHmi': ['ID8']}
    matches = [t for t in tools if t.get('id') == TOOL or t.get('path') == entry['path']]
    if not matches:
        tools.append(entry)
    elif matches != [entry]:
        raise ValueError('conflicting side camera entry in mgu-repo.json')
    manifest.write_text(json.dumps(repo, indent=2) + '\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dry-run', action='store_true', help='check inputs and print the plan without writing files')
    parser.add_argument('--stage-store', action='store_true', help='include an optional ID8 Store entry in the staged manifest only')
    parser.add_argument('--libs', type=Path, default=ID8 / 'libs', help='directory containing the head unit library copies')
    parser.add_argument('--node', help='Node executable (defaults to PATH or .scratch/tools/node8.exe)')
    parser.add_argument('--jobs', type=int, default=4, help='parallel make jobs in Docker (default: 4)')
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error('--jobs must be positive')
    libs = args.libs.resolve()
    node = shutil.which(args.node or 'node')
    portable = ROOT / '.scratch' / 'tools' / 'node8.exe'
    if node:
        node = str(Path(node).resolve())
    if not args.node and not node and sys.platform == 'win32' and portable.is_file():
        node = str(portable)
    docker = shutil.which('docker')
    print('Plan: check ID8 SONAMEs and local tools; generate ABI; run make test and docker/car.mk', flush=True)
    print('      in an offline linux/amd64 container; stage and gate the package' +
          (' with an optional Store entry.' if args.stage_store else ' without adding a Store entry.'), flush=True)
    if not libs.is_dir():
        print('Missing ID8 library directory: ' + str(libs), flush=True)
    abi = [sys.executable, ID8 / 'abi_from_libs.py', libs]
    ready = run(*abi, '--check').returncode == 0
    if not node or run(node, '--version').returncode:
        print('Missing working Node executable (use --node PATH).')
        ready = False
    if not docker:
        print('Missing Docker CLI and access to a Docker host with local image ' + IMAGE)
        ready = False
    else:
        image = run(docker, 'image', 'inspect', '--format', '{{.Os}}/{{.Architecture}}', IMAGE,
                    stdout=subprocess.PIPE, universal_newlines=True)
        if image.returncode or image.stdout.strip() != 'linux/amd64':
            print('Need a running Docker daemon with local linux/amd64 image ' + IMAGE + ' (no automatic pull/build).')
            ready = False
    if not ready:
        print('Prerequisites not met; nothing staged. See docs/blindspot.md.')
        return 1
    if args.dry_run:
        print('Prerequisites checked; no files written and no container run.')
        return 0

    build = NATIVE / 'build'
    build.mkdir(exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='id8-stage-', dir=str(build)))
    complete = False
    try:
        staged_native = stage / REL
        abi_dir = staged_native / 'id8' / 'abi'
        pkg = staged_native / 'package-id8'
        pkg.mkdir(parents=True)
        for name in ('component.json', TOOL + '.service', TOOL + '.socket'):
            shutil.copy2(NATIVE / 'package-id8' / name, pkg / name)
        stage_metadata(stage, args.stage_store)
        run(*abi, '--out', abi_dir, check=True)
        sources = stage / 'sources'
        copy_build_sources(sources, libs)
        run(docker, 'run', '--rm', '--init', '--platform', 'linux/amd64', '--pull=never', '--network=none',
            '-v', str(sources) + ':/src:ro', '-v', str(abi_dir) + ':/abi:ro',
            '-v', str(pkg) + ':/stage', '-w', '/src', IMAGE, 'sh', '-ec', BUILD, 'build', args.jobs, check=True)
        shutil.rmtree(sources)
        if not (pkg / 'szs-sidecam').is_file() or not (pkg / 'BUILD_INFO').is_file():
            raise ValueError('container did not produce szs-sidecam and BUILD_INFO')
        gate = staged_native / 'id8' / 'check_package.js'
        shutil.copyfile(ID8 / gate.name, gate)
        run(node, gate, check=True)
        complete = True
        print('Validated staging tree: ' + str(stage))
        print('No deployment, Git staging, or changes to the live Store manifest.')
        return 0
    finally:
        if not complete:
            shutil.rmtree(stage)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print('sidecam-id8: ' + str(error), file=sys.stderr)
        sys.exit(1)
