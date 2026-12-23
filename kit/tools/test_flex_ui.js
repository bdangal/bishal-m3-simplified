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
let impl, widget;
kit.run = x => { impl = x; };
for (const f of ['cluster-intro', 'cluster_widget']) require.cache[path.join(dir, f + '.js')] = { exports: { start(ctx, opts) { if (opts.data) widget = opts.data; } } };
let link, init = 0, calls = 0, release, hold = false;
class Diag {
    constructor() { link = this; }
    async init() { if (++init === 1) throw Error('offline'); }
    cancel() { this.cancelled = true; }
    silent() { return false; }
    wake() {}
    async physical(ecu, sid, bytes) {
        calls++;
        if (hold) await new Promise(resolve => { release = resolve; });
        return sid === 1 ? [0x7f, 1, 0x12] : [0x62].concat(bytes, bytes[0] === 0x55 ? 128 : 0);
    }
}
require(h.kit + '/readonly-diag').ReadOnlyDiag = Diag;
require(dir + '/main');

async function check() {
    let visible = true, visibility, panic, shutdown, poll;
    const clicks = {}, warnings = [], theme = themes.theme('m_tricolour');
    let cv, texts, tab, draw;
    const ctx = {
        ui: { image: async () => {}, onClick: (key, fn) => { clicks[key] = fn; } },
        spec, settings: new kit.Settings(spec.settings, { memoryOnly: true }), dataDir: h.dataDir,
        log: { info() {}, warn(x) { warnings.push(x); }, error(x) { warnings.push(x); } },
        theme: () => theme, loop(name, fps, fn) { draw = fn; return { kick() {} }; },
        settingsRow() {}, onTab(fn) { tab = fn; }, signals: { watch: async () => ({ available: false }) },
        canvas(w, height) {
            cv = new Recorder(w, height);
            cv.own = true; cv.chrome = {}; texts = [];
            const text = cv.text.bind(cv);
            cv.text = (s, ...args) => { texts.push(s); return text(s, ...args); };
            return cv;
        },
    };
    ctx.ui.isVisible = () => visible;
    ctx.ui.onVisible = fn => { visibility = fn; };
    ctx.onPanic = fn => { panic = fn; };
    ctx.app = { on(name, fn) { if (name === 'shutdown') shutdown = fn; } };
    ctx.settings.set('demo', 'off');
    const interval = global.setInterval;
    global.setInterval = (fn, ms) => {
        if (fn.name === 'poll') { poll = fn; return; }
        return interval(fn, ms);
    };
    await impl.start(ctx);
    global.setInterval = interval;
    const button = () => cv.targets.find(t => t.key === 'flex:read');
    const read = () => button().run();
    const expect = (...items) => items.forEach(s => assert(texts.includes(s), s + ': ' + texts.join('|') + warnings.join('|')));
    await clicks.BTN_PREV();
    assert.strictEqual(cv.chrome.tabs.sel, 3);
    const ethanol = widget().ethanol;
    expect('Read', '550D', 'OBD 52', 'F452', 'No sample yet');
    await clicks.BTN_PAGE();
    assert.strictEqual(cv.chrome.tabs.sel, 0);
    await tab(3);
    poll(); await draw();
    assert.strictEqual(init, 0);
    await read(); await draw();
    expect('Read failed. Check connection and try again.');
    await read(); await draw();
    expect('No diagnostic link. Check ignition and try again.');
    link.available = true;
    await read(); await draw();
    assert.strictEqual(widget().ethanol, ethanol);
    expect('Read again', 'Last sample / not live', '50.2%', '0.0%', 'NRC 12', '62 55 0D 80', '7F 01 12', '62 F4 52 00', '0 s');
    const now = Date.now;
    Date.now = () => now() + 65000;
    poll(); await draw();
    Date.now = now;
    expect('1 min');
    assert.strictEqual(calls, 3);
    hold = true;
    const tick = () => new Promise(resolve => setImmediate(resolve));
    const hide = on => { visible = on; visibility('MAIN', on); };
    for (const cancel of [async () => { await tab(0); await tab(3); }, () => { hide(false); hide(true); },
        () => { panic(true); panic(false); }, () => {
            ctx.settings.set('demo', 'on'); assert(!button()); ctx.settings.set('demo', 'off');
        }]) {
        const before = calls, action = read();
        read(); await tick(); await draw();
        assert(!button()); expect('Reading DME...');
        link.cancelled = false;
        await cancel(); assert(link.cancelled);
        hold = false; release(); await action; await draw(); hold = true;
        assert.strictEqual(calls, before + 1);
        assert(!texts.includes('50.2%'));
    }
    const before = calls;
    await tab(1); poll(); await tick(); await tab(3);
    assert(!button()); hold = false; release(); await tick(); await draw();
    assert.strictEqual(calls, before + 1);
    await read(); await draw(); expect('50.2%');
    assert.strictEqual(init, 2);
    shutdown(); await draw(); assert(!button());
    assert(!warnings.some(w => /draw:|poll:/.test(w)), warnings.join('\n'));
    console.log('Flex Test UI OK');
}
check().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
