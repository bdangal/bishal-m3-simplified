'use strict';
/**
 * seat_uds.js - the only requests Seat lights may send, over the kit's diagnostic link (kit/diag.js), to the body
 * controller (BDC, 0x40) only. Adapted from grabandrey/idrive-apps packages/seatlights uds.js and lamps.js
 * (MIT, Copyright (c) 2026 Andrei Grab; see NOTICE).
 *
 *   22 E3B9 / 22 4500          the BDC's lamp outputs, one byte each (read)
 *   10 03 / 10 01              extended diagnostic session / back to the default session
 *   2F <ctl> <record, on>      the allowed output held on; <ctl> E3B5 with E3B9, 4501 with 4500
 *   2F <ctl> <record, back>    handed back to the BDC
 *
 * Tighter than upstream: 2F only in the ONE record layout the owner confirmed for this car (allow()), never a sweep
 * through the others; no tester present. Anything else throws before it reaches the transport.
 */
const BDC = 0x40;
const STATUS_DIDS = [[0xE3, 0xB9], [0x45, 0x00]];
const CONTROL = { E3B9: [0xE3, 0xB5], 4500: [0x45, 0x01] };
// upstream's record layouts (the G87 refused the first with "bad length"); which one a G80's BDC takes is not known
const FORMATS = [
    { name: '03 <el> 01', on: (el) => [0x03, el, 0x01], back: (el) => [0x00, el, 0x00] },
    { name: '03 00 <el> 01', on: (el) => [0x03, 0x00, el, 0x01], back: (el) => [0x00, 0x00, el, 0x00] },
    { name: '03 <el> 01 00', on: (el) => [0x03, el, 0x01, 0x00], back: (el) => [0x00, el, 0x00, 0x00] },
    { name: '03 <el> 00 01', on: (el) => [0x03, el, 0x00, 0x01], back: (el) => [0x00, el, 0x00, 0x00] },
];

const byte = (x) => Number.isInteger(x) && x >= 0 && x <= 0xFF;
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const hex = (b) => (b || []).map((x) => (x < 16 ? '0' : '') + x.toString(16).toUpperCase()).join(' ');
const didKey = (did) => hex(did).replace(' ', '');

/** Throws unless the request is one of those above; allowed = { element, layout } or null (no 2F at all). */
function check(target, sid, data, allowed) {
    if (target !== BDC) throw new Error('seat lights: the body controller only');
    if (!Array.isArray(data) || !data.every(byte)) throw new Error('seat lights: bad request bytes');
    if (sid === 0x22 && STATUS_DIDS.some((d) => same(data, d))) return;
    if (sid === 0x10 && (same(data, [0x03]) || same(data, [0x01]))) return;
    if (sid === 0x2F) {
        if (!allowed) throw new Error('seat lights: no output confirmed');
        const ctl = Object.keys(CONTROL).map((k) => CONTROL[k]).find((c) => c[0] === data[0] && c[1] === data[1]);
        if (!ctl) throw new Error('seat lights: only the lamp output control identifiers');
        const f = FORMATS[allowed.layout], rest = data.slice(2);
        if (same(rest, f.on(allowed.element)) || same(rest, f.back(allowed.element))) return;
        throw new Error('seat lights: only the confirmed output and record, on or back');
    }
    throw new Error('seat lights: service ' + hex([sid]) + ' is not allowed');
}

/** 62 <did> b1 b2 ... -> [b1, b2, ...] (lamp output n is [n - 1]), or null */
function parseLamps(uds, did) {
    const b = Array.prototype.slice.call(uds || []);
    if (b[0] !== 0x62 || b[1] !== did[0] || b[2] !== did[1] || b.length < 4) return null;
    return b.slice(3);
}

class SeatUds {
    /** diag: a kit/diag.js Diag (init() by the caller) */
    constructor(diag, log) {
        this.diag = diag; this.log = log;
        this.allowed = null;
        this.chain = Promise.resolve();
    }

    get ready() { return !!this.diag.p && !!this.diag.available; }

    /** The one output and record layout 2F may carry; anything invalid allows none. */
    allow(element, layout) {
        this.allowed = byte(element) && Number.isInteger(layout) && FORMATS[layout] ? { element, layout } : null;
    }

    read(did) { return this.request(0x22, did, 3000); }
    control(sid, data, urgent) { return this.request(sid, data, 3000, urgent); }

    /**
     * The BDC's reply (positive or 7F refusal), or null: no answer, or the transport refused it. One at a time,
     * except urgent (handing back while the app stops: not behind a request still waiting for its answer).
     * A request outside the allow-list rejects (it is never sent).
     */
    request(sid, data, timeoutMs, urgent) {
        const d = Array.isArray(data) ? data.slice() : data;          // checked = sent
        try { check(BDC, sid, d, this.allowed); } catch (e) { this.log.error('blocked: ' + e.message); return Promise.reject(e); }
        // the reply echoes the sub-function (10), the identifier (22) or the identifier and control parameter (2F), as
        // kit/runtime/diag.js ECHO; other apps' frames from the BDC are skipped
        const n = sid === 0x10 ? 1 : sid === 0x2F ? 3 : 2;
        const accept = (u) => (u[0] === sid + 0x40 && d.slice(0, n).every((x, i) => u[i + 1] === x)) || (u[0] === 0x7F && u[1] === sid);
        const run = () => Promise.resolve()
            .then(() => this.diag.physical(BDC, sid, d, timeoutMs, accept, { maxRetries: 0 }))
            .catch((e) => { this.log.warn('seat lights: ' + hex([sid]) + ' not sent: ' + ((e && e.message) || e)); return null; });
        if (urgent) return run();
        const p = this.chain.then(run, run);
        this.chain = p.catch(() => {});
        return p;
    }
}

module.exports = { SeatUds, BDC, STATUS_DIDS, CONTROL, FORMATS, check, parseLamps, hex, didKey };
