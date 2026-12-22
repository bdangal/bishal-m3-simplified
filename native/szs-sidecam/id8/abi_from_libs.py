#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Bishal (GitHub: bdangal)
"""The names an iDrive 8 head unit's own libraries have, for linking and checking szs-sidecam against them.

  python3 id8/abi_from_libs.py <folder> [--out id8/abi | --check]   from copies of the car's libraries (docs/blindspot.md)
  python3 id8/abi_from_libs.py --list <file>              one library's table, to look at

The libraries are found by their SONAME, whatever the files are called. Written: libmfx, libva, libva-drm and
libias_avb .symbols ("name TYPE size  # version", as vendor/waze-on-cluster/abi/), and platform.txt with the newest
versions the car's C and C++ libraries define. It fails, writing nothing, where the car lacks a library the program
links, or its C/C++ libraries are older than docker/check.sh lets the program take: then this source does not fit
the car, and relabelling iDrive 7's file would not either. Only names and sizes are written, never the libraries."""
import hashlib
import os
import struct
import sys

WANTED = {   # SONAME: the .symbols it becomes (docker/car.mk)
    'libmfxhw64.so': 'libmfx',
    'libva.so.1': 'libva',
    'libva-drm.so.1': 'libva-drm',
    'libias-media_transport-avb_ufipc_bridge.so.1': 'libias_avb',
}
# the newest versions docker/check.sh lets the program import: the car's libraries must define them
PLATFORM = {
    'libc.so.6': [('GLIBC_', '2.27')],
    'libstdc++.so.6': [('GLIBCXX_', '3.4.24'), ('CXXABI_', '1.3.11')],
    'libgcc_s.so.1': [('GCC_', '7.0.0')],
}
TYPES = {1: 'OBJECT', 2: 'FUNC', 6: 'OBJECT', 10: 'FUNC'}   # OBJECT, FUNC, TLS, IFUNC


class Elf:
    def __init__(self, path):
        with open(path, 'rb') as f:
            self.data = f.read()
        d = self.data
        if d[:4] != b'\x7fELF':
            raise ValueError('not ELF')
        if d[4] != 2 or d[5] != 1 or struct.unpack_from('<H', d, 18)[0] != 0x3E:
            raise ValueError('not ELF64 x86-64')
        shoff, = struct.unpack_from('<Q', d, 0x28)
        shentsize, shnum = struct.unpack_from('<HH', d, 0x3A)
        self.sections = [struct.unpack_from('<IIQQQQIIQQ', d, shoff + i * shentsize) for i in range(shnum)]

    def section(self, kind):
        for s in self.sections:
            if s[1] == kind:
                return s
        return None

    def cstr(self, sec, off):
        start = sec[4] + off
        return self.data[start:self.data.index(b'\0', start)].decode('latin-1')

    def soname(self):
        dyn = self.section(6)
        if not dyn:
            return None
        strs = self.sections[dyn[6]]
        for off in range(dyn[4], dyn[4] + dyn[5], 16):
            tag, val = struct.unpack_from('<qQ', self.data, off)
            if tag == 0:
                break
            if tag == 14:
                return self.cstr(strs, val)
        return None

    def verdefs(self):
        """version index -> name, for the versions this library defines"""
        out = {}
        vd = self.section(0x6ffffffd)
        if not vd:
            return out
        strs = self.sections[vd[6]]
        off = vd[4]
        for _ in range(vd[7]):
            _ver, flags, ndx, cnt, _hash, aux, nxt = struct.unpack_from('<HHHHIII', self.data, off)
            if cnt:
                name_off, = struct.unpack_from('<I', self.data, off + aux)
                if not flags & 1:   # VER_FLG_BASE: the file's own name
                    out[ndx] = self.cstr(strs, name_off)
            if not nxt:
                break
            off += nxt
        return out

    def exports(self):
        """(name, TYPE, size, version) of every symbol it defines for others"""
        sym = self.section(11)
        if not sym:
            return []
        strs = self.sections[sym[6]]
        versym = self.section(0x6fffffff)
        defs = self.verdefs()
        out = []
        for i in range(sym[5] // 24):
            name_off, info, _other, shndx, _value, size = struct.unpack_from('<IBBHQQ', self.data, sym[4] + i * 24)
            bind, kind = info >> 4, info & 15
            if shndx == 0 or bind not in (1, 2, 10) or kind not in TYPES:
                continue
            ver = ''
            if versym:
                idx, = struct.unpack_from('<H', self.data, versym[4] + i * 2)
                if idx & 0x8000:   # hidden: an older default, not linked against
                    continue
                ver = defs.get(idx & 0x7fff, '')
            out.append((self.cstr(strs, name_off), TYPES[kind], size, ver))
        return sorted(set(out))


def newest(versions, prefix):
    best = None
    for v in versions:
        if v.startswith(prefix):
            num = v[len(prefix):]
            if all(p.isdigit() for p in num.split('.')):
                key = tuple(int(p) for p in num.split('.'))
                if best is None or key > best[0]:
                    best = (key, num)
    return best[1] if best else None


def older(a, b):
    return tuple(int(p) for p in a.split('.')) < tuple(int(p) for p in b.split('.'))


def table(path, elf):
    sha = hashlib.sha256(elf.data).hexdigest()
    lines = ['# Exported symbols of an iDrive 8 head unit\'s %s (SONAME %s), made by id8/abi_from_libs.py.'
             % (os.path.basename(path), elf.soname()),
             '# Format "name TYPE size" (as vendor/waze-on-cluster/abi/); the comment is the symbol version.',
             '# sha256 ' + sha]
    for name, kind, size, ver in elf.exports():
        lines.append('%s %s %d%s' % (name, kind, size, '  # ' + ver if ver else ''))
    return '\n'.join(lines) + '\n'


def main(argv):
    if len(argv) == 2 and argv[0] == '--list':
        sys.stdout.write(table(argv[1], Elf(argv[1])))
        return 0
    if not argv or argv[0].startswith('-'):
        print(__doc__)
        return 2
    folder = argv[0]
    out = argv[argv.index('--out') + 1] if '--out' in argv else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'abi')
    found = {}
    for root, _dirs, files in os.walk(folder):
        for f in sorted(files):
            p = os.path.join(root, f)
            try:
                elf = Elf(p)
                so = elf.soname()
            except (ValueError, struct.error, IndexError):
                continue
            if so in WANTED or so in PLATFORM:
                found.setdefault(so, (p, elf))
    bad = []
    for so in list(WANTED) + list(PLATFORM):
        if so not in found:
            bad.append('no library with SONAME %s among %s' % (so, folder))
    platform = []
    for so, needs in PLATFORM.items():
        if so not in found:
            continue
        defs = found[so][1].verdefs().values()
        for prefix, least in needs:
            have = newest(defs, prefix)
            platform.append('%s %s%s (szs-sidecam may take up to %s%s)' % (so, prefix, have, prefix, least))
            if have is None or older(have, least):
                bad.append('%s defines %s%s, older than the %s%s the program may take' % (so, prefix, have, prefix, least))
    if bad:
        for b in bad:
            print('abi: ' + b)
        print('abi: nothing written; this source does not fit these libraries as they are (docs/blindspot.md)')
        return 1
    tables = {}
    for so, name in WANTED.items():
        path, elf = found[so]
        if not elf.exports():
            print('abi: %s has no usable exports; nothing written' % path)
            return 1
        tables[name] = table(path, elf)
    if '--check' in argv:
        print('abi: ok, inputs checked; nothing written')
        return 0
    os.makedirs(out, exist_ok=True)
    for name, text in tables.items():
        with open(os.path.join(out, name + '.symbols'), 'w', newline='\n') as f:
            f.write(text)
        print('abi: wrote %s.symbols' % name)
    with open(os.path.join(out, 'platform.txt'), 'w', newline='\n') as f:
        f.write('# The car\'s C and C++ libraries, made by id8/abi_from_libs.py\n' + '\n'.join(platform) + '\n')
    print('abi: ok, written to ' + out)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
