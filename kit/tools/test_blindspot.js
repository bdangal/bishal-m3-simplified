'use strict';
// Blind Spot in bishal_m3 (blindspot.js and the blind*.js modules from szs-blindspot): asleep by default, the stationary
// test, the turn signal in D, and the camera given back at once on R, hazard lights, switched off, Stop all, quiet and
// shutdown, against a fake camera unit (ICAM2Proxy) and a fake video program socket. Also main.js's background entry.
//   node kit/tools/test_blindspot.js
// Not covered: the real SOME/IP binding, the camera unit's timing on a car, XView3D's path, the native video program.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const EventEmitter = require('events');

const ROOT = path.join(__dirname, '..', '..'), KIT = path.join(ROOT, 'kit', 'runtime'), APP = path.join(ROOT, 'apps', 'bishal_m3');
const stubs = {};
const load = Module._load;
Module._load = function (req, parent, isMain) {
    if (stubs[req]) return stubs[req];
    if (req.startsWith('./kit/') && parent && path.dirname(parent.filename) === APP) return load.call(this, path.join(KIT, req.slice(6)), parent, isMain);
    return load.call(this, req, parent, isMain);
};
const blindspot = require(path.join(APP, 'blindspot'));
const { createDecider } = require(path.join(APP, 'blinddecide'));
const cfg = require(path.join(APP, 'blindconfig'));

let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('ok   ' + m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let current = null;
const until = async (fn, ms, what) => {
    const t0 = Date.now();
    while (!fn()) {
        if (Date.now() - t0 > (ms || 3000)) {
            if (process.env.BS_DEBUG && current) console.log(current.lines.join('\n') + '\n' + JSON.stringify(current.car.calls));
            throw new Error('timed out: ' + what);
        }
        await wait(10);
    }
};

const ICAM = 'de.bmw.infotainment.video.cameraproxy.ICAM2Proxy', XVIEW = 'de.bmw.dass.XView3D';
const LATERAL = 'de.bmw.dass.driverassistanceapplications.LateralCollisionAvoidance';
const SESSION = 'de.bmw.infotainment.personalization.SessionManager';
const LIGHT = 'de.bmw.body.Light', INFO = 'de.bmw.infrastructure.VehicleInformation', V2 = 'de.bmw.infotainment.vehicle.Vehicle2';
// every interface, field and method the blind code used against the fakes, held against app.json at the end
const used = {};
const use = (iface, names) => { used[iface] = used[iface] || {}; names.forEach((k) => { used[iface][k] = true; }); };

/* the camera unit: ICAM2Proxy takes a client and a state; both services report the same state */
function fakeCar() {
    const c = { h: {}, calls: [], st: { application: 'OFF', mode: 0, perspective: 0 } };
    // (a read answers with what the unit last reported, so a lagging report is not overtaken)
    c.told = c.st;
    const proxy = (iface) => ({ iface, getValue: () => Promise.resolve(c.lag ? c.told : c.st) });
    c.signals = {
        watch(iface, inst, handlers) { c.h[iface] = handlers; use(iface, Object.keys(handlers || {})); return Promise.resolve({ iface, available: true, proxy: proxy(iface), error: null, shutdown: () => Promise.resolve() }); },
        call(p, method, args) {
            c.calls.push([method, args]);
            use(p.iface, [method]);
            if (method === 'clientAttach') return Promise.resolve({ cookie: 7 });
            if (method === 'changeState' || method === 'changePerspective') {
                const d = args.desiredState || args.xView3DState;
                c.st = { application: d.application, mode: d.mode, perspective: d.perspective };
                const st = c.st;
                setTimeout(() => { c.told = st; if (c.h[ICAM]) c.h[ICAM].currentState(st); if (c.h[XVIEW]) c.h[XVIEW].CurrentState(st); }, c.lag || 0);
            }
            return Promise.resolve({});
        },
        on: () => Promise.resolve(),
    };
    c.views = () => c.calls.filter((x) => x[0] === 'changeState' || x[0] === 'changePerspective').map((x) => x[1].desiredState || x[1].xView3DState);
    c.ways = () => c.calls.filter((x) => x[0] === 'changeState' || x[0] === 'changePerspective').map((x) => x[0]);
    c.lastView = () => c.views().slice(-1)[0];
    c.gear = (s) => c.h[INFO].statusGearboxDrive({ statusActualStageDrive: s });
    c.sel = (s) => c.h[INFO].DataPowerTrain2({ statusGearSelectionDrive: s });        // through the kit's selectionOf
    c.kmh = (k) => c.h[V2].statusCarSpeed2({ speedVehicleCentreOfGravity: Math.round(k * 64) });
    c.noSpeed = () => c.h[V2].statusCarSpeed2({ speedVehicleCentreOfGravity: 65535 });       // the car's "not known"
    c.turn = (x) => c.h[LIGHT].StatusFunctionsIndicators({ activeFunctionIndicateDirection: x });
    // the parking view: BMW's own, never asked over
    c.bmw = (app) => { c.st = c.told = { application: app, mode: 0, perspective: 0 }; c.h[ICAM].currentState(c.st); };
    return c;
}
/* the video program's socket */
function fakeNet(up) {
    const net = { conns: [], lines: [], up: up !== false };
    net.createConnection = () => {
        const s = new EventEmitter();
        s.setEncoding = () => {}; s.destroy = () => { s.dead = true; };
        s.write = (d) => String(d).split('\n').filter(Boolean).forEach((l) => net.lines.push(JSON.parse(l)));
        net.conns.push(s);
        setImmediate(() => (net.up ? s.emit('connect') : s.emit('error', { code: 'ENOENT' })));
        return s;
    };
    net.last = () => net.lines.filter((l) => l.op !== 'hello').slice(-1)[0];
    return net;
}
function fakeSettings(values) {
    const fns = [];
    return { values, get: (k) => values[k], set: (k, v) => { values[k] = v; fns.forEach((fn) => fn(k, v)); }, onChange: (fn) => fns.push(fn) };
}
function rig(values, o) {
    o = o || {};
    const car = fakeCar(), net = fakeNet(o.up), app = new EventEmitter(), panics = [], lines = [];
    const settings = fakeSettings(Object.assign({}, values));
    const log = { info: (s) => lines.push(s), warn: (s) => lines.push(s), error: (s) => lines.push('ERROR ' + s), debug() {} };
    const dataDir = o.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'bm3-blind-'));
    const side = blindspot.start({ app, log, settings, signals: car.signals, spec: { id: 'bishal_m3' }, dataDir, onPanic: (fn) => panics.push(fn) },
        { net, bootFile: o.bootFile || path.join(dataDir, 'no-boot-id') });
    return current = { car, net, app, settings, side, lines, dataDir, panic: (on) => panics.forEach((fn) => fn(on, 'test')), done: () => side.stop() };
}
const BACK = (v) => v && v.application === 'OFF' && v.perspective === 0;
const LEFT = (v) => v && v.application === 'DR_ACTIVE' && v.perspective === 3;

(async () => {
    /* ---------- the decision alone ---------- */
    {
        const d = createDecider(cfg);
        ok(d.test('left', 0, { stage: 'P', speed: undefined }) === null, 'decide: no test without a speed from the car (unknown is not standing still)');
        ok(d.test('left', 0, { stage: 'P', speed: 8 }) === null && d.test('left', 0, { stage: 'R', speed: 0 }) === null && d.test('left', 0, { stage: undefined, speed: 0 }) === null,
            'decide: no test moving, in R, or before the gear is known');
        ok(d.test('left', 0, { stage: 'P', speed: 0, turn: 'both' }) === null, 'decide: no test with the hazard lights on');
        ok(d.test('left', 0, { stage: 'P', speed: 0 }) === 'left' && d.step({ active: false, stage: 'P', speed: 0 }, 1).side === 'left', 'decide: standing still in P: the test shows');
        ok(d.step({ active: false, stage: 'P', speed: 0, turn: 'both' }, 2).side === null && d.step({ active: false, stage: 'P', speed: 0 }, 3).side === null,
            'decide: the hazard lights end the test');
        d.test('right', 3, { stage: 'P', speed: 0 });
        ok(d.step({ active: false, stage: 'P' }, 4).side === null, 'decide: the speed gone: the test ends');
        ok(d.test('left', 4, { stage: 'P', speed: 1 }) === null && d.test('left', 4, { stage: 'P', speed: 0.015625 }) === null,
            'decide: no test at any speed but 0 (1 km/h, one step of the car\'s scale)');
        d.test('left', 4, { stage: 'P', speed: 0 });
        ok(d.step({ active: false, stage: 'P', speed: 0.5 }, 5).side === null, 'decide: any speed but 0 ends the test, not only 5 km/h');
        ok(d.step({ active: true, stage: 'D', speed: 50, turn: 'both' }, 5).why === 'hazard' && d.step({ active: true, stage: 'D', speed: 50, turn: 'left' }, 6).side === 'left',
            'decide: upstream in D: hazards nothing, the turn signal its side');
        const d2 = createDecider(cfg);
        d2.step({ active: true, stage: 'D', speed: 0 }, 0);
        d2.test('left', 0, { stage: 'D', speed: 0 });
        ok(d2.step({ active: true, stage: 'D', speed: 0 }, 1).side === 'left' && d2.step({ active: false, stage: 'D', speed: 0 }, 2).side === null,
            'decide: switched off while a test runs: the test ends with it');
    }

    /* ---------- defaults: asleep ---------- */
    {
        const r = rig({});
        await wait(300);
        ok(Object.keys(r.car.h).length === 0 && r.net.conns.length === 0 && r.car.calls.length === 0 && /switched off, asleep/.test(r.lines.join('\n')),
            'default (active missing): no signal watched, no socket opened, nothing asked');
        r.settings.set('active', 'yes');
        await wait(100);
        ok(Object.keys(r.car.h).length === 0, 'active anything but true: still asleep');
        const m = r.side.model();
        ok(m.awake && m.active === false && m.now.side === null && typeof m.act.test === 'function' && typeof m.act.step === 'function' && typeof m.act.reset === 'function',
            'model(): the upstream model with act.test/step/reset, and it wakes the controller');
        ['now', 'turn', 'turnSeen', 'speed', 'stage', 'active', 'cam', 'program', 'state', 'view', 'mirror', 'own', 'cfg'].forEach((k) => assert(k in m, 'model has ' + k));
        await until(() => r.net.conns.length === 1 && r.side.model().program, 1000, 'program');
        ok(r.car.h[ICAM] && r.car.h[XVIEW] && r.car.h[LIGHT] && r.net.lines[0].op === 'hello' && r.net.lines[0].app === 'bishal_m3',
            'awake: read-only watches and the video program socket (hello as bishal_m3)');
        await wait(500);
        ok(r.car.calls.length === 0, 'awake but switched off: the camera unit is not asked or attached');
        r.done();
    }

    /* ---------- the stationary test ---------- */
    {
        const r = rig({});
        const m = r.side.model();
        await until(() => r.side.model().program, 1000, 'program');
        ok(m.act.test('left') === null, 'test refused: no speed or gear from the car yet');
        r.car.gear('P'); r.car.kmh(12);
        ok(r.side.model().act.test('left') === null, 'test refused: 12 km/h');
        r.car.kmh(1);
        ok(r.side.model().act.test('left') === null, 'test refused: 1 km/h');
        r.car.gear('R'); r.car.kmh(0);
        ok(r.side.model().act.test('left') === null, 'test refused: in R');
        r.car.gear('P');
        ok(r.side.model().act.test('up') === null, 'test refused: not a side');
        ok(r.side.model().act.test('left') === 'left', 'test taken: standing still in P');
        r.car.gear('D');
        r.car.h[LATERAL].lateralCollisionAvoidanceQualifiers({ statusLaneChangeWarning: { statusLaneChangeWarningLeft: 1 } });
        assert.deepStrictEqual(r.side.model().laneAlert, { side: null, reports: 1, matches: 0 }, 'manual test in D is not a turn');
        await until(() => LEFT(r.car.lastView()), 3000, 'left asked');
        ok(r.car.calls[0][0] === 'clientAttach' && r.car.lastView().mode === 'MODE_MOSAIK', 'test: attached, the left camera asked (DR_ACTIVE, perspective 3)');
        await until(() => r.net.last() && r.net.last().op === 'show' && r.side.model().cam.phase === 'on', 1500, 'show');
        ok(r.net.last().camera === 'left' && r.net.last().lease === cfg.leaseMs && r.side.model().cam.phase === 'on', 'test: the program shows the left camera on a lease');
        const box = r.net.last().box;
        ok(box.x === 0 && box.y === 0 && box.w === cfg.map.w && box.h === cfg.map.h, 'test: the box is the whole map area (' + box.w + 'x' + box.h + ')');
        r.car.kmh(1);
        // (no wait: hidden by the speed's own report, not by the next 200 ms tick)
        ok(r.net.last().op === 'hide' && r.side.model().now.why === 'off', 'test: 1 km/h ends it at once, hidden in the same report');
        await until(() => BACK(r.car.lastView()), 1500, 'moving release');
        ok(r.net.last().op === 'hide', 'test: moving off: the camera given back');
        r.car.kmh(0);
        ok(r.side.model().act.test('left') === 'left', 'test taken again at 0 km/h');
        await until(() => r.net.last().op === 'show' && LEFT(r.car.lastView()), 3000, 'show again');
        r.car.noSpeed();
        ok(r.net.last().op === 'hide' && r.side.model().speed === undefined, 'test: the car sending "speed not known" ends it at once');
        ok(r.side.model().act.test('left') === null, 'test refused: speed not known');
        await until(() => BACK(r.car.lastView()), 1500, 'unknown release');
        r.car.kmh(0);
        r.side.model().act.test('right');
        await until(() => r.car.lastView().perspective === 4, 3000, 'right');
        ok(r.side.model().act.test('right') === null, 'test: the same side again switches it off');
        await until(() => BACK(r.car.lastView()), 1500, 'toggle release');
        ok(r.net.last().op === 'hide', 'test off: hidden, given back');
        r.done();
    }

    /* ---------- switched on: the turn signal in D, and every release ---------- */
    {
        const r = rig({ active: true, hold: '0' });
        await until(() => r.car.h[INFO] && r.side.model().program, 1000, 'awake');
        ok(r.side.model().awake, 'active true: awake at start');
        r.car.gear('D'); r.car.kmh(40); r.car.turn(7);
        await until(() => LEFT(r.car.lastView()), 3000, 'turn left');
        await until(() => r.net.last() && r.net.last().op === 'show' && r.net.last().camera === 'left', 1000, 'show turn');
        ok(r.side.model().now.why === 'turn', 'D, turn signal left: the left camera on the cluster');
        const asks = r.car.views().length;
        r.car.turn(1);
        await until(() => BACK(r.car.lastView()), 1000, 'hazard release');
        ok(r.net.last().op === 'hide' && r.side.model().now.why === 'hazard' && r.car.views().length === asks + 1, 'hazard lights: hidden and given back at once (not kept 60 s)');

        const again = async (what) => { r.car.turn(7); await until(() => LEFT(r.car.lastView()), 3000, what); };
        await again('turn 2');
        r.car.gear('R');
        await until(() => BACK(r.car.lastView()), 1000, 'reverse release');
        ok(r.side.model().now.why === 'reverse' && r.net.last().op === 'hide', 'R: given back at once');
        r.car.gear('D');
        await again('turn 3');
        r.panic(true);
        await until(() => BACK(r.car.lastView()), 1000, 'stop all');
        const k = r.car.views().length;
        await wait(400);
        ok(r.side.model().blocked === 'stop' && r.side.model().now.why === 'stop' && r.car.views().length === k && r.net.last().op === 'hide',
            'Stop all: given back, nothing asked while it is on (signal still on)');
        ok(r.side.model().act.test('left') === null, 'Stop all: no test either');
        r.panic(false);
        await until(() => LEFT(r.car.lastView()), 1500, 'resume');
        ok(r.car.ways().every((w) => w === 'changeState'), 'Stop all ended: asked again at once over ICAM2Proxy (re-attached, not 10 s later)');
        r.side.quiet(true);
        await until(() => BACK(r.car.lastView()), 1000, 'quiet');
        ok(r.side.model().now.why === 'quiet', 'quiet(true): given back at once');
        r.side.quiet(false);
        await until(() => LEFT(r.car.lastView()), 3000, 'unquiet');
        r.settings.set('active', false);
        await until(() => BACK(r.car.lastView()), 1000, 'off');
        ok(r.side.model().now.why === 'off', 'switched off while showing: given back at once');
        r.settings.set('active', true);
        await until(() => LEFT(r.car.lastView()), 3000, 'on again');
        r.car.bmw('RFK');
        await wait(400);
        ok(r.car.lastView().application === 'DR_ACTIVE' && r.side.model().cam.phase === 'parking', 'a parking view on: never asked over (left to BMW)');
        r.car.bmw('OFF');
        await until(() => LEFT(r.car.lastView()) && r.car.st.application === 'DR_ACTIVE', 3000, 'after parking');

        // the kit's shutdown: hidden, given back and the client let go at once
        const before = r.car.calls.length, changes = [];
        r.side.onChange(() => changes.push(1));
        r.app.emit('shutdown');
        await wait(50);
        const tail = r.car.calls.slice(before).map((x) => x[0]);
        ok(r.net.last().op === 'hide' && r.net.conns[0].dead && BACK(r.car.lastView()) && tail.indexOf('clientDetach') >= 0, 'shutdown: hidden, socket closed, given back, client detached');
        const k2 = r.car.calls.length;
        r.car.turn(8);
        await wait(400);
        ok(r.car.calls.length === k2, 'after shutdown: nothing asked any more');
    }

    /* ---------- released while the camera unit has not yet reported the view just asked for ---------- */
    {
        const r = rig({ active: true, hold: '0' });
        await until(() => r.car.h[INFO] && r.side.model().program, 1000, 'awake');
        r.car.lag = 300;
        r.car.gear('D'); r.car.kmh(40); r.car.turn(7);
        await until(() => r.car.views().length === 1, 3000, 'asked');
        r.car.turn(1);
        await until(() => BACK(r.car.lastView()), 2000, 'late release');
        ok(r.side.model().now.why === 'hazard', 'hazard lights while the asked view is not reported yet: that view still given back');
        r.done();
    }

    /* ---------- Stop all while the camera unit reports 1.55 s late: given back before the client is let go ---------- */
    {
        const r = rig({ active: true, hold: '0' });
        await until(() => r.car.h[INFO] && r.side.model().program, 1000, 'awake');
        r.car.lag = 1550;
        r.car.gear('D'); r.car.turn(7);
        await until(() => LEFT(r.car.lastView()), 3000, 'asked');
        r.panic(true);
        await until(() => r.car.calls.some((x) => x[0] === 'clientDetach'), 6000, 'detached');
        const names = r.car.calls.map((x) => x[0]), back = r.car.views().map(BACK).lastIndexOf(true);
        ok(back > 0 && names.lastIndexOf('changeState') < names.indexOf('clientDetach'), 'Stop all before the asked view is reported: asked back first, then let go');
        await wait(1700);
        ok(BACK(r.car.told), 'Stop all, late report: the camera unit ends on the state from before (not left on DR_ACTIVE)');
        r.done();
    }
    {
        const r = rig({ active: true, hold: '0' });
        await until(() => r.car.h[INFO] && r.side.model().program, 1000, 'awake');
        r.car.gear('D'); r.car.turn(7);
        await until(() => LEFT(r.car.lastView()) && r.side.model().cam.phase === 'on', 3000, 'left on');
        const k = r.car.views().length;
        r.car.st = r.car.told = { application: 'DR_ACTIVE', mode: 0, perspective: 4 };
        r.car.h[ICAM].currentState(r.car.st);
        r.panic(true);
        await wait(600);
        ok(r.car.views().length === k, 'Stop all over another app\'s view: nothing asked back over it');
        r.done();
    }

    /* ---------- an unknown gear (255) forgets D ---------- */
    {
        const r = rig({ active: true, hold: '0' });
        await until(() => r.car.h[INFO] && r.side.model().program, 1000, 'awake');
        r.car.gear('D'); r.car.kmh(40); r.car.turn(7);
        await until(() => LEFT(r.car.lastView()), 3000, 'turn left');
        r.car.gear(255);
        ok(r.side.model().stage === undefined && r.side.model().now.why === 'gear', 'gear 255 after D: not known, the turn signal shows nothing');
        await until(() => BACK(r.car.lastView()), 1000, 'gear release');
        r.car.turn(0); r.car.gear('D'); r.car.kmh(0);
        ok(r.side.model().act.test('left') === 'left', 'test taken in D at 0 km/h');
        r.car.gear(255);
        ok(r.side.model().now.side === null && r.side.model().act.test('left') === null, 'gear 255: the test ends and is refused');
        r.done();
    }
    /* ---------- the same through DataPowerTrain2: selection 5 (D), then 255 ---------- */
    {
        const r = rig({ active: true, hold: '0' });
        await until(() => r.car.h[INFO] && r.side.model().program, 1000, 'awake');
        r.car.sel(5); r.car.kmh(40); r.car.turn(7);
        ok(r.side.model().stage === 'D', 'selection 5: D');
        await until(() => LEFT(r.car.lastView()), 3000, 'turn left (selection)');
        r.car.sel(255);
        ok(r.side.model().stage === undefined && r.side.model().now.why === 'gear', 'selection 255 after D: not known, the turn signal shows nothing');
        await until(() => BACK(r.car.lastView()), 1000, 'gear release (selection)');
        r.car.turn(0); r.car.sel(5); r.car.kmh(0);
        ok(r.side.model().act.test('left') === 'left', 'test taken in selection D at 0 km/h');
        r.car.sel(255);
        ok(r.side.model().now.side === null && r.side.model().act.test('left') === null, 'selection 255: the test ends and is refused');
        r.car.sel(5); r.car.h[INFO].DataPowerTrain2({});
        ok(r.side.model().stage === 'D', 'an event without the selection field keeps D');
        r.done();
    }

    /* ---------- switched off while a test runs ---------- */
    {
        const r = rig({ active: true });
        await until(() => r.car.h[INFO] && r.side.model().program, 1000, 'awake');
        r.car.gear('D'); r.car.kmh(0);
        ok(r.side.model().act.test('left') === 'left', 'test taken, switched on, in D at 0 km/h');
        r.settings.set('active', false);
        ok(r.side.status().show.side === null && r.side.status().show.why === 'off', 'switched off during the test: the test ends at once');
        r.done();
    }

    /* ---------- Driver profiles: asleep, but an incoming profile with it on wakes it ---------- */
    {
        const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm3-blind-'));
        fs.writeFileSync(path.join(dataDir, 'blind-drivers.json'), JSON.stringify({ last: 'a', on: { a: false, b: true } }));
        const r = rig({ drivers: 'own', active: false }, { dataDir });
        ok(r.car.h[SESSION] && !r.car.h[LIGHT] && !r.car.h[ICAM] && r.net.conns.length === 0, 'Driver profiles, switched off: only the signed-in profile watched');
        r.car.h[SESSION].currentUserAccountReference('b');
        await until(() => r.car.h[LIGHT], 1000, 'woken by profile');
        ok(r.settings.get('active') === true && r.side.model().awake, 'a profile with it on signs in: switched on and awake');
        r.done();
    }

    /* ---------- read-only lane warnings, even with the camera off and video unavailable ---------- */
    {
        const r = rig({}, { up: false });
        const read = () => r.side.model().laneWarning;
        const is = (left, right) => { const v = read(); return v.left === left && v.right === right; };
        ok(is('unknown', 'unknown'), 'lane warning: unknown until the car reports');
        assert(r.car.h[LATERAL], 'lane warning subscription is registered');
        const receive = r.car.h[LATERAL].lateralCollisionAvoidanceQualifiers;
        const send = (l, r) => receive({ statusLaneChangeWarning: { statusLaneChangeWarningLeft: l, statusLaneChangeWarningRight: r } });
        const updates = [];
        r.side.onChange(() => updates.push(read()));
        const alert = () => r.side.model().laneAlert;
        const expectAlert = (side, reports, matches) => assert.deepStrictEqual(alert(), { side, reports, matches });
        expectAlert(null, 0, 0);
        r.car.turn(7);
        send(0, 1);
        expectAlert(null, 2, 0);
        r.car.gear('D');
        expectAlert(null, 2, 0);
        r.car.turn(8);
        expectAlert('right', 2, 1);
        send(0, 1); send(undefined, 3);
        expectAlert('right', 5, 1);
        r.car.turn(1);
        expectAlert(null, 5, 1);
        r.car.turn(7);
        send(1, 0);
        expectAlert('left', 7, 2);
        r.car.turn(0);
        expectAlert(null, 7, 2);
        r.car.turn(7);
        r.panic(true);
        send(1, 255);
        expectAlert(null, 8, 3);
        r.settings.set('demo', 'on');
        r.panic(false);
        expectAlert(null, 8, 3);
        r.settings.set('demo', 'off');
        expectAlert('left', 8, 4);
        r.car.gear('R');
        expectAlert(null, 8, 4);
        send(1, 3);
        ok(is('warning', 'acute'), 'lane warning: left 1 warns, right 3 is acute');
        await until(() => updates.some((v) => v.right === 'acute'), 500, 'lane warning change');
        send(2, 0);
        ok(is('acute', 'inactive'), 'lane warning: 2 is acute and explicit 0 is inactive');
        send('WARNING_LEFT', 'ACUTE_WARNING_RIGHT');
        ok(is('warning', 'acute'), 'lane warning: named enums retain side and severity');
        send('WARNING_RIGHT', 255);
        ok(is('unknown', 'unknown'), 'lane warning: wrong-side enum and unsupported code are unknown');
        send(undefined, 1);
        ok(is('unknown', 'warning'), 'lane warning: a missing side does not erase the other side');
        receive({ qualifierLaneChangeWarning: 9 });
        ok(is('unknown', 'unknown'), 'lane warning: availability alone is not a side report');
        send(1, 2); receive({ statusLaneChangeWarning: 'malformed' });
        ok(is('unknown', 'unknown'), 'lane warning: malformed payload invalidates the prior report');
        r.car.gear('D');
        r.settings.set('hold', '5');
        r.settings.set('active', true);
        send(1, 2);
        expectAlert('left', 19, 5);
        r.car.turn(0);
        assert.strictEqual(r.side.model().now.why, 'hold');
        expectAlert(null, 19, 5);
        r.car.turn(7);
        expectAlert('left', 19, 6);
        r.settings.set('active', false);
        await until(() => updates[updates.length - 1].right === 'acute', 500, 'fresh lane warning');
        await until(() => updates[updates.length - 1].right === 'unknown', 3000, 'stale lane warning notification');
        ok(is('unknown', 'unknown') && r.car.calls.length === 0 && !r.side.model().program && r.side.model().now.side === null,
            'lane warning: silence expires both sides, with no camera calls or show decision');
        expectAlert(null, 19, 6);
        send(1, 2);
        expectAlert('left', 21, 7);
        r.app.emit('shutdown');
        send(2, 3);
        expectAlert(null, 21, 7);
        ok(is('unknown', 'unknown'), 'lane warning: shutdown clears data and ignores late reports');
    }

    /* ---------- missing capabilities ---------- */
    {
        const r = rig({ active: true }, { up: false });
        await until(() => r.car.h[INFO], 1000, 'awake');
        r.car.gear('D'); r.car.kmh(30); r.car.turn(7);
        await wait(600);
        ok(r.car.calls.length === 0 && r.side.model().program === false, 'no video program: the camera unit is left alone');
        ok(r.side.model().act.test('left') === null, 'no video program: no test');
        r.done();
    }
    {
        const lines = [];
        const signals = { watch: (iface) => Promise.resolve({ iface, available: false, proxy: null, error: 'no SOME/IP config for ' + iface }), call: () => Promise.reject(new Error('none')) };
        const side = blindspot.start({ app: new EventEmitter(), log: { info: (s) => lines.push(s), warn: (s) => lines.push(s), error: (s) => lines.push('ERROR ' + s) },
            settings: fakeSettings({ active: true }), signals, spec: { id: 'bishal_m3' }, dataDir: null }, { net: fakeNet() });
        await wait(600);
        const m = side.model();
        ok(m.cam.phase === 'idle' && m.stage === undefined && m.laneWarning.left === 'unknown' && m.laneWarning.right === 'unknown' && !lines.some((l) => /^ERROR/.test(l)), 'no services in the manifest: nothing asked, no error thrown');
        side.stop();
    }

    /* ---------- a client left over from a crash: let go at the next start, though switched off ---------- */
    {
        const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm3-blind-'));
        fs.writeFileSync(path.join(dataDir, 'boot'), 'b1');
        fs.writeFileSync(path.join(dataDir, 'blind-camera.json'), JSON.stringify({ boot: 'b1', way: 'icam', mine: [3], cookie: 5 }));
        const r = rig({}, { dataDir, bootFile: path.join(dataDir, 'boot') });
        r.car.st = { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: 3 };
        await until(() => r.car.calls.some((x) => x[0] === 'clientDetach' && x[1].cookie === 5), 3000, 'crash leftover');
        await wait(400);
        ok(r.side.model().active === false && !r.car.calls.some((x) => x[0] === 'clientAttach' || x[0] === 'changeState'),
            'crash leftover of this app: woken, its old client let go, nothing new attached or asked while switched off');
        r.done();
    }

    /* ---------- main.js's background entry: seat lights and Blind Spot ---------- */
    {
        let impl = null;
        stubs['./kit/mgu'] = { run(a) { impl = a; } };
        stubs['./cluster-intro'] = { start() {}, replay() {} };
        stubs['./cluster_widget'] = { start() {} };
        delete require.cache[path.join(APP, 'main.js')];
        require(path.join(APP, 'main.js'));
        delete stubs['./kit/mgu']; delete stubs['./cluster-intro']; delete stubs['./cluster_widget'];
        const car = fakeCar(), app = new EventEmitter(), lines = [];
        const bgr = await impl.background({ app, log: { info: (s) => lines.push(s), warn: (s) => lines.push(s), error: (s) => lines.push('ERROR ' + s), debug() {} },
            settings: fakeSettings({ seatLights: false, demo: 'auto' }), signals: car.signals, spec: { id: 'bishal_m3' }, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'bm3-blind-')), onPanic() {} });
        const side = bgr && (bgr.side || bgr.blind);
        ok(bgr.seat && side && typeof side.model === 'function', 'main.js background: seat lights and the Blind Spot controller both started');
        ok(Object.keys(car.h).length === 0 && /blind spot: switched off, asleep/.test(lines.join('\n')), 'main.js background, defaults: Blind Spot asleep, nothing watched');
        side.stop(); bgr.seat.stop();
    }

    /* ---------- what the app asks fits the native program and the manifest ---------- */
    {
        const unit = fs.readFileSync(path.join(ROOT, 'native', 'szs-sidecam', 'package-id8', 'szs-sidecam-id8.service'), 'utf8');
        const m = /^ExecStart=.*--map (\d+)x(\d+)/m.exec(unit), mw = m && +m[1], mh = m && +m[2];
        ok(mw === cfg.map.w && mh === cfg.map.h, 'map: blindconfig ' + cfg.map.w + 'x' + cfg.map.h + ' is the iDrive 8 unit\'s --map ' + mw + 'x' + mh);
        // iDrive 8's map target (cluster-render's hello), and a video layer: at most 1920x720, width a multiple of 4
        ok(cfg.map.w <= 874 && cfg.map.h <= 749 && cfg.map.w <= 1920 && cfg.map.h <= 720 && cfg.map.w % 4 === 0 && cfg.map.h % 2 === 0 && cfg.map.w >= 64 && cfg.map.h >= 64,
            'map: within the 874x749 target and the native limits (as parse_ask holds it, nothing rounded off)');
        const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
        const build = fs.readFileSync(path.join(ROOT, 'kit', 'tools', 'build.py'), 'utf8');
        const gaps = [];
        Object.keys(used).forEach((iface) => {
            if (build.indexOf('"' + iface + '": "*"') >= 0) return;          // a platform proxy: all of it
            const s = spec.signals[iface];
            if (!s) { gaps.push(iface); return; }
            Object.keys(used[iface]).forEach((k) => { if (!(k in s) && (s._methods || []).indexOf(k) < 0) gaps.push(iface + '.' + k); });
        });
        ok(Object.keys(used).length >= 5 && !gaps.length, 'app.json declares every interface, field and method used (' + Object.keys(used).length + ' interfaces)' + (gaps.length ? '; missing ' + gaps.join(', ') : ''));
        ['de.bmw.body.Light', INFO, 'de.bmw.infotainment.video.cameraproxy.ICAM2Proxy', 'de.bmw.dass.XView3D'].forEach((i) => assert(spec.signals[i]._optional, i + ' is _optional'));
        ok(spec.signals[LATERAL]._optional && spec.signals[LATERAL].lateralCollisionAvoidanceQualifiers === 's', 'app.json: lane warning interface is optional and subscription-only');
        ok(/"r/.test(JSON.stringify(spec.signals[V2].statusCarSpeed2)) && spec.signals[ICAM].currentState === 'rs' && spec.signals[XVIEW].CurrentState === 'rs',
            'app.json: speed and both camera states readable and notified; the camera interfaces optional');
    }

    console.log('bishal_m3 blind spot: ' + n + ' checks pass');
    process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
