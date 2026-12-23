'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const ambient = require('../../apps/bishal_m3/ambient');
const kit = require('../runtime/signals');
const LIGHT = 'de.bmw.body.interiorillumination.AmbientLight';
const VEHICLE = 'de.bmw.infotainment.vehicle.Vehicle2';
const PROFILE = 'currentInteriorLightProfile', ACTIVE = 'ambientLightActive', SPEED = 'statusCarSpeed2';
const drain = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };
let time = 0;
const profile = n => ({ currentLightProfileId: 'COLOUR' + n });

async function car(saved) {
    const writes = [], app = new EventEmitter(), changed = [], warnings = [];
    let panic, timer, echo = true, respond, fail = false;
    const values = Object.assign({ ambientLow: 0, ambientMid: 0, ambientHigh: 0, demo: 'auto' }, saved);
    const settings = {
        get: k => values[k], set(k, v) { values[k] = v; changed.forEach(fn => fn(k, v)); }, onChange: fn => changed.push(fn),
    };
    function proxy(initial) {
        const handlers = {};
        let availability;
        return {
            subscribe: ({ name, onReceive }) => { handlers[name] = onReceive; },
            subscribeToAvailability: fn => { availability = fn; fn(true); },
            getValue: key => key in initial ? Promise.resolve(initial[key]) : Promise.reject(new Error('no getter reply')),
            offer: up => availability(up),
            send(key, v) { assert(handlers[key], key + ' has a real subscription'); handlers[key](v); },
        };
    }
    const light = proxy({ [ACTIVE]: true, [PROFILE]: profile(1) });
    const vehicle = proxy({});
    light.setValue = (key, value) => {
        assert.strictEqual(key, PROFILE);
        assert.deepStrictEqual(Object.keys(value), ['currentLightProfileId']);
        writes.push([time, value.currentLightProfileId]);
        if (fail) return Promise.reject(new Error('setter refused'));
        if (echo) light.send(key, value);
        return respond ? respond() : Promise.resolve();
    };
    const signals = Object.assign({}, kit, { proxy: async (iface, instance) => {
        assert.strictEqual(instance, '1');
        assert([LIGHT, VEHICLE].includes(iface));
        return iface === LIGHT ? light : vehicle;
    } });
    const realInterval = global.setInterval, realClear = global.clearInterval;
    const token = { unref() {} };
    global.setInterval = fn => { timer = fn; return token; };
    const bg = { app, settings, signals, log: { warn: e => warnings.push(e) }, onPanic(fn) { panic = fn; } };
    let ctl;
    try { ctl = ambient.start(bg); } finally { global.setInterval = realInterval; }
    await drain();
    const emitSpeed = mph => vehicle.send(SPEED, { speedVehicleCentreOfGravity: Math.round(mph * 1.609344 * 64) });
    const colour = n => light.send(PROFILE, profile(n));
    return {
        ctl, settings, values, writes, warnings, light, vehicle, emitSpeed, colour, panic,
        tick: async (ms, mph) => { time += ms; if (mph !== undefined) emitSpeed(mph); if (timer) timer(); await drain(); },
        noEcho: () => { echo = false; }, hold: fn => { respond = fn; }, fail: () => { fail = true; },
        stop() {
            global.clearInterval = t => { if (t === token) timer = null; else realClear(t); };
            try { app.emit('shutdown'); } finally { global.clearInterval = realClear; }
        },
    };
}

async function run() {
    const c = await car({ ambientLow: 5, ambientMid: 6, ambientHigh: 7 });
    const a = c.ctl;
    assert.strictEqual(a.model().enabled, false);
    assert.strictEqual(a.capture(0), false, 'missing speed cannot capture');
    c.emitSpeed(1);
    assert.strictEqual(a.capture(0), false, 'moving cannot capture');
    c.emitSpeed(0);
    c.vehicle.send(SPEED, { speedVehicleCentreOfGravity: 65535 });
    assert.strictEqual(a.capture(0), false, 'invalid speed clears a previous stationary report');
    c.emitSpeed(0);
    assert.strictEqual(a.toggle(), false, 'numeric settings alone cannot authorise a write');
    c.light.send(ACTIVE, false);
    assert.strictEqual(a.capture(0), false, 'inactive lighting cannot capture');
    c.light.send(ACTIVE, true);
    [5, 6, 7].forEach((n, i) => { c.colour(n); assert.strictEqual(a.capture(i), true); });
    c.colour(1);
    assert.strictEqual(a.model().canEnable, true, 'valid stationary report permits arming');
    c.vehicle.send(SPEED, 0);
    assert.strictEqual(a.capture(0), false, 'scalar zero revokes capture eligibility');
    assert.strictEqual(a.toggle(), false, 'scalar zero revokes arming eligibility');
    c.emitSpeed(0);
    await c.tick(2500);
    assert.strictEqual(a.toggle(), false, 'stale stationary speed cannot arm');
    c.emitSpeed(0);
    assert.strictEqual(a.toggle(), true);
    assert.strictEqual(a.capture(0), false);
    await c.tick(1999, 0);
    assert.deepStrictEqual(c.writes, [], 'dwell does not write early');
    await c.tick(1, 0);
    assert.deepStrictEqual(c.writes.map(w => w[1]), ['COLOUR5']);
    await c.tick(2000, 31);
    await c.tick(2000, 31);
    await c.tick(1000, 31);
    assert.strictEqual(c.writes.length, 1, '31 mph stays low due to hysteresis');
    await c.tick(1, 33);
    await c.tick(2000, 33);
    assert.strictEqual(a.model().band, 1);
    assert(Math.abs(a.model().mph - 33) < 0.01);
    await c.tick(2000, 65);
    await c.tick(2000, 65);
    assert.strictEqual(c.writes.length, 2, 'dwell complete but rate limit still applies');
    await c.tick(1000, 65);
    assert.deepStrictEqual(c.writes.map(w => w[1]), ['COLOUR5', 'COLOUR6', 'COLOUR7']);
    c.colour(9);
    assert.strictEqual(a.model().enabled, false, 'manual override immediately disarms');
    c.panic(true);
    await c.tick(6000, 0);
    assert.strictEqual(c.writes.length, 3, 'manual override is never restored over');
    c.stop();

    const handoff = await car(c.values);
    handoff.emitSpeed(0);
    handoff.ctl.toggle();
    await handoff.tick(2000, 0);
    assert.strictEqual(handoff.ctl.model().handingBack, false, 'still enabled');
    handoff.ctl.toggle();
    assert.strictEqual(handoff.ctl.model().handingBack, true, 'restore waiting for the write gap');
    let finishRestore;
    handoff.hold(() => new Promise(resolve => { finishRestore = resolve; }));
    await handoff.tick(5000);
    assert.strictEqual(handoff.ctl.model().profile, 1);
    assert.strictEqual(handoff.ctl.model().handingBack, true, 'restore echoed but setter still in flight');
    finishRestore();
    await drain();
    assert.strictEqual(handoff.ctl.model().handingBack, false, 'handoff complete');
    handoff.stop();

    const d = await car(c.values);
    assert.strictEqual(d.ctl.model().enabled, false, 'captures persist but arm does not');
    d.emitSpeed(0);
    d.ctl.toggle();
    await d.tick(2000, 0);
    d.panic(true);
    assert.strictEqual(d.ctl.model().enabled, false);
    await d.tick(4999);
    assert.strictEqual(d.writes.length, 1);
    await d.tick(1);
    assert.deepStrictEqual(d.writes.map(w => w[1]), ['COLOUR5', 'COLOUR1']);
    d.panic(false);
    assert.strictEqual(d.ctl.model().enabled, false);
    d.stop();

    const e = await car(c.values);
    e.emitSpeed(0);
    e.ctl.toggle();
    let release;
    const blocker = kit.call({ callMethod: () => new Promise(resolve => { release = resolve; }) }, 'block');
    await drain();
    await e.tick(2000, 0);
    await e.tick(2500);
    release();
    await blocker;
    await drain();
    assert.deepStrictEqual(e.writes, [], 'speed aged out while the setter waited in the native queue');
    e.settings.set('demo', 'on');
    e.emitSpeed(0);
    assert.strictEqual(e.ctl.model().mph, null);
    e.settings.set('demo', 'auto');
    assert.strictEqual(e.ctl.toggle(), false, 'speed received during demo is not reused');
    e.stop();

    const f = await car(c.values);
    f.noEcho();
    f.emitSpeed(0);
    f.ctl.toggle();
    await f.tick(2000, 0);
    await f.tick(1800, 0);
    assert.strictEqual(f.ctl.model().enabled, false, 'no acknowledgement: no retries');
    await f.tick(9000, 0);
    assert.strictEqual(f.writes.length, 1);
    f.stop();

    const g = await car(c.values);
    let resolveWrite;
    g.hold(() => new Promise(resolve => { resolveWrite = resolve; }));
    g.emitSpeed(0);
    g.ctl.toggle();
    await g.tick(2000, 0);
    await g.tick(2000, 65);
    await g.tick(2000, 65);
    await g.tick(2000, 65);
    assert.strictEqual(g.writes.length, 1, 'echo alone does not release the in-flight setter');
    g.hold(null);
    resolveWrite();
    await drain();
    assert.deepStrictEqual(g.writes.map(w => w[1]), ['COLOUR5', 'COLOUR7']);
    await g.tick(5000);
    g.stop();
    await drain();
    assert.deepStrictEqual(g.writes.map(w => w[1]), ['COLOUR5', 'COLOUR7', 'COLOUR1'], 'shutdown requests eligible restore');

    const h = await car(c.values);
    const updates = [];
    h.ctl.onChange(m => updates.push(m));
    h.emitSpeed(0);
    h.ctl.toggle();
    await h.tick(2000, 0);
    h.light.offer(false);
    await drain();
    assert.strictEqual(h.ctl.model().profile, null);
    assert.strictEqual(h.ctl.model().enabled, false);
    h.light.offer(true);
    await h.tick(5000, 0);
    assert.strictEqual(h.writes.length, 1, 'new offer never resumes automation');
    assert(updates.some(m => m.profile === null && !m.enabled));
    h.stop();

    const i = await car(c.values);
    i.fail();
    i.emitSpeed(0);
    i.ctl.toggle();
    await i.tick(2000, 0);
    assert.strictEqual(i.ctl.model().enabled, false);
    assert(i.warnings.some(w => /setter refused/.test(w)));
    await i.tick(5000, 0);
    assert.strictEqual(i.writes.length, 1, 'a refused write never retries');
    i.stop();
    console.log('M3 ambient: capture, dwell, hysteresis, guarded native queue, handoff and lifecycle passed');
}

const hrtime = process.hrtime;
process.hrtime = () => [Math.floor(time / 1000), time % 1000 * 1e6];
run().then(() => { process.hrtime = hrtime; }, e => { process.hrtime = hrtime; console.error(e.stack); process.exitCode = 1; });
