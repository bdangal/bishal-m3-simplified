'use strict';

const assert = require('assert');
const { call } = require('../runtime/signals');
const { ReadOnlyDiag } = require('../runtime/readonly-diag');
const { sample } = require('../../apps/bishal_m3/flexprobe');
const active = () => true;
const expected = [[0x12, 0x22, 0x55, 0x0D], [0x12, 0x01, 0x52], [0x12, 0x22, 0xF4, 0x52]];

async function transport(replies, beforeReply, nativeQueue) {
    const sent = [];
    let onResponse;
    let pending = false;
    const frame = (uds) => onResponse({ errorCode: 'NO_ERROR', udsResponse: [0, 0, 0, 0, 0, 0, 0x12, 0, 0].concat(uds) });
    const signals = {
        proxy: async () => ({}),
        on: async (p, ev, fn) => { onResponse = fn; },
        onAvailable: async (p, fn) => fn(true),
        call: async (p, method, a) => {
            assert.ok(!pending, 'the previous reply must arrive first');
            const frames = replies[sent.length];
            sent.push([a.targetAddress, a.serviceID].concat(Array.from(a.udsData)));
            if (frames === 'BUSY') return frames;
            if (frames) {
                pending = true;
                setTimeout(() => {
                    pending = false;
                    if (beforeReply) beforeReply();
                    frames.forEach(frame);
                }, 5);
            }
            return 'NO_ERROR';
        },
    };
    if (nativeQueue) {
        const proxy = { callMethod: (method, args) => signalsCall(proxy, method, args) };
        const signalsCall = signals.call;
        signals.proxy = async () => proxy;
        signals.call = call;
    }
    const link = await new ReadOnlyDiag(signals, { info() {}, warn() {}, error() {} }, { gapMs: 1, silentAfter: 1, busyMs: 20 }).init();
    return { link, sent, frame };
}

async function main() {
    const t = await transport([
        [[0x62, 0x55, 0x0C, 123], [0x62, 0x55, 0x0D, 0]],
        [[0x41, 0x51, 123], [0x41, 0x52, 128]],
        [[0x62, 0xF4, 0x52, 255]],
    ]);
    const start = Date.now();
    const rows = await sample(t.link, active);
    assert.deepStrictEqual(t.sent, expected);
    assert.deepStrictEqual(rows.map(({ label, value, raw, status, at }) => {
        assert.ok(Number.isInteger(at) && at >= start && at <= Date.now());
        return [label, value, raw, status];
    }), [
        ['550D', 0, '62 55 0D 00', 'OK'],
        ['OBD 52', 128 * (100 / 255), '41 52 80', 'OK'],
        ['F452', 100, '62 F4 52 FF', 'OK'],
    ]);

    const bad = await transport([[[0x7F, 0x22, 0x31]], [[0x41, 0x52, 1, 2]], [[0x62, 0xF4, 0x52]]]);
    assert.deepStrictEqual((await sample(bad.link, active)).map((r) => [r.value, r.status, r.raw]), [
        [null, 'NRC 31', '7F 22 31'], [null, 'Invalid reply', '41 52 01 02'], [null, 'Invalid reply', '62 F4 52'],
    ]);
    const timeout = await transport([]);
    assert.deepStrictEqual((await sample(timeout.link, active)).map((r) => r.status), ['Timeout', 'Link silent', 'Link silent']);
    assert.deepStrictEqual(timeout.sent, expected.slice(0, 1));
    assert.deepStrictEqual((await sample(timeout.link, active)).map((r) => r.status), ['Link silent', 'Link silent', 'Link silent']);
    assert.deepStrictEqual(timeout.sent, expected.slice(0, 1));

    let running = false;
    const cancelled = await transport([[[0x62, 0x55, 0x0D, 128]]], () => { running = false; });
    assert.deepStrictEqual(await sample(cancelled.link, () => running), []);
    assert.deepStrictEqual(cancelled.sent, []);
    running = true;
    assert.deepStrictEqual(await sample(cancelled.link, () => running), []);
    assert.deepStrictEqual(cancelled.sent, expected.slice(0, 1));

    const reply = [0x62, 0x55, 0x0D, 128];
    const busy = await transport(['BUSY', [reply]]);
    let staleFrames = 0;
    const pending = busy.link.physical(0x12, 0x22, [0x55, 0x0D], 100, () => { staleFrames++; return false; });
    const queued = busy.link.read(0x12, 0x550D, 100);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(busy.link.busy, 1, 'cancel during transport BUSY backoff');
    busy.link.cancel();
    const stopped = await pending;
    assert.deepStrictEqual(busy.sent, expected.slice(0, 1), 'cancel must prevent the BUSY retry');
    assert.strictEqual(stopped, undefined);
    assert.strictEqual(await queued, undefined);
    busy.frame(reply);
    assert.strictEqual(staleFrames, 0, 'cancelled physical request must release its frame listener');
    assert.strictEqual(busy.link.stats.missed, 0);
    assert.deepStrictEqual(await busy.link.read(0x12, 0x550D, 100), reply);
    assert.deepStrictEqual(busy.sent, [expected[0], expected[0]]);

    const native = await transport([[reply]], null, true);
    let release;
    const blocker = call({ callMethod: () => new Promise((resolve) => { release = resolve; }) }, 'block');
    const waiting = native.link.read(0x12, 0x550D, 100);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(native.link.stats.sent, 1, 'request entered the native queue');
    assert.deepStrictEqual(native.sent, []);
    native.link.cancel();
    release();
    await blocker;
    assert.strictEqual(await waiting, undefined, 'cancel before leaving the native queue');
    assert.deepStrictEqual(native.sent, []);
    assert.deepStrictEqual(await native.link.read(0x12, 0x550D, 100), reply);
    assert.deepStrictEqual(native.sent, [expected[0]]);

    const malformed = [[0x62, 0x55, 0x0D, 256], [0x41, 0x52, ,], [0x62, 0xF4, 0x51, 255]];
    const unchecked = { silent: () => false, physical: async () => malformed.shift() };
    assert.deepStrictEqual((await sample(unchecked, active)).map((r) => [r.value, r.status, r.raw]), [
        [null, 'Invalid reply', ''], [null, 'Invalid reply', ''], [null, 'Invalid reply', '62 F4 51 FF'],
    ]);
    console.log('flexprobe: read-only requests, replies, timeout, silent link and cancellation OK');
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
