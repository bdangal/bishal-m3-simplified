#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Offline workflow checks; no Docker or car libraries required."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import package


class PackageTest(unittest.TestCase):
    def test_dry_run_does_not_stage(self):
        def probe(*args, **kwargs):
            self.assertTrue('--check' in args or '--version' in args or args[1:3] == ('image', 'inspect'))
            return subprocess.CompletedProcess(args, 0, 'linux/amd64\n')

        with patch.object(sys, 'argv', ['package.py', '--dry-run', '--stage-store']), \
             patch.object(package.shutil, 'which', side_effect=lambda name: name), \
             patch.object(package, 'run', side_effect=probe), \
             patch.object(package.tempfile, 'mkdtemp', side_effect=AssertionError('dry run staged files')), \
             contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(package.main(), 0)

    def test_container_sees_only_build_inputs(self):
        build = package.NATIVE / 'build'
        build.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=str(build)) as temp:
            libs = Path(temp)
            (libs / 'oem.so').write_bytes(b'host-only fixture')

            def probe(*args, **kwargs):
                if '--out' in args:
                    abi = Path(args[-1])
                    abi.mkdir(parents=True)
                    (abi / 'generated.symbols').touch()
                elif args[1:2] == ('run',):
                    mounts = {}
                    for i, arg in enumerate(args[:-1]):
                        if arg == '-v':
                            host, target = str(args[i + 1]).rsplit(':/', 1)
                            mounts[target] = Path(host)
                    self.assertEqual(set(mounts), {'src:ro', 'abi:ro', 'stage'})
                    self.assertEqual({p.name for p in mounts['src:ro'].iterdir()},
                                     {'Makefile', 'COPYING', 'NOTICE', 'src', 'car', 'vendor',
                                      'test', 'docker', 'package-id8'})
                    self.assertEqual({p.name for p in (mounts['src:ro'] / 'package-id8').iterdir()},
                                     {'component.json'})
                    self.assertEqual({p.name for p in mounts['abi:ro'].iterdir()}, {'generated.symbols'})
                    for root in mounts.values():
                        self.assertNotIn(libs, [root, *root.rglob('*')])
                    raise subprocess.CalledProcessError(1, args)
                return subprocess.CompletedProcess(args, 0, 'linux/amd64\n')

            with patch.object(sys, 'argv', ['package.py', '--libs', str(libs)]), \
                 patch.object(package.shutil, 'which', side_effect=lambda name: name), \
                 patch.object(package, 'run', side_effect=probe), \
                 contextlib.redirect_stdout(io.StringIO()), \
                 self.assertRaises(subprocess.CalledProcessError):
                package.main()

    def test_unbuilt_store_candidate_is_rejected(self):
        node = shutil.which('node')
        portable = package.ROOT / '.scratch/tools/node8.exe'
        if not node and sys.platform == 'win32' and portable.is_file():
            node = str(portable)
        if not node:
            self.skipTest('Node unavailable')
        build = package.NATIVE / 'build'
        build.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=str(build)) as temp:
            stage = Path(temp)
            native = stage / package.REL
            pkg = native / 'package-id8'
            pkg.mkdir(parents=True)
            for name in ('component.json', package.TOOL + '.service', package.TOOL + '.socket'):
                shutil.copyfile(package.NATIVE / 'package-id8' / name, pkg / name)
            gate = native / 'id8/check_package.js'
            gate.parent.mkdir()
            shutil.copyfile(package.ID8 / gate.name, gate)
            live = (package.ROOT / 'mgu-repo.json').read_bytes()
            package.stage_metadata(stage, False)
            self.assertEqual((stage / 'mgu-repo.json').read_bytes(), live)
            package.stage_metadata(stage, True)
            repo = json.loads((stage / 'mgu-repo.json').read_text(encoding='utf-8'))
            entry, = [t for t in repo['tools'] if t['id'] == package.TOOL]
            self.assertEqual(entry['mguHmi'], ['ID8'])
            self.assertTrue(entry['optional'] and entry['uninstallable'])
            check = package.run(node, gate, stdout=subprocess.PIPE, universal_newlines=True)
            self.assertEqual(check.returncode, 1, check.stdout)
            self.assertIn('but it is not built', check.stdout)
            self.assertEqual((package.ROOT / 'mgu-repo.json').read_bytes(), live)


if __name__ == '__main__':
    unittest.main()
