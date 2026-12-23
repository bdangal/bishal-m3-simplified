(function () {
    'use strict';

    const GAP = 2500, DEADBAND = 0.75;
    const templates = [
        { id: 'glacier', name: 'Glacier', colors: ['#388CFF', '#57F5FF', '#388CFF'], riseMs: 3000, fallMs: 1800, pattern: 'Together' },
        { id: 'apex', name: 'M Apex', colors: ['#62CCFF', '#426BFF', '#FF3245'], riseMs: 1250, fallMs: 950, pattern: 'Dash first' },
        { id: 'aurora', name: 'Aurora', colors: ['#17EB91', '#BAFFEB', '#13E2D0'], riseMs: 3800, fallMs: 2400, pattern: 'Doors first' },
        { id: 'ember', name: 'Ember', colors: ['#FF3D2E', '#FF801F', '#FFCA36'], riseMs: 2400, fallMs: 3100, pattern: 'Left sweep' },
        { id: 'violet', name: 'Violet Hour', colors: ['#9466FF', '#FF45B8', '#CF57FF'], riseMs: 4600, fallMs: 2800, pattern: 'Right sweep' },
    ];
    templates.forEach(t => { Object.freeze(t.colors); Object.freeze(t); });
    Object.freeze(templates);
    const delays = {
        glacier: [0, 0, 0],
        apex: [0.25, 0, 0.25],
        aurora: [0, 0.25, 0],
        ember: [0, 0.125, 0.25],
        violet: [0.25, 0.125, 0],
    };

    function templateFor(id) {
        return templates.find(t => t.id === id) || templates[0];
    }

    function ease(from, target, t) {
        if (t <= 0) return from;
        if (t >= 1) return target;
        // Ease the remaining fraction on fade-out to avoid rounding below zero.
        const x = target ? t : 1 - t;
        const weight = x * x * (3 - 2 * x);
        return target ? from + (1 - from) * weight : from * weight;
    }

    function create(id) {
        let template = templateFor(id);
        let last, anchor, stopped, alpha, from, target, elapsed;
        let levels, zoneFrom, zoneStart;
        const duration = () => target ? template.riseMs : template.fallMs;
        function reset() {
            last = anchor = null;
            stopped = true;
            alpha = from = target = elapsed = zoneStart = 0;
            levels = zoneFrom = [0, 0, 0];
        }
        function select(id) {
            const next = templateFor(id);
            if (next === template) return;
            // Keep the master phase; start the new pattern at the current zone levels.
            zoneFrom = levels;
            zoneStart = elapsed / duration();
            template = next;
            elapsed = zoneStart * duration();
        }
        function advance(dt) {
            const ms = duration();
            if (dt <= 0 || elapsed >= ms) return;
            elapsed = Math.min(ms, elapsed + dt);
            const t = elapsed / ms;
            alpha = ease(from, target, t);
            const phase = (t - zoneStart) / (1 - zoneStart);
            const offsets = delays[template.id], stagger = Math.max(...offsets);
            levels = offsets.map((offset, i) => {
                const wait = target ? offset : stagger - offset;
                return ease(zoneFrom[i], target, (phase - wait) / (1 - stagger));
            });
        }
        function step(nowMs, mph) {
            let dt = 0;
            if (Number.isFinite(nowMs)) {
                if (last !== null) dt = nowMs - last;
                last = nowMs;
            } else mph = null;
            advance(dt);

            if (dt >= GAP) { anchor = null; stopped = true; }
            let motion, next = target;
            if (!Number.isFinite(mph) || mph < 0) {
                motion = 'waiting';
                next = 0;
                anchor = null;
                stopped = true;
            } else if (mph <= 0.5 || (stopped && mph < 1)) {
                motion = 'stopped';
                next = 0;
                anchor = null;
                stopped = true;
            } else {
                stopped = false;
                if (anchor === null || mph - anchor >= DEADBAND) {
                    motion = 'accelerating';
                    next = 1;
                    anchor = mph;
                } else if (anchor - mph >= DEADBAND) {
                    motion = 'slowing';
                    next = 0;
                    anchor = mph;
                } else motion = 'steady';
            }
            if (next !== target) {
                from = alpha;
                zoneFrom = levels;
                target = next;
                elapsed = zoneStart = 0;
            }
            return { alpha, motion, levels: levels.slice() };
        }
        reset();
        return { step, reset, select };
    }

    function demoMph(elapsedMs) {
        const t = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) % 20000 : 0;
        if (t < 7000) return 45 * t / 7000;
        if (t < 12000) return 45;
        if (t < 18000) return 45 * (18000 - t) / 6000;
        return 0;
    }

    const api = { templates, create, demoMph };
    if (typeof module === 'object' && module && module.exports) module.exports = api;
    else if (typeof window !== 'undefined') window.AmbientFade = api;
}());
