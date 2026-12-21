#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Bishal (GitHub: bdangal)
// Whether native/szs-sidecam/package-id8 may be offered, and that offering it or not leaves the apps installable.
//
//   node native/szs-sidecam/id8/check_package.js [--package <folder>]
//
// Not built (no szs-sidecam in it): ok only while mgu-repo.json offers it nowhere and no app requires it.
// Built: its manifest and units, BUILD_INFO against the file and the iDrive 8 *.symbols it was checked with, an
// x86-64 ELF for the head unit's loader, and never iDrive 7's file. Node 8, like the car.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const NATIVE = path.join(ROOT, 'native', 'szs-sidecam');
const REL = 'native/szs-sidecam/package-id8';
const ID7_ABI = 'vendor/waze-on-cluster/abi';
// git blob ids of iDrive 7 builds published upstream (SzymonStach19/szs-blindspot package/szs-sidecam)
const ID7_FILES = ['58600c26611820a6f08993ef1941886ce125e894'];

const argv = process.argv.slice(2);
const pkg = argv[0] === '--package' && argv[1] ? path.resolve(argv[1]) : path.join(NATIVE, 'package-id8');
const bad = [];
const said = [];
function no(s) { bad.push(s); }
function read(p) { return fs.readFileSync(p); }
function json(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function sha256(b) { return crypto.createHash('sha256').update(b).digest('hex'); }
function blob(b) { return crypto.createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex'); }

const comp = json(path.join(pkg, 'component.json'));
const id = comp.id;
if (id !== 'szs-sidecam-id8') no('component id ' + id + ', not szs-sidecam-id8');
if (JSON.stringify(comp.mguHmi) !== '["ID8"]') no('mguHmi ' + JSON.stringify(comp.mguHmi) + ', not ["ID8"] alone');
if (comp.optional !== true || comp.uninstallable !== true) no('not optional and uninstallable');
if (comp.license !== 'GPL-3.0-or-later') no('license ' + comp.license);
for (const u of comp.units || []) {
  const p = path.join(pkg, u.name);
  if (!fs.existsSync(p)) { no('unit ' + u.name + ' missing'); continue; }
  const text = fs.readFileSync(p, 'utf8');
  const exec = /^ExecStart=(\S+)/m.exec(text);
  if (exec && exec[1] !== '/var/opt/' + id + '/current/szs-sidecam') no(u.name + ' starts ' + exec[1]);
}

// mgu-repo.json and the apps: the base app must stay installable whether or not the tool is offered
const repo = json(path.join(ROOT, 'mgu-repo.json'));
const offered = (repo.tools || []).filter(t => t.id === id || t.path === REL);
for (const t of offered) {
  if (t.path !== REL) no('mgu-repo.json offers ' + id + ' from ' + t.path);
  if (JSON.stringify(t.mguHmi) !== '["ID8"]') no('mgu-repo.json offers it for ' + JSON.stringify(t.mguHmi));
  if (t.optional !== true) no('mgu-repo.json offers it as not optional');
}
const appsDir = path.join(ROOT, 'apps');
const reqs = [repo.apps && repo.apps.requires || {}];
for (const a of fs.readdirSync(appsDir)) {
  const m = path.join(appsDir, a, 'app.json');
  if (fs.existsSync(m)) reqs.push(json(m).requires || {});
}
for (const r of reqs) {
  if (r['szs-sidecam']) no('an app requires szs-sidecam, iDrive 7\'s tool: not on this car');
  if (r[id]) no('an app requires ' + id + ': it is optional, and the app must install without it');
}

const bin = path.join(pkg, 'szs-sidecam');
if (!fs.existsSync(bin)) {
  if (offered.length) no('mgu-repo.json offers ' + id + ' but it is not built (make package-id8)');
  said.push('not built: nothing to offer yet (make package-id8, docs/blindspot.md)');
} else {
  for (const f of comp.files || []) if (!fs.existsSync(path.join(pkg, f.path))) no('file ' + f.path + ' missing');
  const b = read(bin);
  if (ID7_FILES.indexOf(blob(b)) >= 0) no('szs-sidecam is iDrive 7\'s published file');
  if (b.length < 64 || b.readUInt32BE(0) !== 0x7f454c46 || b[4] !== 2 || b[5] !== 1 || b.readUInt16LE(18) !== 0x3e) {
    no('szs-sidecam is not an ELF64 x86-64 program');
  } else {
    const phoff = b.readUInt32LE(0x20) + b.readUInt32LE(0x24) * 0x100000000;
    const phentsize = b.readUInt16LE(0x36), phnum = b.readUInt16LE(0x38);
    let interp = '';
    for (let i = 0; i < phnum; i++) {
      const at = phoff + i * phentsize;
      if (b.readUInt32LE(at) !== 3) continue;
      const off = b.readUInt32LE(at + 8), size = b.readUInt32LE(at + 32);
      interp = b.slice(off, off + size).toString('latin1').replace(/\0+$/, '');
    }
    if (interp !== '/lib/ld-linux-x86-64.so.2') no('szs-sidecam\'s loader is "' + interp + '"');
  }
  const infoPath = path.join(pkg, 'BUILD_INFO');
  const info = {};
  const abiSums = {};
  if (fs.existsSync(infoPath)) {
    for (const line of fs.readFileSync(infoPath, 'utf8').split('\n')) {
      const m = /^(\S+) (\S+)(?: +(\S+))?/.exec(line);
      if (!m) continue;
      if (m[1] === 'abi-sha256') abiSums[m[3]] = m[2];
      else info[m[1]] = m[2];
    }
    if (info.sha256 !== sha256(b)) no('BUILD_INFO is of another file');
    if (info.version !== comp.version) no('BUILD_INFO version ' + info.version + ', component ' + comp.version);
    if (!info.abi || info.abi.replace(/\/$/, '') === ID7_ABI) {
      no('checked against iDrive 7\'s libraries (' + info.abi + '), not this car\'s');
    } else {
      for (const lib of ['libmfx', 'libva', 'libva-drm', 'libias_avb']) {
        const p = path.join(NATIVE, info.abi, lib + '.symbols');
        if (!fs.existsSync(p)) no(info.abi + '/' + lib + '.symbols missing');
        else if (abiSums[lib + '.symbols'] !== sha256(read(p))) no(info.abi + '/' + lib + '.symbols changed since the build');
      }
      said.push('built from source ' + info.source + ', checked against ' + info.abi);
    }
  }
}

for (const s of said) console.log('sidecam-id8: ' + s);
for (const s of bad) console.log('sidecam-id8: FAIL ' + s);
console.log('sidecam-id8: ' + (bad.length ? bad.length + ' problem(s)' : 'ok') + (offered.length ? ' (offered in mgu-repo.json)' : ' (not offered)'));
process.exit(bad.length ? 1 : 0);
