'use strict';
// Drive the app's MAIN tab handlers with a Recorder instead of a display.
const fs = require('fs'), path = require('path'), assert = require('assert');
const app = path.resolve(__dirname, '../../apps/bishal_m3');
const spec = require(path.join(app, 'app.json'));
const h = require('./kit_harness').harness(spec), dir = path.dirname(h.kit);
for (const f of fs.readdirSync(app)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(app, f), path.join(dir, f));
}
const kit = require(h.kit + '/mgu'), { Recorder } = require(h.kit + '/record'), themes = require(h.kit + '/themes');
let impl;
kit.run = x => { impl = x; };
for (const f of ['cluster-intro', 'cluster_widget']) require.cache[path.join(dir, f + '.js')] = { exports: { start() {} } };
require(dir + '/main');

async function check(real) {
    const model = {
        active: false, now: {}, view: { zoom: 100, across: 0, down: 50 }, cfg: { map: { w: 872, h: 720 } }, stage: 'P', speed: 0,
        act: {
            test(side) { model.now = { test: true, side }; },
            step(k, d) { model.view[k] += 10 * d; },
            reset() { model.view.zoom = 100; },
        },
    };
    const clicks = {}, warnings = [], theme = themes.theme('m_tricolour');
    let cv, texts, outlines, tab, draw;
    const ctx = {
        ui: { image: async () => {}, onClick: (key, fn) => { clicks[key] = fn; } },
        spec, settings: new kit.Settings(spec.settings, { memoryOnly: true }), dataDir: h.dataDir,
        log: { info() {}, warn(x) { warnings.push(x); }, error(x) { warnings.push(x); } },
        theme: () => theme, loop(name, fps, fn) { draw = fn; return { kick() {} }; },
        settingsRow() {}, onTab(fn) { tab = fn; }, signals: { watch: async () => ({ available: false }) },
        canvas(w, height) {
            cv = new Recorder(w, height);
            cv.own = true; cv.chrome = {}; texts = []; outlines = [];
            const text = cv.text.bind(cv), stroke = cv.strokeRoundRect.bind(cv);
            cv.text = (s, ...args) => { texts.push(s); return text(s, ...args); };
            cv.strokeRoundRect = (...args) => {
                if (args[0] < 1016 && (args[6] === theme.warn || args[6] === theme.crit)) outlines.push([args[0], args[6]]);
                return stroke(...args);
            };
            return cv;
        },
    };
    ctx.background = real ? impl.background(ctx) : { blind: { model: () => model, wake() { model.awake = true; }, onChange() {} } };
    assert(ctx.background.blind);
    const target = k => cv.targets.find(t => t.key === k);
    await impl.start(ctx);
    await clicks.BTN_PAGE();
    await clicks.BTN_PAGE();
    assert.strictEqual(cv.chrome.tabs.sel, 2);
    assert(texts.includes('Auto off') && texts.includes('Video program offline'));
    assert.strictEqual(texts.filter(s => s === 'Unavailable').length, 2);
    assert(!target('test:left'));
    if (!real) {
        assert(model.awake);
        assert(texts.includes('Valid reports  --') && texts.includes('Matches  --'));
        model.laneWarning = { left: 'warning', right: 'acute' };
        model.laneAlert = { side: null, reports: 123456, matches: 12 };
        for (const side of [null, 'left', 'right', null]) {
            model.laneAlert.side = model.turn = side;
            await draw();
            assert(texts.includes('Warning') && texts.indexOf('Warning') < texts.indexOf('Acute'));
            assert(texts.includes('Valid reports  123456') && texts.includes('Matches  12'));
            assert.deepStrictEqual(outlines, !side ? [] : side === 'left' ? [[554, theme.warn]] : [[782, theme.crit]]);
        }
        model.laneWarning = { left: 'inactive', right: 'unknown' };
        model.laneAlert.side = 'left';
        await draw();
        assert(texts.includes('Inactive') && texts.includes('Unavailable'));
        assert.deepStrictEqual(outlines, []);
        model.program = true;
        await draw();
        await target('test:left').run();
        assert(texts.includes('Stop left'));
        model.now = {};
        for (const speed of [1, null, undefined]) {
            model.speed = speed;
            await draw();
            assert(!target('test:left'));
        }
    }
    await target('side:zoom+').run();
    assert(texts.includes('110%'));
    await target('side:reset').run();
    assert(texts.includes('100%'));
    await tab(1);
    assert.strictEqual(cv.chrome.tabs.sel, 1);
    if (real) await ctx.background.blind.stop();
    assert(!warnings.some(w => /draw:/.test(w)), warnings.join('\n'));
    console.log('Blind Spot UI OK: ' + (real ? 'offline controller' : 'injected warnings'));
}
check(false).then(() => check(true)).then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
