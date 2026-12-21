'use strict';
/**
 * seat_light.js - Seat lights: keeps the seat (headrest) logos lit by holding the body controller's lamp output on.
 * Adapted from grabandrey/idrive-apps packages/seatlights seat_light.js (MIT, Copyright (c) 2026 Andrei Grab; see
 * NOTICE). Upstream found output 45 on a G87 M2; on a G80 the output and record layout are NOT verified, so here:
 *
 *   - nothing is sent until the owner confirmed one record layout for this car (setup({ layout })): no layout
 *     sweep, and a layout the BDC refuses (bad length, out of range, not supported, security) gives up at once;
 *   - the first hold of each run is read back: output 45 must light and no other output may switch on, else it is
 *     handed back and the switch goes OFF;
 *   - refused while driving (conditions not correct): asked again once the car stands, or after 30 s, never every
 *     2 s against the BDC's own restriction;
 *   - fail safe: no hold while the vehicle state is unknown, with demo data, during Stop all, or without the link.
 *
 * The hold (upstream's, as proven on the G87): 10 03, then 2F <ctl> <record, on> again every REFRESH_MS, which
 * renews the hold and the session before the BDC ends either; handed back with 2F <ctl> <record, back> and 10 01.
 * If the app dies, nothing more is sent and the BDC takes the output back by itself when the session times out.
 *
 * Handed back (the switch kept) while the car is parked (VehicleCondition 1-3) with the engine off for
 * LOCK_SETTLE_MS; held again once unlocked or the engine runs.
 *
 *   const s = new SeatLight({ uds, log });
 *   s.setup({ on, layout, demo })   s.car({ engine, locked, kmh })   s.panic(on)   s.tick()   s.stop()
 *   s.state -> { on, holding, note, warn, ... }      s.on('change'), s.on('giveup', reason)
 */
const EventEmitter = require('events');
const { STATUS_DIDS, CONTROL, FORMATS, parseLamps, hex, didKey } = require('./seat_uds');

const OUTPUT = 45;
const REFRESH_MS = 1000;
const CHECK_MS = 2000;
const SETTLE_MS = 700;
const LOCK_SETTLE_MS = 10000;
const MOVING_WAIT_MS = 30000;
const BACKOFF_MS = [2000, 5000, 10000, 30000];
// refusals that pass (busy, conditions not correct, not in this session, general reject): asked again later.
// Any other refusal means the confirmed record is wrong for this BDC: given up at once.
const PASSING = [0x10, 0x21, 0x22, 0x78, 0x7E, 0x7F];
const NRC = {
    0x10: 'general reject', 0x11: 'service not supported', 0x12: 'sub-function not supported', 0x13: 'bad length',
    0x21: 'busy', 0x22: 'conditions not correct', 0x31: 'out of range', 0x33: 'security access denied',
    0x7E: 'not supported in this session', 0x7F: 'not supported in this session',
};
const why = (r) => (!r ? 'no answer' : r[0] === 0x7F ? 'refused: ' + (NRC[r[2]] || 'NRC 0x' + hex([r[2]])) : 'answer ' + hex(r.slice(0, 4)));
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

class SeatLight extends EventEmitter {
    constructor(o) {
        super();
        this.uds = o.uds; this.log = o.log; this.now = o.now || Date.now;
        this.output = OUTPUT; this.element = OUTPUT - 1;
        this.refreshMs = o.refreshMs || REFRESH_MS;
        this.checkMs = o.checkMs || CHECK_MS;
        this.settleMs = o.settleMs === undefined ? SETTLE_MS : o.settleMs;
        this.lockSettleMs = o.lockSettleMs === undefined ? LOCK_SETTLE_MS : o.lockSettleMs;
        this.movingWaitMs = o.movingWaitMs || MOVING_WAIT_MS;
        this.on_ = false; this.layout = null; this.demo = false; this.panicked = false; this.stopped = false;
        this.engine = null; this.locked = null; this.kmh = null; this._lockedSince = null;
        this.statusDid = null; this.verified = false; this._gaveUp = null;
        this.holding = false; this._session = false; this._heldLayout = null;
        this.note = 'Off'; this.warn = false;
        this._busy = null; this._again = false; this._renewing = false;
        this._retryAt = 0; this._waits = 0; this._movingWait = false;
        this._keepalive = null; this._check = null;
        this.uds.allow(this.element, null);
    }

    get state() {
        return { on: this.on_, holding: this.holding, note: this.note, warn: this.warn, layout: this.layout, output: this.output,
            engine: this.engine, locked: this.locked, kmh: this.kmh, verified: this.verified, busy: !!this._busy };
    }

    /** The owner's settings: on (the switch), layout (confirmed record index, null: not confirmed), demo. */
    setup(c) {
        const layout = Number.isInteger(c.layout) && FORMATS[c.layout] ? c.layout : null;
        if (layout !== this.layout) {
            // handed back with the old record now (the gate still allows it), then verified again with the new one
            if (this.holding || this._session) this._release('confirmed record changed');
            this.layout = layout; this.verified = false;
            this.uds.allow(this.element, layout);
        }
        const on = !!c.on;
        if (on !== this.on_) { this.on_ = on; this._retryAt = 0; this._waits = 0; this._movingWait = false; if (on) this._gaveUp = null; }
        this.demo = !!c.demo;
        if (this.on_ && !this.stopped) this._startCheck(); else this._stopCheck();
        return this.tick();
    }

    /** The car's state: { engine: true | false | null }, { locked: true | false | null }, { kmh } */
    car(c) {
        if (c && typeof c.kmh === 'number') {
            const stopped = this.kmh !== null && this.kmh >= 3 && c.kmh < 1;
            this.kmh = c.kmh;
            if (stopped && this._movingWait) { this._movingWait = false; this._retryAt = 0; this.log.info('seat lights: the car stopped, asking again'); }
        }
        if (c && c.engine !== undefined && c.engine !== this.engine) {
            this.engine = c.engine;
            this.log.info('seat lights: engine ' + (c.engine === true ? 'running' : c.engine === false ? 'off' : 'unknown'));
        }
        if (c && c.locked !== undefined && c.locked !== this.locked) {
            this.locked = c.locked;
            this._lockedSince = c.locked === true ? this.now() : null;
            this.log.info('seat lights: car ' + (c.locked === true ? 'parked' : c.locked === false ? 'not parked' : 'state unknown'));
        }
        return this.tick();
    }

    /** Stop all (kit onPanic): handed back, nothing sent until it ends. */
    panic(on) { this.panicked = !!on; return this.tick(); }

    /** Why it must not hold now, or null. */
    blocked() {
        if (this.stopped) return 'Off: the app is stopping';
        // (why it gave up stays shown until the owner switches on again)
        if (!this.on_) return this._gaveUp || 'Off';
        if (this.layout === null) return 'Not confirmed for this car: nothing is sent';
        if (this.panicked) return 'Paused: Stop all';
        if (this.demo) return 'Paused: demo data';
        if (!this.uds.ready) return 'Paused: no diagnostic link';
        if (this.locked === null) return 'Paused: vehicle state unknown';
        if (this.locked === true && this.engine !== true) {
            // parked, engine off: a hold already on lasts LOCK_SETTLE_MS (getting out), a new one never starts
            if (!this.holding || this.now() - this._lockedSince >= this.lockSettleMs) return 'Paused: car parked, engine off';
        }
        return null;
    }

    tick() {
        if (this._busy) { this._again = true; return this._busy; }
        const no = this.blocked();
        if (no) {
            if (this.holding || this._session) return this._queue(() => this._release(no).then(() => this._say(no)));
            this._say(no);
            return Promise.resolve();
        }
        if (this.holding || this.now() < this._retryAt) return Promise.resolve();
        return this._queue(() => this._engage());
    }

    _queue(fn) {
        const run = () => Promise.resolve().then(fn).catch((e) => this._say('Error: ' + ((e && e.message) || e), true));
        this._busy = (this._busy || Promise.resolve()).then(run).then(() => {
            this._busy = null;
            if (this._again) { this._again = false; return this.tick(); }
            return undefined;
        });
        return this._busy;
    }

    _say(text, warn) {
        if (this.note === text && this.warn === !!warn) return;
        this.note = text; this.warn = !!warn;
        (warn ? this.log.warn : this.log.info).call(this.log, 'seat lights: ' + text);
        this.emit('change');
    }

    get ctl() { return this.statusDid ? CONTROL[didKey(this.statusDid)] : null; }
    _carNow() {
        return (this.kmh === null ? '? km/h' : Math.round(this.kmh) + ' km/h') + ', engine ' +
            (this.engine === true ? 'running' : this.engine === false ? 'off' : '?') + ', ' +
            (this.locked === true ? 'parked' : this.locked === false ? 'not parked' : 'state ?');
    }

    /** The lamp outputs, with whichever status identifier answers: [values] | null */
    _read() {
        const order = this.statusDid ? [this.statusDid] : STATUS_DIDS;
        return order.reduce((p, did) => p.then((got) => {
            if (got) return got;
            return this.uds.read(did).then((r) => {
                const v = parseLamps(r, did);
                if (v && !this.statusDid) this.statusDid = did;
                return v;
            });
        }), Promise.resolve(null));
    }

    /** read, session, hold with the confirmed record; the run's first hold read back */
    _engage() {
        const layout = this.layout;
        const go = () => !this.blocked() && this.layout === layout;
        this._say('Switching on...');
        return this._read().then((before) => {
            if (!go()) return undefined;
            if (!before) return this._failed('no lamp outputs read from the body controller', null);
            if (before[this.element] === undefined) return this._giveUp('the body controller reports no lamp output ' + this.output);
            return this.uds.control(0x10, [0x03]).then((s) => {
                if (!s || s[0] !== 0x50) return this._failed('the body controller didn\'t open the session: ' + why(s), s);
                this._session = true;
                if (!go()) return this._release(this.blocked() || 'confirmed record changed');
                return this.uds.control(0x2F, this.ctl.concat(FORMATS[layout].on(this.element))).then((r) => {
                    if (!r || r[0] !== 0x6F) return this._failed('the body controller didn\'t take it: ' + why(r), r);
                    this.holding = true; this._heldLayout = layout;
                    if (this.verified) return this._held();
                    return sleep(this.settleMs).then(() => (go() ? this._read() : null)).then((after) => {
                        if (!go()) return this._release(this.blocked() || 'confirmed record changed');
                        if (!after) return this._release('not read back').then(() => this._failed('couldn\'t read the outputs back', null));
                        const others = after.map((v, i) => (i !== this.element && v > 0 && !(before[i] > 0) ? i + 1 : null)).filter((x) => x !== null);
                        if (others.length) return this._giveUp('the confirmed record also switched on lamp output ' + others.join(', '));
                        // lit after the hold, whatever it was before (lit before and off after is not this record's doing)
                        if (!(after[this.element] > 0)) return this._giveUp('lamp output ' + this.output + ' did not light with the confirmed record');
                        this.verified = true;
                        this.log.info('seat lights: read back ok (output ' + this.output + ' = ' + after[this.element] + ', nothing else switched on)');
                        return this._held();
                    });
                });
            });
        });
    }

    _held() {
        this._waits = 0; this._retryAt = 0; this._movingWait = false;
        this._startKeepalive();
        this._say('On (' + this._carNow() + ')');
    }

    /** a refusal: passing ones asked again later (driving: once stopped), others give up */
    _failed(text, r) {
        const release = this.holding || this._session ? this._release(text) : Promise.resolve();
        return release.then(() => {
            const nrc = r && r[0] === 0x7F ? r[2] : null;
            if (r && nrc === null) return this._giveUp(text);
            if (nrc !== null && PASSING.indexOf(nrc) < 0) return this._giveUp(text);
            const wait = nrc === 0x22 ? this.movingWaitMs : BACKOFF_MS[Math.min(this._waits, BACKOFF_MS.length - 1)];
            this._movingWait = nrc === 0x22;
            this._waits++;
            this._retryAt = this.now() + wait;
            this._say('Waiting: ' + text + ' (' + this._carNow() + '). Asking again in ' + Math.round(wait / 1000) + ' s' +
                (this._movingWait ? ' or once the car stands' : ''), true);
            return undefined;
        });
    }

    /** the switch OFF (the owner's setting too: 'giveup'), handed back */
    _giveUp(text) {
        this.on_ = false; this._stopCheck();
        this._gaveUp = 'Gave up: ' + text + '. Switched OFF';
        return this._release('gave up').then(() => {
            this._say(this._gaveUp, true);
            this.emit('giveup', text);
        });
    }

    _startCheck() {
        if (this._check) return;
        this._check = setInterval(() => this.tick(), this.checkMs);
    }
    _stopCheck() { if (this._check) { clearInterval(this._check); this._check = null; } }

    /** the hold asked for again every refreshMs: renews it and the session */
    _startKeepalive() {
        if (this._keepalive) clearInterval(this._keepalive);
        this._keepalive = setInterval(() => {
            if (!this.holding || this._renewing || this._busy) return;
            if (this.blocked()) { this.tick(); return; }
            this._renewing = true;
            this.uds.control(0x2F, this.ctl.concat(FORMATS[this._heldLayout].on(this.element))).then((r) => {
                this._renewing = false;
                if (!this.holding || this._busy) return undefined;
                if (r && r[0] === 0x6F) return undefined;
                return this._queue(() => this._failed('renewal ' + why(r), r));
            }, () => { this._renewing = false; });
        }, this.refreshMs);
    }

    /** hands the output back and leaves the session; safe any time */
    _release(reason, urgent) {
        if (this._keepalive) { clearInterval(this._keepalive); this._keepalive = null; }
        const was = this.holding, session = this._session, layout = this._heldLayout;
        this.holding = false; this._session = false; this._heldLayout = null;
        if (!was && !session) return Promise.resolve();
        this.log.info('seat lights: ' + (was ? 'handing lamp output ' + this.output + ' back' : 'ending the session') + ' (' + reason + ')');
        // (the 2F is checked and handed to the link now, before a caller changes what the gate allows)
        const back = was && this.ctl && layout !== null
            ? this.uds.control(0x2F, this.ctl.concat(FORMATS[layout].back(this.element)), urgent).catch(() => null) : Promise.resolve();
        return back.then(() => this.uds.control(0x10, [0x01], urgent).catch(() => null));
    }

    /** the app is stopping: handed back now; the owner's switch stays as it is */
    stop() {
        this.stopped = true;
        this._stopCheck();
        if (this._keepalive) { clearInterval(this._keepalive); this._keepalive = null; }
        // urgent: not queued behind a renewal waiting for its answer (the kit exits 200 ms after MainApp's shutdown)
        const done = this._release('the app is stopping', true);
        this._say('Off: the app is stopping');
        return done;
    }
}

module.exports = { SeatLight, OUTPUT, REFRESH_MS, CHECK_MS, LOCK_SETTLE_MS, MOVING_WAIT_MS, BACKOFF_MS, PASSING };
