'use strict';
// Seat lights in bishal_m3 (seat_uds.js, seat_light.js, seatlights.js): the request gate, the hold's lifecycle against a
// fake body controller, and the app's real entry (main.js -> kit mgu.run -> background) with a stand-in someip module.
// No SDK or car needed:
//   node kit/tools/test_bm3_seatlights.js
// Not covered: the real BDC, TASU and SOME/IP binding, and MainApp's own start/stop timing on the head unit.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const EventEmitter = require('events');

process.env.MGU_PANIC_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bm3-seat-panic-'));
process.env.MGU_SAFE_OK_MS = '30';
const ROOT = path.join(__dirname, '..', '..'), KIT = path.join(ROOT, 'kit', 'runtime'), APP = path.join(ROOT, 'apps', 'bishal_m3');
const { harness, mkdirp } = require('./kit_harness');

// the app's modules require './kit/...' (the package layout): served from kit/runtime here
const stubs = {};
const load = Module._load;
Module._load = function (req, parent, isMain) {
    if (stubs[req]) return stubs[req];
    if (req.startsWith('./kit/') && parent && path.dirname(parent.filename) === APP) return load.call(this, path.join(KIT, req.slice(6)), parent, isMain);
    return load.call(this, req, parent, isMain);
};
const { check, FORMATS } = require(path.join(APP, 'seat_uds'));
const seatlights = require(path.join(APP, 'seatlights'));

let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('ok   ' + m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const until = async (fn, ms, what) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > (ms || 3000)) throw new Error('timed out: ' + what); await wait(5); } };

/* a body controller: output 45 (element 0x2C) on the confirmed record only */
function bdc(o) {
    o = Object.assign({ layout: 0, others: [], moving: () => false, lit: false, dark: false, echo: null }, o);
    const st = { lit: o.lit, session: false, sent: [] };
    st.reply = (target, sid, data) => {
        st.sent.push([target, sid].concat(data));
        if (target !== 0x40) return null;
        if (sid === 0x22 && data[0] === 0xE3 && data[1] === 0xB9) {
            const v = new Array(64).fill(0);
            v[44] = st.lit ? 1 : 0;
            o.others.forEach((i) => { if (st.lit) v[i - 1] = 1; });
            return [0x62, 0xE3, 0xB9].concat(v);
        }
        if (sid === 0x22) return [0x7F, 0x22, 0x31];
        if (sid === 0x10) { st.session = data[0] === 0x03; if (!st.session) st.lit = false; return [0x50, data[0], 0x00, 0x32, 0x01, 0xF4]; }
        if (sid === 0x2F) {
            if (!st.session) return [0x7F, 0x2F, 0x7F];
            const rest = data.slice(2), f = FORMATS[o.layout];
            if (same(rest, f.on(0x2C))) {
                if (o.moving()) { st.lit = false; return [0x7F, 0x2F, 0x22]; }
                st.lit = !o.dark; return o.echo ? [0x6F].concat(o.echo) : [0x6F].concat(data.slice(0, 3));
            }
            if (same(rest, f.back(0x2C))) { st.lit = false; return [0x6F].concat(data.slice(0, 3)); }
            return [0x7F, 0x2F, 0x13];
        }
        return [0x7F, sid, 0x11];
    };
    st.of = (sid) => st.sent.filter((r) => r[1] === sid);
    st.ons = () => st.of(0x2F).filter((r) => r[4] === 0x03);
    return st;
}

class FakeDiag extends EventEmitter {
    constructor(b) { super(); this.b = b; this.p = null; this.available = false; this.inits = 0; }
    init() { this.inits++; this.p = {}; this.available = true; this.emit('available', true); return Promise.resolve(this); }
    physical(target, sid, data, timeoutMs, accept) {
        return new Promise((r) => setImmediate(r)).then(() => {
            const r = this.b.reply(target, sid, data);
            return r && accept && !accept(r) ? null : r;
        });
    }
}

function fakeSettings(values) {
    const fns = [];
    return {
        values,
        get: (k) => values[k],
        set: (k, v) => { values[k] = v; fns.forEach((fn) => fn(k, v)); },
        // as mgu.js Settings._replace (rollback, reset): every value installed first, then each changed key notified
        replace: (next) => {
            const changed = Object.keys(values).concat(Object.keys(next).filter((k) => !(k in values))).filter((k) => values[k] !== next[k]);
            Object.keys(values).forEach((k) => delete values[k]); Object.assign(values, next);
            changed.forEach((k) => fns.forEach((fn) => fn(k, values[k])));
        },
        onChange: (fn) => fns.push(fn),
    };
}

const FAST = { refreshMs: 40, checkMs: 25, settleMs: 5, lockSettleMs: 120, movingWaitMs: 300 };
function rig(values, bOpts) {
    const b = bdc(bOpts), diag = new FakeDiag(b), watches = {}, panicFns = [], app = new EventEmitter(), lines = [];
    const settings = fakeSettings(Object.assign({ seatLights: false, demo: 'auto' }, values));
    const log = { info: (s) => lines.push(s), warn: (s) => lines.push(s), error: (s) => lines.push('ERROR ' + s), debug() {} };
    const signals = { watch: (iface, inst, hd) => { watches[iface] = hd; return Promise.resolve({ iface, available: true, proxy: {}, shutdown: () => Promise.resolve() }); } };
    const seat = seatlights.start({ app, log, settings, signals, onPanic: (fn) => panicFns.push(fn) }, { diag, light: FAST });
    return {
        b, diag, watches, settings, seat, app, lines,
        state: (v) => watches['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({ statusConditionVehicle: v }),
        rpm: (r) => watches['de.bmw.infotainment.vehicle.CDS'].statusEngineSpeed2({ actualValueRPMEngineCrankshaft: r * 4 }),
        kmh: (k) => watches['de.bmw.infotainment.vehicle.Vehicle2'].statusCarSpeed2({ speedVehicleCentreOfGravity: Math.round(k * 64) }),
        panic: (on) => panicFns.forEach((fn) => fn(on, 'test')),
        done: () => seat.light.stop(),
    };
}

(async () => {
    /* ---------- the gate ---------- */
    {
        const A = { element: 0x2C, layout: 1 };
        const refuses = (t, sid, d, a) => { try { check(t, sid, d, a); return false; } catch (e) { return true; } };
        ok(!refuses(0x40, 0x22, [0xE3, 0xB9], null) && !refuses(0x40, 0x22, [0x45, 0x00], null) && !refuses(0x40, 0x10, [0x03], null) && !refuses(0x40, 0x10, [0x01], null),
            'gate: the lamp output reads and the two sessions pass');
        ok(!refuses(0x40, 0x2F, [0xE3, 0xB5, 0x03, 0x00, 0x2C, 0x01], A) && !refuses(0x40, 0x2F, [0x45, 0x01, 0x00, 0x00, 0x2C, 0x00], A),
            'gate: 2F passes for the confirmed record, on and back');
        ok(refuses(0x40, 0x2F, [0xE3, 0xB5, 0x03, 0x00, 0x2C, 0x01], null), 'gate: no 2F at all without a confirmed record');
        ok([0, 2, 3].every((f) => refuses(0x40, 0x2F, [0xE3, 0xB5].concat(FORMATS[f].on(0x2C)), A)), 'gate: the other record layouts are refused (no sweep)');
        ok(refuses(0x40, 0x2F, [0xE3, 0xB5, 0x03, 0x00, 0x2D, 0x01], A) && refuses(0x40, 0x2F, [0x60, 0xFD, 0x03, 0x00, 0x2C, 0x01], A), 'gate: another output or control identifier is refused');
        ok(refuses(0x12, 0x22, [0xE3, 0xB9], A) && refuses(0xDF, 0x10, [0x03], A), 'gate: any other unit (or all units) is refused');
        ok([[0x10, [0x02]], [0x11, [0x01]], [0x14, [0xFF, 0xFF, 0xFF]], [0x27, [0x01]], [0x2E, [0xE3, 0xB5, 0]], [0x31, [0x01, 0x0F, 0x0C]], [0x3E, [0x00]], [0x22, [0xF1, 0x90]]]
            .every((r) => refuses(0x40, r[0], r[1], A)), 'gate: programming session, reset, clear faults, security, writes, routines, tester present, other reads refused');
    }

    /* ---------- off by default: nothing at all ---------- */
    {
        const r = rig({});
        await wait(80);
        ok(r.diag.inits === 0 && Object.keys(r.watches).length === 0 && r.b.sent.length === 0, 'default OFF: no diagnostic link opened, no signal watched, nothing sent');
        r.settings.set('seatLights', true);
        await wait(80);
        ok(r.b.sent.length === 0 && /Not confirmed/.test(r.seat.state().note), 'ON but not confirmed for this car: nothing sent, says why');
        r.done();
    }

    /* ---------- confirmed: unknown state, demo, hold, OFF ---------- */
    {
        const r = rig({ seatLights: true, seatLightsMapping: 'l2' }, { layout: 1 });
        await wait(80);
        ok(r.diag.inits === 1 && r.b.sent.length === 0 && /vehicle state unknown/.test(r.seat.state().note), 'confirmed, vehicle state not known yet: nothing sent (fail safe)');
        r.settings.set('demo', 'on');
        r.state('WOHNEN');
        await wait(80);
        ok(r.b.sent.length === 0 && /demo/.test(r.seat.state().note), 'demo data on: nothing sent');
        r.settings.set('demo', 'auto');
        await until(() => r.seat.state().holding && r.seat.state().verified, 2000, 'hold');
        const ons = r.b.ons();
        ok(r.b.lit && same(r.b.sent[0], [0x40, 0x22, 0xE3, 0xB9]) && same(r.b.of(0x10)[0], [0x40, 0x10, 0x03]) && same(ons[0], [0x40, 0x2F, 0xE3, 0xB5, 0x03, 0x00, 0x2C, 0x01]),
            'unlocked, state known: lamp outputs read, extended session, output 45 held with the confirmed record');
        ok(r.b.of(0x22).length === 2 && r.lines.some((l) => /read back ok/.test(l)), 'the first hold is read back (output 45 lit, nothing else switched on)');
        const before = r.b.ons().length;
        await wait(200);
        ok(r.b.ons().length >= before + 3 && r.b.of(0x22).length === 2, 'renewed every refresh, and nothing read while held');
        ok(r.b.of(0x2F).every((q) => same(q.slice(4), [0x03, 0x00, 0x2C, 0x01]) || same(q.slice(4), [0x00, 0x00, 0x2C, 0x00])), 'only the confirmed record ever sent (no layout sweep)');
        r.settings.set('seatLights', false);
        await until(() => !r.seat.state().holding && r.b.of(0x10).length === 2, 1000, 'release');
        const tail = r.b.sent.slice(-2);
        ok(!r.b.lit && same(tail[0], [0x40, 0x2F, 0xE3, 0xB5, 0x00, 0x00, 0x2C, 0x00]) && same(tail[1], [0x40, 0x10, 0x01]), 'switched OFF: output handed back, default session');
        const k = r.b.sent.length;
        await wait(150);
        ok(r.b.sent.length === k && r.seat.state().note === 'Off', 'OFF: nothing more sent');
        r.done();
    }

    /* ---------- parked with the engine off, unlock, unknown, Stop all ---------- */
    {
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' });
        r.state(10); r.rpm(800);
        await until(() => r.seat.state().holding, 2000, 'hold');
        r.state('PARKEN_BN_IO');
        await wait(60);
        ok(r.seat.state().holding, 'parked with the engine running: still held');
        r.rpm(0);
        await wait(60);
        ok(r.seat.state().holding, 'parked, engine off: held through the settle time (getting out)');
        await until(() => !r.seat.state().holding, 1000, 'parked release');
        ok(!r.b.lit && r.settings.get('seatLights') === true && /parked, engine off/.test(r.seat.state().note), 'parked with the engine off: handed back, the switch kept ON');
        const k = r.b.sent.length;
        await wait(120);
        ok(r.b.sent.length === k, 'while parked nothing is sent');
        r.state('WOHNEN');
        await until(() => r.seat.state().holding, 2000, 'unlock');
        ok(r.b.lit, 'unlocked again: held again');
        r.state(15);
        await until(() => !r.seat.state().holding, 1000, 'unknown');
        ok(!r.b.lit && /unknown/.test(r.seat.state().note), 'vehicle state no longer known: handed back');
        r.state(5);
        await until(() => r.seat.state().holding, 2000, 'known');
        r.panic(true);
        await until(() => !r.seat.state().holding, 1000, 'panic');
        const p = r.b.sent.length;
        await wait(120);
        ok(!r.b.lit && r.b.sent.length === p && /Stop all/.test(r.seat.state().note), 'Stop all: handed back, nothing sent while it is on');
        r.panic(false);
        await until(() => r.seat.state().holding, 2000, 'resume');
        ok(r.b.lit, 'Stop all ended: held again');
        r.done();
    }

    /* ---------- the confirmation wrong for this car ---------- */
    {
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' }, { layout: 1 });
        r.state(5);
        await until(() => r.settings.get('seatLights') === false, 2000, 'give up');
        ok(r.b.ons().length === 1 && same(r.b.of(0x10).slice(-1)[0], [0x40, 0x10, 0x01]) && /Gave up/.test(r.seat.state().note),
            'BDC refuses the confirmed record (bad length): one try, session ended, no other record tried, switch OFF');
        r.done();
    }
    {
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' }, { others: [12] });
        r.state(5);
        await until(() => r.settings.get('seatLights') === false, 2000, 'others');
        ok(!r.b.lit && r.b.of(0x2F).slice(-1)[0][4] === 0x00 && /also switched on lamp output 12/.test(r.seat.state().note),
            'the record also switched another output on: handed back at once, switch OFF');
        r.done();
    }

    /* ---------- refused while driving: not asked every 2 s ---------- */
    {
        let moving = true;
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' }, { moving: () => moving });
        r.state(10); r.rpm(2000); r.kmh(60);
        await until(() => r.b.ons().length === 1 && !r.seat.state().busy, 1000, 'refused');
        await wait(150);
        ok(r.b.ons().length === 1 && r.settings.get('seatLights') === true && /once the car stands/.test(r.seat.state().note),
            'conditions not correct while driving: switch kept, not asked again while it moves');
        moving = false;
        r.kmh(0);
        await until(() => r.seat.state().holding, 1000, 'stopped');
        ok(r.b.ons().length >= 2, 'the car stopped: asked again at once and held');
        r.done();
    }

    /* ---------- the confirmation changed while ON ---------- */
    {
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' });
        r.state(5);
        await until(() => r.seat.state().holding, 2000, 'hold');
        r.settings.set('seatLightsMapping', 'l3');
        await until(() => r.b.of(0x10).length >= 2, 1000, 'release');
        const backs = r.b.of(0x2F).filter((q) => q[4] === 0x00);
        ok(backs.length === 1 && same(backs[0].slice(4), FORMATS[0].back(0x2C)) && !r.b.lit && r.settings.get('seatLights') === false,
            'confirmation changed under a hold: handed back with the old record, switch OFF');
        r.done();
    }

    {
        // a rollback: demo (notified first) and the confirmation change together, the switch ON in the new values
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' });
        r.state(5);
        await until(() => r.seat.state().holding, 2000, 'hold');
        r.settings.replace({ seatLights: true, demo: 'off', seatLightsMapping: 'l3' });
        await until(() => r.b.of(0x10).length >= 2 && !r.seat.state().busy, 1000, 'release');
        await wait(100);
        ok(r.settings.get('seatLights') === false && !r.b.lit && !r.b.of(0x2F).some((q) => same(q.slice(4), FORMATS[2].on(0x2C))),
            'confirmation changed by a rollback (another key notified first): switch OFF, the new record never sent');
        r.done();
    }

    /* ---------- readback, vehicle state range, reply echo ---------- */
    {
        // output 45 already lit before, dark after the hold: not verified
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' }, { lit: true, dark: true });
        r.state(5);
        await until(() => r.settings.get('seatLights') === false, 2000, 'give up');
        ok(!r.seat.state().verified && /did not light/.test(r.seat.state().note), 'readback: output 45 lit before but off after the hold is not verified (switch OFF)');
        r.done();
    }
    {
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' });
        r.state(4);
        await wait(100);
        ok(r.b.sent.length === 0 && /unknown/.test(r.seat.state().note), 'VehicleCondition 4 (neither parked 1-3 nor 5-12): unknown, nothing sent');
        r.state(13);
        await wait(60);
        ok(r.b.sent.length === 0 && /unknown/.test(r.seat.state().note), 'VehicleCondition 13: unknown, nothing sent');
        r.done();
    }
    {
        // a 2F reply echoing the identifier but another control parameter is not this request's answer
        const r = rig({ seatLights: true, seatLightsMapping: 'l1' }, { echo: [0xE3, 0xB5, 0x00] });
        r.state(5);
        await until(() => r.b.ons().length === 1 && !r.seat.state().busy, 1000, 'refused');
        ok(!r.seat.state().holding && /no answer/.test(r.seat.state().note), '2F reply with another echoed control parameter: not taken as the answer, not held');
        r.done();
    }

    /* ---------- the Seat lights sheet ---------- */
    {
        const r = rig({});
        const sh = seatlights.sheet(r.settings, r.seat);
        const rows = sh.rows();
        ok(rows[0].label === 'Confirmed for this car' && rows[0].value === 'Not confirmed (sends nothing)' && rows[1].label === 'Now', 'sheet: the confirmation row, unconfirmed by default, and what it does now');
        sh.focus = 0; sh.choose();
        sh.sub = 2; sh.choose();
        ok(r.settings.get('seatLightsMapping') === 'l2', 'sheet: picking a record stores the confirmation in the settings');
        r.settings.set('seatLights', true);
        ok(sh.rows().every((x) => x.label !== 'Confirmed for this car') && sh.rows().some((x) => /Switch Seat lights OFF/.test(x.label)), 'sheet: the confirmation is not offered while the switch is ON');
        r.done();
    }

    /* ---------- main.js's start: the gauges still draw, the Settings row is there ---------- */
    {
        let impl = null;
        stubs['./kit/mgu'] = { run(a) { impl = a; } };
        stubs['./cluster-intro'] = { start() {}, replay() {} };
        stubs['./cluster_widget'] = { start() {} };
        delete require.cache[path.join(APP, 'main.js')];
        require(path.join(APP, 'main.js'));
        delete stubs['./kit/mgu']; delete stubs['./cluster-intro']; delete stubs['./cluster_widget'];
        ok(typeof impl.background === 'function' && typeof impl.start === 'function', 'main.js: a background entry and the screen start');
        const { Recorder } = require(path.join(KIT, 'record'));
        const themes = require(path.join(KIT, 'themes'));
        const r = rig({});
        const S = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        let frame = null, texts = [];
        const rows = [], warns = [];
        const realInterval = global.setInterval;
        global.setInterval = () => 0;
        await impl.start({
            ui: { image: () => Promise.resolve(), onClick() {} }, settings: r.settings, log: { info() {}, warn: (s) => warns.push(s), error: (s) => warns.push(s) },
            theme: () => themes.theme('m_tricolour'), loop: (name, fps, fn) => { frame = fn; return { kick() {}, stop() {} }; },
            canvas: (w, h) => { const cv = new Recorder(w, h), text = cv.text.bind(cv); texts = []; cv.text = (s, ...a) => { texts.push(String(s)); return text(s, ...a); }; return cv; },
            signals: { watch: () => Promise.resolve({ available: false, shutdown: () => Promise.resolve() }) },
            onTab() {}, spec: S, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'bm3-seat-')),
            settingsRow: (row) => rows.push(row), background: { seat: r.seat },
        });
        global.setInterval = realInterval;
        await frame();
        ok(texts.indexOf("BISHAL'S M3") >= 0 && texts.indexOf('VEHICLE SPEED') >= 0 && !warns.some((w) => /draw/.test(w)), 'main.js start: Home still draws (header, speed), no draw warning');
        ok(rows.length === 1 && rows[0].label === 'Seat lights' && /Off/.test(rows[0].value()) && typeof rows[0].open().rows === 'function', 'main.js start: a Seat lights row in Settings opens the sheet');
        r.done();
    }

    /* ---------- the real entry: main.js under the kit's mgu.run, background start ---------- */
    {
        const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        const h = harness({ id: spec.id, title: spec.title, version: spec.version, screens: spec.screens, settings: spec.settings });
        const js = path.dirname(h.kit);
        fs.readdirSync(APP).filter((f) => f.endsWith('.js')).forEach((f) => fs.copyFileSync(path.join(APP, f), path.join(js, f === 'main.js' ? 'app.js' : f)));
        // the SOME/IP stand-in: interface configs, and a someip module whose TASU answers as the fake BDC
        mkdirp(path.join(h.root, 'someipInterfaces'));
        ['com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu', 'de.bmw.infotainment.vehicle.CDS', 'de.bmw.infotainment.vehicle.Vehicle2',
            'de.bmw.infrastructure.VehicleCondition'].forEach((i) => {
            fs.writeFileSync(path.join(h.root, 'someipInterfaces', i.replace(/\./g, '_') + '.json'), JSON.stringify({ fields: {} }));
        });
        mkdirp(path.join(h.root, 'node_modules', 'someip'));
        fs.writeFileSync(path.join(h.root, 'node_modules', 'someip', 'index.js'), 'module.exports = global.__bm3Someip;\n');
        // (the harness's SDK stand-in, its OnlineApp kept where the test can send MainApp's shutdown)
        const sdk = path.join(h.root, 'node_modules', 'oap-sdk', 'index.js');
        fs.writeFileSync(sdk, fs.readFileSync(sdk, 'utf8').replace('constructor() { super();', 'constructor() { super(); global.__bm3App = this;'));
        const car = { b: bdc(), subs: {} };
        global.__bm3Someip = {
            buildProxy(cfg, inst) {
                const subs = {};
                const p = {
                    init: () => Promise.resolve(), isAvailable: () => true, subscribeToAvailability() {}, shutdown: () => Promise.resolve(), getValue: () => Promise.reject(new Error('no getter')),
                    subscribe(s) { subs[s.name] = s.onReceive; (car.subs[s.name] = car.subs[s.name] || []).push(s.onReceive); },
                    callMethod(m, q) {
                        const reply = car.b.reply(q.targetAddress, q.serviceID, Array.prototype.slice.call(q.udsData));
                        if (reply) setImmediate(() => subs.sendTasuResponse && subs.sendTasuResponse({ errorCode: 'NO_ERROR', udsResponse: [0, 0, 0, 0, 0, 0, q.targetAddress, 0, 0].concat(reply) }));
                        return Promise.resolve({ TasuErrorEnum: 'NO_ERROR' });
                    },
                };
                return Promise.resolve(p);
            },
        };
        const feed = (name, v) => (car.subs[name] || []).forEach((fn) => fn(v));
        const startApp = () => {
            Object.keys(require.cache).forEach((k) => { if (k.indexOf(h.root) === 0) delete require.cache[k]; });
            require(path.join(js, 'app.js'));
        };

        startApp();
        await wait(400);
        ok(car.b.sent.length === 0 && /seat lights: switch OFF, record unverified/.test(h.log()) && /running in the background/.test(h.log()),
            'real entry, defaults: background start, Seat lights OFF and unconfirmed, nothing sent');

        // the owner's intent kept in the kit's settings.json: the next start holds by itself
        fs.writeFileSync(path.join(h.dataDir, 'settings.json'), JSON.stringify({ seatLights: true, seatLightsMapping: 'l1' }));
        const exit = process.exit;
        let atExit = null;
        process.exit = () => { if (!atExit) atExit = car.b.sent.slice(); };
        startApp();
        await until(() => car.subs.VehicleCondition, 3000, 'watches');
        feed('VehicleCondition', { statusConditionVehicle: 'WOHNEN' });
        await until(() => car.b.lit && car.b.of(0x22).length >= 2, 5000, 'background hold');
        ok(car.b.ons().length >= 1 && /seat lights: switch ON, record l1/.test(h.log()), 'real entry, switch kept ON: the background start holds output 45 (no screen open)');
        await wait(1200);
        ok(car.b.ons().length >= 2, 'real entry: renewed in the background');
        // MainApp's shutdown: the kit exits 200 ms later; the hand-back must already be out
        global.__bm3App.emit('shutdown');
        await until(() => atExit, 1000, 'kit exit');
        const backs = atExit.filter((q) => q[1] === 0x2F && q[4] === 0x00);
        ok(backs.length === 1 && !car.b.lit && same(atExit[atExit.length - 1], [0x40, 0x10, 0x01]),
            'real entry, MainApp shutdown: output handed back and session ended before the kit\'s exit');
        await wait(300);
        ok(car.b.sent.length === atExit.length, 'real entry: nothing sent after the shutdown');
        process.exit = exit;
    }

    console.log('bishal_m3 seat lights: ' + n + ' checks pass');
    process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
