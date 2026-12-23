'use strict';
const assert = require('assert'), fs = require('fs'), vm = require('vm');
const file = require.resolve('../../apps/bishal_m3/ambientfade');
const browser = { window: {} };
vm.runInNewContext(fs.readFileSync(file, 'utf8'), browser, { filename: file });

const specs = [
    ['glacier', 'Glacier', 3000, 1800, 'Together', [0, 0, 0]],
    ['apex', 'M Apex', 1250, 950, 'Dash first', [1, 0, 1]],
    ['aurora', 'Aurora', 3800, 2400, 'Doors first', [0, 1, 0]],
    ['ember', 'Ember', 2400, 3100, 'Left sweep', [0, 1, 2]],
    ['violet', 'Violet Hour', 4600, 2800, 'Right sweep', [2, 1, 0]],
];

function sample(model, time, mph) {
    const state = model.step(time, mph);
    assert(Array.isArray(state.levels));
    assert.strictEqual(state.levels.length, 3);
    for (const value of [state.alpha, ...state.levels]) assert(Number.isFinite(value) && value >= 0 && value <= 1);
    if (state.alpha === 0 || state.alpha === 1) state.levels.forEach(level => assert.strictEqual(level, state.alpha));
    return state;
}

function continuous(before, after, motion) {
    assert.strictEqual(after.motion, motion);
    assert.strictEqual(after.alpha, before.alpha);
    assert.deepStrictEqual(after.levels, before.levels);
}

function leg(model, start, mph, duration, order, up) {
    let prev = sample(model, start, mph);
    assert.strictEqual(prev.motion, up ? 'accelerating' : 'slowing');
    assert.strictEqual(prev.alpha, up ? 0 : 1);
    const first = [];
    for (let i = 1; i <= 40; i++) {
        const state = sample(model, start + duration * i / 40, mph);
        assert.strictEqual(state.motion, 'steady');
        assert(up ? state.alpha > prev.alpha : state.alpha < prev.alpha);
        state.levels.forEach((level, j) => {
            assert(up ? level >= prev.levels[j] : level <= prev.levels[j]);
            if (level !== prev.levels[j] && !first[j]) first[j] = i;
        });
        if (i === 20) assert.strictEqual(state.alpha, 0.5);
        prev = state;
    }
    assert.strictEqual(prev.alpha, up ? 1 : 0);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
        assert.strictEqual(Math.sign(first[i] - first[j]), Math.sign(up ? order[i] - order[j] : order[j] - order[i]));
    }
}

function checkTemplates(api) {
    assert(Array.isArray(api.templates));
    assert.strictEqual(api.templates.length, specs.length);
    specs.forEach(([id, name, rise, fall, pattern, order], i) => {
        const t = api.templates[i];
        assert.deepStrictEqual([t.id, t.name, t.riseMs, t.fallMs, t.pattern], [id, name, rise, fall, pattern]);
        assert(Array.isArray(t.colors) && t.colors.length === 3);
        for (const color of t.colors) assert(/^#[0-9A-F]{6}$/.test(color));
        const model = api.create(id);
        leg(model, 0, 20, rise, order, true);
        leg(model, rise, 19, fall, order, false);

        model.reset();
        sample(model, 0, 20);
        const half = rise / 2, turn = half + fall / 2;
        const lit = sample(model, half, 20);
        assert.strictEqual(lit.alpha, 0.5);
        continuous(lit, sample(model, half, 19), 'slowing');
        const dim = sample(model, turn, 19);
        assert.strictEqual(dim.alpha, 0.25);
        assert(dim.levels.every((v, j) => v < lit.levels[j]));
        continuous(dim, sample(model, turn, 20), 'accelerating');
        const stale = turn + half, back = sample(model, stale, 20);
        assert.strictEqual(back.alpha, 0.625);
        assert(back.levels.every((v, j) => v > dim.levels[j]));
        continuous(back, sample(model, stale, null), 'waiting');
        assert.strictEqual(sample(model, stale + fall / 2, NaN).alpha, 0.3125);
        sample(model, stale + fall - 0.000001, Infinity);
        assert.strictEqual(sample(model, stale + fall, -1).alpha, 0);
        assert.strictEqual(sample(model, stale + fall, 20).motion, 'accelerating');
        const moving = sample(model, stale + fall + half, 20);
        continuous(moving, sample(model, Infinity, 20), 'waiting');
        assert.strictEqual(sample(model, stale + fall + half + fall, null).alpha, 0);

        model.reset();
        for (let time = 0; time <= 20000; time += 100) {
            const state = sample(model, time, api.demoMph(time));
            if (time >= 7000 && time <= 12000) assert.strictEqual(state.alpha, 1);
            if (time >= 16000) assert.strictEqual(state.alpha, 0);
        }
    });
}

function checkSwitches(api) {
    const model = api.create('unknown');
    sample(model, 0, 20);
    const half = sample(model, 1500, 20.5);
    assert.strictEqual(half.alpha, 0.5);
    assert(half.levels.every(v => v === 0.5));
    model.select('apex');
    continuous(half, sample(model, 1500, 19.4), 'steady');
    assert.strictEqual(sample(model, 2125, 20).alpha, 1);
    assert.strictEqual(sample(model, 2125, 19).motion, 'slowing');
    const braking = sample(model, 2600, 19);
    assert.strictEqual(braking.alpha, 0.5);
    assert(braking.levels[1] > braking.levels[0]);
    model.select('violet');
    continuous(braking, sample(model, 2600, 19.5), 'steady');
    const dim = sample(model, 3300, 19);
    assert(dim.alpha < braking.alpha && dim.levels.every((v, j) => v <= braking.levels[j]));
    model.select('violet');
    assert.strictEqual(sample(model, 4000, 19).alpha, 0);
    model.select('aurora');
    assert.strictEqual(sample(model, 4500, 19).alpha, 0);
    sample(model, 4500, 0);
    model.select('ember');
    assert.strictEqual(sample(model, 5000, 0.8).motion, 'stopped');
    assert.strictEqual(sample(model, 6500, 0).alpha, 0);
    model.reset();
    leg(model, 0, 20, 2400, [0, 1, 2], true);
    model.select('__proto__');
    leg(model, 2400, 19, 1800, [0, 0, 0], false);
}

function check(api) {
    checkTemplates(api);
    checkSwitches(api);
    const model = api.create();
    function step(time, mph, motion, alpha) {
        const result = sample(model, time, mph);
        assert(result.levels.every(v => v === result.alpha));
        assert.strictEqual(result.motion, motion);
        assert(Math.abs(result.alpha - alpha) < 1e-12);
        if (alpha === 0 || alpha === 1) assert.strictEqual(result.alpha, alpha);
    }
    step(0, null, 'waiting', 0);
    step(97, 20, 'accelerating', 0);
    step(597, 19.7, 'steady', 2 / 27);
    step(1597, 20.4, 'steady', 0.5);
    step(3097, 20, 'steady', 1);
    step(3100, 19, 'slowing', 1);
    step(4000, 19.4, 'steady', 0.5);
    step(4000, 21, 'accelerating', 0.5);
    step(5500, 21, 'steady', 0.75);
    step(5400, 21, 'steady', 0.75);
    step(6900, 21, 'steady', 1);
    step(6950, 0, 'stopped', 1);
    step(7850, 0.8, 'stopped', 0.5);
    step(8750, 0, 'stopped', 0);

    model.reset();
    step(0, 10, 'accelerating', 0);
    step(1500, null, 'waiting', 0.5);
    step(2400, NaN, 'waiting', 0.25);
    step(3300, -1, 'waiting', 0);
    step(Infinity, 10, 'waiting', 0);
    step(3400, 13, 'accelerating', 0);
    step(5900, 10, 'accelerating', 25 / 27);
    step(6400, 10, 'steady', 1);
    step(6500, 9, 'slowing', 1);
    step(8300, 9, 'steady', 0);
    model.reset();
    step(3, 0.8, 'stopped', 0);
    assert.strictEqual(api.create().step(0, 20).alpha, 0);

    for (const [time, mph] of [[-1, 0], [0, 0], [3500, 22.5], [7000, 45], [12000, 45],
        [15000, 22.5], [18000, 0], [19999, 0], [23500, 22.5]]) {
        assert.strictEqual(api.demoMph(time), mph);
    }
    for (let t = 0; t <= 20000; t += 100) {
        const { alpha } = model.step(t, api.demoMph(t));
        assert(alpha >= 0 && alpha <= 1);
        if (t === 7000 || t === 11000) assert.strictEqual(alpha, 1);
        if (t === 15000 || t === 20000) assert.strictEqual(alpha, 0);
    }
}

check(require(file));
check(browser.window.AmbientFade);
console.log('Ambient fade OK: CommonJS and classic script');
