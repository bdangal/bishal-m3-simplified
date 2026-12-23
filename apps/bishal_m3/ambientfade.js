(function () {
    'use strict';

    const GAP = 2500, DEADBAND = 0.75;
    const templates = [
        { id: 'glacier', name: 'Glacier', colors: ['#388CFF', '#57F5FF', '#388CFF'], riseMs: 3000, fallMs: 1800, pattern: 'Together', collection: 'Originals' },
        { id: 'apex', name: 'M Apex', colors: ['#62CCFF', '#426BFF', '#FF3245'], riseMs: 1250, fallMs: 950, pattern: 'Dash first', collection: 'Originals' },
        { id: 'aurora', name: 'Aurora', colors: ['#17EB91', '#BAFFEB', '#13E2D0'], riseMs: 3800, fallMs: 2400, pattern: 'Doors first', collection: 'Originals' },
        { id: 'ember', name: 'Ember', colors: ['#FF3D2E', '#FF801F', '#FFCA36'], riseMs: 2400, fallMs: 3100, pattern: 'Left sweep', collection: 'Originals' },
        { id: 'violet', name: 'Violet Hour', colors: ['#9466FF', '#FF45B8', '#CF57FF'], riseMs: 4600, fallMs: 2800, pattern: 'Right sweep', collection: 'Originals' },

        { id: 'redline', name: 'Redline', colors: ['#ED1653', '#FF4921', '#FF2242'], riseMs: 1000, fallMs: 1050, pattern: 'Dash left', collection: 'Motorsport' },
        { id: 'pitlane', name: 'Pit Lane', colors: ['#FFE447', '#F5FAFF', '#FFB515'], riseMs: 1450, fallMs: 1200, pattern: 'Left first', collection: 'Motorsport' },
        { id: 'slipstream', name: 'Slipstream', colors: ['#00D4FF', '#3664FF', '#A3F0FF'], riseMs: 1700, fallMs: 1100, pattern: 'Right cross', collection: 'Motorsport' },
        { id: 'chicane', name: 'Chicane', colors: ['#ACFF26', '#00EB9D', '#FFF154'], riseMs: 1550, fallMs: 1300, pattern: 'Dash right', collection: 'Motorsport' },
        { id: 'victory', name: 'Victory', colors: ['#FFB638', '#FFE5A3', '#FF485F'], riseMs: 2000, fallMs: 1550, pattern: 'Right last', collection: 'Motorsport' },

        { id: 'neon', name: 'Neon Alley', colors: ['#06F2FF', '#FF3798', '#715BFF'], riseMs: 1850, fallMs: 1450, pattern: 'Left cross', collection: 'After Dark' },
        { id: 'blacklight', name: 'Blacklight', colors: ['#6D4BFF', '#AD53FF', '#527BFF'], riseMs: 3150, fallMs: 2000, pattern: 'Right first', collection: 'After Dark' },
        { id: 'velvet', name: 'Velvet', colors: ['#CD266B', '#FF7094', '#9F42C8'], riseMs: 3650, fallMs: 2700, pattern: 'Left last', collection: 'After Dark' },
        { id: 'moonrise', name: 'Moonrise', colors: ['#6B84DF', '#E6F2FF', '#79B1FE'], riseMs: 4250, fallMs: 3000, pattern: 'Dash first', collection: 'After Dark' },
        { id: 'synth', name: 'Synthwave', colors: ['#FF5478', '#A43EFF', '#1CD4FF'], riseMs: 2200, fallMs: 1650, pattern: 'Right sweep', collection: 'After Dark' },

        { id: 'dawn', name: 'First Light', colors: ['#FF94A1', '#FFE2BD', '#B4ABFF'], riseMs: 4400, fallMs: 2900, pattern: 'Dash left', collection: 'Horizon' },
        { id: 'lagoon', name: 'Lagoon', colors: ['#1C97F2', '#24EED4', '#B6FFD5'], riseMs: 3250, fallMs: 2100, pattern: 'Left sweep', collection: 'Horizon' },
        { id: 'mirage', name: 'Mirage', colors: ['#FFB071', '#FFDF80', '#84DAFF'], riseMs: 2700, fallMs: 1750, pattern: 'Right cross', collection: 'Horizon' },
        { id: 'sundown', name: 'Sundown', colors: ['#FFBE47', '#FF5F52', '#BD47BE'], riseMs: 4000, fallMs: 3050, pattern: 'Right first', collection: 'Horizon' },
        { id: 'twilight', name: 'Twilight', colors: ['#475CFF', '#8C9CFF', '#45CDFF'], riseMs: 3550, fallMs: 2600, pattern: 'Doors first', collection: 'Horizon' },

        { id: 'copper', name: 'Copper', colors: ['#D85A33', '#FFC099', '#EA8E4D'], riseMs: 2850, fallMs: 2250, pattern: 'Left first', collection: 'Elements' },
        { id: 'jade', name: 'Jade', colors: ['#08BB86', '#85FFAF', '#11D399'], riseMs: 3400, fallMs: 2450, pattern: 'Right last', collection: 'Elements' },
        { id: 'plasma', name: 'Plasma', colors: ['#FF4473', '#FFF284', '#B06CFF'], riseMs: 1350, fallMs: 1000, pattern: 'Dash right', collection: 'Elements' },
        { id: 'titanium', name: 'Titanium', colors: ['#8DADC9', '#F0FAFF', '#AECDE0'], riseMs: 2500, fallMs: 1850, pattern: 'Doors first', collection: 'Elements' },
        { id: 'opal', name: 'Opal', colors: ['#6AF4EA', '#FFBDE4', '#C0B2FF'], riseMs: 4150, fallMs: 2850, pattern: 'Left cross', collection: 'Elements' },
    ];
    templates.forEach(t => { Object.freeze(t.colors); Object.freeze(t); });
    Object.freeze(templates);
    const delays = {
        glacier: [0, 0, 0],
        apex: [0.25, 0, 0.25],
        aurora: [0, 0.25, 0],
        ember: [0, 0.125, 0.25],
        violet: [0.25, 0.125, 0],

        redline: [0.0625, 0, 0.1875],
        pitlane: [0, 0.1875, 0.1875],
        slipstream: [0.125, 0.3125, 0],
        chicane: [0.25, 0, 0.125],
        victory: [0, 0, 0.25],

        neon: [0, 0.25, 0.125],
        blacklight: [0.25, 0.25, 0],
        velvet: [0.25, 0, 0],
        moonrise: [0.1875, 0, 0.1875],
        synth: [0.3125, 0.1875, 0],

        dawn: [0.1875, 0, 0.3125],
        lagoon: [0, 0.0625, 0.1875],
        mirage: [0.0625, 0.1875, 0],
        sundown: [0.1875, 0.1875, 0],
        twilight: [0, 0.3125, 0],

        copper: [0, 0.3125, 0.3125],
        jade: [0, 0, 0.1875],
        plasma: [0.1875, 0, 0.0625],
        titanium: [0, 0.1875, 0],
        opal: [0, 0.3125, 0.1875],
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
