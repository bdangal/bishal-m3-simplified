'use strict';
// MAIN through the kit's Display, with a fake renderer and BMW profile controller.
const fs = require('fs'), path = require('path'), assert = require('assert');
const app = path.resolve(__dirname, '../../apps/bishal_m3');
const spec = require(path.join(app, 'app.json'));
const h = require('./kit_harness').harness(spec), dir = path.dirname(h.kit);
for (const f of fs.readdirSync(app)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(app, f), path.join(dir, f));
}
const kit = require(h.kit + '/mgu'), { Display, HMI7, HMI8 } = require(h.kit + '/display'), themes = require(h.kit + '/themes');
const fade = require(dir + '/ambientfade'), { templates } = fade;
const groups = ['Originals', 'Motorsport', 'After Dark', 'Horizon', 'Elements'];
const rows = i => templates.slice(i * 5, i * 5 + 5);
const prev = 'collection:prev', next = 'collection:next';
assert.strictEqual(templates.length, 25);
assert.strictEqual(new Set(templates.map(item => item.id)).size, 25);
groups.forEach((name, i) => assert(rows(i).every(item => item.collection === name), name));
process.env.MGU_RENDERER = 'software'; // no renderer socket
let impl;
kit.run = x => { impl = x; };
for (const f of ['cluster-intro', 'cluster_widget', 'seatlights', 'blindspot']) require.cache[path.join(dir, f + '.js')] = { exports: { start() {} } };
const fake = path.join(dir, 'ambient.js');
fs.writeFileSync(fake, 'exports.start = function () {};');
require(dir + '/main');

async function check(available) {
    const a = { enabled: false, handingBack: false, mph: null, profile: null, slots: [null, null, null], band: null, status: 'Waiting for BMW', canCapture: false, canEnable: false };
    let cv, texts, lines, quads, dots, draw, changed, visible, focus, panic, shutdown, fps, writes = 0, kicks = 0;
    let ms = 0;
    const hrtime = process.hrtime;
    process.hrtime = start => start ? hrtime(start) : [Math.floor(ms / 1000), (ms % 1000) * 1e6];
    require(fake).start = bg => {
        assert.strictEqual(bg, ctx);
        if (!available) throw Error('Missing controller');
        return {
            model: () => Object.assign({}, a), onChange(fn) { changed = fn; },
            capture(i) { writes++; a.slots[i] = a.profile; a.canEnable = a.slots.every(Boolean); },
            toggle() { writes++; a.enabled = !a.enabled; a.handingBack = !a.enabled; },
        };
    };
    const clicks = {}, warnings = [], theme = themes.theme('m_tricolour');
    const ctx = {
        onPanic(fn) { panic = fn; },
        app: { on(name, fn) { if (name === 'shutdown') shutdown = fn; } },
        ui: {
            onVisible(fn) { visible = fn; }, onFocus(fn) { focus = fn; }, isVisible: name => name === 'MAIN',
            image: (name, r) => display.present(name, r, async () => {}), onClick: (key, fn) => { clicks[key] = fn; },
        },
        spec, settings: new kit.Settings(spec.settings, { memoryOnly: true }), dataDir: h.dataDir,
        log: { info() {}, warn(x) { warnings.push(x); }, error(x) { warnings.push(x); } },
        theme: () => theme, loop(name, rate, fn) { assert(!draw); fps = rate; draw = fn; return { kick() { kicks++; } }; },
        settingsRow() {}, onTab(fn) { display.onTab = fn; }, signals: { watch: async () => ({ available: false }), set() { writes++; } },
        canvas(w, height) {
            const next = display.canvas(w, height);
            texts = []; lines = []; quads = []; dots = [];
            if (cv === next) return cv;
            cv = next;
            const text = cv.text.bind(cv), line = cv.polyline.bind(cv), alpha = cv.alpha.bind(cv), quad = cv.quad.bind(cv), circle = cv.circle.bind(cv);
            let opacity = 1;
            cv.alpha = n => { opacity = n; return alpha(n); };
            cv.polyline = (pts, w, c) => { lines.push({ x: pts[0][0], pts, w, c, opacity }); return line(pts, w, c); };
            cv.quad = (pts, c) => { quads.push({ x: pts[3][0], y: pts[0][1], right: pts[1][0], bottom: pts[2][1], c }); return quad(pts, c); };
            cv.circle = (x, y, r, c) => { dots.push({ x, y, r }); return circle(x, y, r, c); };
            cv.text = (s, x, y, size, color, opts) => {
                const width = text(s, x, y, size, color, opts);
                const left = x - (opts && opts.align === 'center' ? width / 2 : opts && opts.align === 'right' ? width : 0);
                texts.push({ s, x, y, size, left, right: left + width, opacity });
                return width;
            };
            return cv;
        },
    };
    const display = ctx.display = new Display(ctx.ui, ctx.log, spec, ctx.settings, ctx.theme);
    display.gpu = { ready: true, native: true, touch: true, screen: (available ? HMI7 : HMI8).screen, place() {}, grab() {}, frame() {}, claim() {} };
    display._place();
    ctx.settings.set = () => { writes++; };
    ctx.background = impl.background(ctx);
    await impl.start(ctx);
    const target = k => cv.targets.find(t => t.key === 'ambient:' + k);
    const has = label => texts.some(t => t.s === label);
    const key = item => 'template:' + item.id;
    const layer = width => lines.filter(p => p.w === width).sort((a, b) => a.x - b.x);
    function tap(k) {
        const q = target(k);
        assert(q, k);
        for (const phase of [1, 3]) display._touch(phase, q.x + q.w / 2, q.y + q.h / 2);
    }
    let knob = 0;
    function turn(delta, press) {
        knob += delta;
        display._ccu({ frontRotaryEncoderOperation: knob, frontRotaryEncoderPushButton: press ? 1 : 0, frontRotaryEncoderDeflection: 0 });
    }
    function choose(k, delta = 1) {
        turn(delta);
        assert.strictEqual(display.focusKey, 'tgt:ambient:' + k);
        turn(0, true); turn(0);
    }
    function layout(i) {
        const items = rows(i), left = target(prev), right = target(next);
        assert.deepStrictEqual(cv.targets.filter(q => q.key.startsWith('ambient:template:')).map(q => q.key), items.map(item => 'ambient:' + key(item)));
        for (const s of [groups[i], 'COLLECTION ' + (i + 1) + ' / ' + groups.length]) {
            const title = texts.find(t => t.s === s);
            assert(title && title.size >= 20 && title.left >= left.x + left.w + 8 && title.right <= right.x - 8, s);
            assert(title.y - title.size >= left.y && title.y <= left.y + left.h, s);
        }
        for (const t of texts) assert(t.left >= 12 && t.right <= 1588 && t.y - t.size >= 44 && t.y + t.size / 4 <= cv.h, t.s);
        for (const q of cv.targets) {
            assert(q.w >= 64 && q.h >= 56 && q.x >= 12 && q.y >= 44 && q.x + q.w <= 1588 && q.y + q.h <= cv.h, q.key);
            for (const r of cv.targets) assert(q === r || q.x + q.w <= r.x || r.x + r.w <= q.x || q.y + q.h <= r.y || r.y + r.h <= q.y, q.key);
            if (q === left || q === right) {
                const arrow = lines.find(l => l.pts.every(([x, y]) => x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h));
                assert(arrow && (arrow.pts[1][0] < arrow.x) === (q === left), q.key);
                continue;
            }
            const label = texts.find(t => t.y > q.y && t.y < q.y + q.h && t.x >= q.x && t.x <= q.x + q.w);
            assert(label && label.size >= 20 && label.left >= q.x + 10 && label.right <= q.x + q.w - 10, q.key);
        }
        for (const item of items) {
            const q = target(key(item)), swatches = quads.filter(p => p.y > q.y && p.y < q.y + q.h);
            assert.deepStrictEqual(swatches.map(p => p.c), item.colors);
            assert(swatches.every(p => p.right <= q.x + q.w - 50 && p.bottom < q.y + q.h));
            assert(texts.some(t => t.s === item.name && t.right + 10 < swatches[0].x && t.y > q.y && t.y < q.y + q.h));
        }
    }
    function selected(item, state) {
        const q = target(key(item));
        assert(has('ACTIVE / ' + item.collection) && has(item.pattern) && texts.filter(t => t.s === item.name).length === (q ? 2 : 1), item.name);
        assert(q ? dots.length && dots.every(p => p.y === q.y + q.h / 2 && p.x + p.r <= q.x + q.w) : !dots.length, item.name);
        assert(texts.every(t => t.opacity === 1));
        assert(!target('toggle') && !target('assign:0'));
        for (const w of [74, 42, 22, 10, 4]) {
            const parts = layer(w);
            assert.deepStrictEqual(parts.map(p => p.opacity), state.levels, item.name + ' layer ' + w);
            if (w !== 4) assert.deepStrictEqual(parts.map(p => p.c.slice(0, 7)), item.colors);
        }
        assert(has(Math.round(state.alpha * 100) + '%'));
    }
    assert.deepStrictEqual(cv.chrome.tabs.tabs, ['Home', 'Fuel & Ethanol', 'Blind Spot', 'Flex Test']);
    assert(cv.targets.some(t => t.key === 'intro'));
    tap('open');
    assert(has(available ? a.status : 'Ambient lighting unavailable'));
    assert(has('-- MPH') && has('BMW profile --') && has('Music sync unavailable'));
    assert(!has('CURRENT') && !target('toggle') && !target('assign:0'));
    assert.strictEqual(fps, 6);
    tap('automatic');
    assert(has('Screen preview only') && has('Does not control vehicle lights') && has('Waiting for speed') && has('-- MPH'));
    layout(0);
    const off = { alpha: 0, levels: [0, 0, 0] };
    selected(templates[0], off);
    tap('simulate');
    assert(has('SIMULATION') && has('0%'));
    const levels = new Set();
    for (; ms <= 20000; ms += 50) {
        await draw();
        const glow = layer(4).map(p => p.opacity);
        assert.strictEqual(glow.length, 3);
        assert(glow.every(v => v === glow[0] && v >= 0 && v <= 1));
        levels.add(glow[0]);
        assert(has(Math.round(glow[0] * 100) + '%'));
        if (ms === 5000) assert(has('Accelerating') && has('100%'));
        if (ms === 10000) assert(has('Steady') && has('45 MPH'));
        if (ms === 13000) assert(has('Slowing') && glow[0] > 0 && glow[0] < 1);
        if (ms === 19000) assert(has('Stopped') && has('0%'));
    }
    assert(levels.size > 50);
    tap('simulate'); assert(has('LIVE') && has('Waiting for speed'));

    // The arrows keep focus for repeated presses. Turning past Next walks the five rows, then Simulate.
    turn(0); turn(1); turn(display._tabList().tabs.length);
    assert.strictEqual(display.focusKey, 'tgt:ambient:return');
    choose(prev); layout(4); selected(templates[0], off);
    choose(prev, 0); layout(3);
    choose(next); layout(4);
    choose(next, 0); layout(0); selected(templates[0], off);
    for (const [i, item] of templates.entries()) {
        if (i && i % 5 === 0) {
            choose(next, -5); layout(i / 5);
            selected(templates[i - 1], off);
        }
        choose(key(item)); selected(item, off);
        tap('simulate');
        const drive = fade.create(item.id), start = ms;
        for (const elapsed of [0, 500, 500 + item.riseMs / 2, 7000, 12000, 12500, 12500 + item.fallMs / 2]) {
            ms = start + elapsed;
            await draw();
            const mph = fade.demoMph(elapsed);
            assert(has('SIMULATION') && has(Math.floor(mph) + ' MPH'));
            selected(item, drive.step(ms, mph));
        }
        tap('simulate'); selected(item, off);
    }
    choose('simulate');
    const last = templates[templates.length - 1], other = rows(4)[0], start = ms, drive = fade.create(last.id);
    drive.step(ms, 0);
    for (const [i, item] of templates.entries()) {
        ms += 375; await draw();
        const mph = fade.demoMph(ms - start), before = drive.step(ms, mph);
        if (i % 5 === 0) {
            tap(next); layout(i / 5);
            selected(templates[i - 1] || last, before);
        }
        tap(key(item)); drive.select(item.id);
        assert(has('SIMULATION') && has(Math.floor(mph) + ' MPH'));
        selected(item, before);
    }
    tap('simulate'); selected(last, off);
    // Even after cycling back to the same rows, callbacks from the earlier visit are stale.
    const old = [key(other), prev, next, 'simulate', 'return'].map(target);
    for (const k of [next, prev]) {
        tap(k);
        for (const q of old) await q.run();
        layout(k === next ? 0 : 4); assert(has('LIVE')); selected(last, off);
    }
    tap(prev); layout(3);
    tap('return'); assert(target('back'));
    tap('automatic');
    for (const q of old) await q.run();
    layout(4); assert(has('LIVE')); selected(last, off);
    tap('return');
    assert.strictEqual(writes, 0);
    if (available) {
        changed(); assert.strictEqual(kicks, 1);
        a.canCapture = true; a.band = 0; a.mph = 0;
        for (let i = 0; i < 3; i++) {
            a.profile = [8, 3, 11][i]; await draw();
            assert(has('BMW profile ' + a.profile));
            await target('assign:' + i).run();
            assert.strictEqual(a.slots[i], a.profile);
            assert(has('Profile ' + a.profile));
        }
        const stale = target('assign:1');
        const toggle = target('toggle'), automatic = target('automatic');
        await automatic.run(); await stale.run(); await toggle.run();
        assert.strictEqual(writes, 3);
        const startDemo = target('simulate');
        await startDemo.run(); assert(has('SIMULATION'));
        a.mph = 0.1; changed(); await draw(); assert(has('LIVE') && !target('simulate'));
        await startDemo.run(); assert(has('LIVE')); selected(last, off);
        tap(next); tap(key(templates[0]));
        a.mph = 21; await draw(); ms += 1500; await draw(); assert(has('21 MPH') && has('50%'));
        tap(key(templates[1]));
        assert(has('LIVE') && has('21 MPH') && !target('simulate'));
        const half = { alpha: 0.5, levels: [0.5, 0.5, 0.5] };
        selected(templates[1], half);
        tap(next); layout(1); selected(templates[1], half);
        tap(key(templates[5])); selected(templates[5], half);
        assert(has('LIVE') && has('21 MPH') && !target('simulate'));
        tap(prev); tap(key(templates[1])); selected(templates[1], half);
        a.mph = null; await draw(); assert(has('Waiting for speed') && has('-- MPH'));
        ms += 1900; await draw(); assert(has('0%'));
        a.mph = 0; tap(prev); tap(key(last)); tap('return');
        await target('toggle').run(); assert(a.enabled && has('Turn off'));
        await automatic.run();
        for (const q of old) await q.run();
        assert(a.enabled && writes === 4 && !target(key(last)));
        assert(!target('automatic') && has('Turn off adaptive lighting to preview Automatic.'));
        a.canEnable = a.canCapture = false; a.profile = 4;
        await stale.run(); assert.strictEqual(a.slots[1], 3);
        for (const speed of [29, 30, 59, 60]) {
            a.mph = speed; a.band = speed < 30 ? 0 : speed < 60 ? 1 : 2;
            await draw(); assert(has(speed + ' MPH') && !target('assign:1'));
            assert.deepStrictEqual(texts.filter(t => t.s === 'CURRENT').map(t => t.x), [512 + 508 * a.band]);
        }
        await target('toggle').run(); assert(!a.enabled && has('OFF'));
        assert(!target('automatic'), 'Automatic must wait for BMW profile restoration');
        const create = fade.create;
        fade.create = () => { throw Error('Stale Automatic tap started a preview during handoff'); };
        try { await automatic.run(); } finally { fade.create = create; }
        assert(target('back') && !target('automatic'));
        a.handingBack = false; await draw();
        for (const k of [key(other), next]) {
            tap('automatic'); assert(has('LIVE'));
            a.handingBack = true;
            await target(k).run();
            assert(target('back') && !target('automatic'), 'Handoff must close an active preview');
            a.handingBack = false; await draw();
        }
    }
    a.mph = null;
    for (const cancel of [() => visible('MAIN', false), () => focus('MAIN', false), () => panic(true), () => { display.sheet = {}; }]) {
        tap('automatic'); tap('simulate');
        const stale = target(key(other));
        cancel(); await stale.run(); await draw(); assert(!has('SIMULATION') && target('back'));
        display.sheet = null; visible('MAIN', true); focus('MAIN', true); panic(false); await draw();
        tap('automatic'); assert(has('LIVE')); selected(last, off);
        tap('return');
    }
    await target('back').run(); assert(target('open'));
    if (available) { changed(); assert.strictEqual(kicks, 2); }
    await target('open').run(); await clicks.BTN_PREV(); assert.strictEqual(cv.chrome.tabs.sel, 3);
    await clicks.BTN_PAGE(); assert(target('open'));
    tap('open'); tap('automatic'); tap('simulate');
    const stale = target(key(other));
    display._openTab(1); await stale.run(); assert.strictEqual(cv.chrome.tabs.sel, 1);
    display._openTab(0); assert(target('open'));
    tap('open'); tap('automatic'); selected(last, off);
    shutdown(); await draw(); assert(!target('automatic') && !target(key(last)));
    assert.strictEqual(writes, available ? 5 : 0);
    assert(!warnings.some(w => /draw:|target|repaint/.test(w)), warnings.join('\n'));
    clearInterval(display.keepTimer); clearInterval(display.pressTimer);
    process.hrtime = hrtime;
    console.log('Ambient MPH UI OK: ' + (available ? 'injected profiles' : 'missing controller'));
}
check(true).then(() => check(false)).then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
