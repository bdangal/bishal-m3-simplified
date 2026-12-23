'use strict';
/**
 * Bishal's M3.
 *
 * Home: the M-style header with the Balkan Automotive credit and the vehicle speed.
 * Fuel & Ethanol: ethanol in the tank (the DME's when it answers, else the one set by hand), the
 * fuel level and range, what to put in to land on the target blend, and the engine readings.
 * Cluster: the Perception intro on the cluster pop-up (cluster-intro.js) and the Perception gauge in BMW's
 * widget slot (cluster_widget.js), each on its own connection to the separately installed cluster-render;
 * without it neither does anything.
 * Seat lights (seatlights.js): the seat logos held on through the body controller, from the background entry, only
 * with the switch ON and a record the owner confirmed for this car (docs/seat-lights.md).
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const Car = require('./kit/car');
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const { DidReader } = require('./kit/dids');
const { blend } = require('./blend');
const intro = require('./cluster-intro');
const widget = require('./cluster_widget');
const seatlights = require('./seatlights');
const sidepage = require('./sidepage');
const ambientFade = require('./ambientfade');
const clock = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };

const W = 1600, H = 520;
const INK = { white: '#f3f6fc', muted: '#94a4bb', quiet: '#62738b', blue: '#389cff', red: '#eb405c', corn: '#e8c547', panel: '#101b2b', stripe: ['#6fc3ff', '#1f5cb0', '#eb405c'] };
const KMH_TO_MPH = 0.621371192237334, L_PER_GAL = 3.785411784;
const PAGES = ['Home', 'Fuel & Ethanol', 'Blind Spot', 'Flex Test'];
const COLLECTIONS = Array.from(new Set(ambientFade.templates.map(item => item.collection)));

// DME (0x12) candidates, first that answers wins. 550D is MG1's PROZENT_ALK_KRST: only a flex-fuel flash fills it.
const ETHANOL = [
    { did: '550D', bytes: 1, at: 0, factor: 100 / 255, min: 0, max: 100 },
    { obd: '52', bytes: 1, at: 0, factor: 100 / 255, min: 0, max: 100 },
    { did: 'F452', bytes: 1, at: 0, factor: 100 / 255, min: 0, max: 100 },
];
const IAT = [
    { did: '580F', bytes: 1, at: 0, factor: 0.75, offset: -48, min: -40, max: 150 },
    { obd: '0F', bytes: 1, at: 0, offset: -40, min: -40, max: 150 },
];
const VOLTS = [
    { did: '5853', bytes: 2, at: 0, factor: 0.001, min: 8, max: 16 },
    { obd: '42', bytes: 2, at: 0, factor: 0.001, min: 8, max: 16 },
];
const DEMO = { tankL: 22.7, rangeKm: 245, odoKm: 24855, outsideC: 5, ethanol: 44, iatC: 31, volts: 14.2 };

mgu.run({
    // (every start, with or without the screen; nothing is sent while Seat lights is OFF or unconfirmed)
    background(bg) {
        const seat = seatlights.start(bg);
        let blind = null;
        try { blind = require('./blindspot').start(bg); } catch (e) { bg.log.warn('Blind Spot unavailable: ' + e); }
        let ambient = null;
        try { ambient = require('./ambient').start(bg); } catch (e) { bg.log.warn('Ambient MPH unavailable: ' + e); }
        return { seat, blind, ambient };
    },

    async start(ctx) {
        const { ui, log, settings } = ctx;
        const seat = ctx.background && ctx.background.seat;
        const blind = ctx.background && ctx.background.blind;
        if (seat) ctx.settingsRow({ label: 'Seat lights', value: () => seat.state().note, open: () => seatlights.sheet(settings, seat) });
        const x = {};   // readings Car doesn't keep: { tankL, tankT, rangeKm, odoKm, outsideC, ethanol, ethanolSrc, iatC, volts }
        const car = new Car(ctx, ['speed', 'rpm', 'temps'], {
            'de.bmw.infrastructure.EnvironmentalInformation': { ExteriorTemperature: (v) => {
                const raw = v && v.temperatureExterior; if (typeof raw === 'number' && raw !== 255) x.outsideC = raw * 0.5 - 40;
            } },
            // the sport display's boost: 0.01 bar a step, 0.1 psi on a car set to psi (car_vitals / bimmer-lab hud.js, MIT)
            'de.bmw.infotainment.drivingexcitement.FES': {
                statusSwitchDriveDynamicSport2: (v) => {
                    const raw = v && v.displayBoostPressure;
                    if (typeof raw !== 'number' || raw === 255) return;
                    x.boostPsi = x.pressUnit === 3 ? raw * 0.1 : raw * 0.01 * 14.5038; x.boostT = Date.now();
                },
                // 1-3 Sport, 4-6 Comfort, 7-9 Eco Pro; an M car's FES stays on Comfort, so MDrive wins once it speaks
                statusFESVehicleDynamicSwitchHMI: (v) => {
                    const n = Number(v && v.actualValueModeDrivingExperience);
                    const m = n === 2 ? 'SPORT+' : n >= 1 && n <= 3 ? 'SPORT' : n >= 4 && n <= 6 ? 'COMFORT' : n >= 7 && n <= 9 ? 'ECO PRO' : null;
                    if (m) x.modeFes = m;
                },
            },
            'de.bmw.infotainment.vehicle.Vehicle': { statusNewCurrentUnitsStatusExt: (v) => {
                const p = Number(v && v.unitOfMeasurementAirPressure); if (p >= 1 && p <= 3) x.pressUnit = p;
            } },
            // M Setup's engine mode: 1 Efficient, 2 Sport, 3 Sport+ (bimmer-lab hud.js mEngineModeOf, issue #8)
            'de.bmw.infotainment.misc.MDrive': { controlDisplayMSystems: (v) => {
                let n = v && typeof v === 'object' ? v.controlDisplayEngineMode : v;
                if (typeof n === 'string') n = /^\d+$/.test(n.trim()) ? Number(n.trim()) : { KOMFORT: 1, SPORT: 2, SPORT_PLUS: 3 }[n.trim().toUpperCase()];
                const m = n === 1 ? 'EFFICIENT' : n === 2 ? 'SPORT' : n === 3 ? 'SPORT+' : null;
                if (m) x.modeM = m;
            } },
        });
        // the cluster may not notify the tank level: read it again every 10 s
        ctx.signals.watch('de.bmw.infotainment.KombiIF', '1', { statusRangeTankStatus: (v) => {
            const l = Number(v && v.fluidLevelFuelTank), r = Number(v && v.range), o = Number(v && v.mileageKilometre);
            if (l > 0 && l < 255) { x.tankL = l; x.tankT = Date.now(); }
            if (r >= 0 && r < 4095) x.rangeKm = r;
            if (o >= 0 && o < 16777215) x.odoKm = o;
        } }, log, { pollMs: 10000 }).then((s) => log.info('signal KombiIF' + (s.error ? ' error: ' + s.error : ' subscribed')));

        const ambient = ctx.background && ctx.background.ambient;
        let page = 0, ambientOpen = false, preview = null, simulation = null;
        let template = ambientFade.templates[0], collection, direction, directionUntil = 0;
        function browse(name) {
            // A fresh list per visit invalidates old taps even after wrapping back around.
            collection = ambientFade.templates.filter(item => item.collection === name);
        }
        function resetFade() {
            directionUntil = 0;
            preview.reset();
        }
        function leavePreview() {
            directionUntil = 0;
            preview = simulation = collection = null;
        }
        function previewBlocked(a) {
            return stopped || closing || !!(a && (a.enabled || a.handingBack));
        }
        function checkPreview(a) {
            if (!preview) return;
            if (previewBlocked(a) || (ctx.display && ctx.display.sheet)) leavePreview();
            else if (simulation !== null && a && a.mph > 0) {
                simulation = null;
                resetFade();
            }
        }
        const num = (k, d) => (G.isNum(Number(settings.get(k))) ? Number(settings.get(k)) : d);
        const f = (c) => (G.isNum(c) ? c * 9 / 5 + 32 : null);

        /* ---------- one diagnostic link for Fuel and Flex Test ---------- */
        let link = null, rd = null, busy = false, lastE = 0, ethMiss = 0, logged = false;
        let epoch = 0, stopped = false, closing = false, fuelActive = null;
        let samples = [], reading = false, note = '', attempted = false;
        const demoOn = () => settings.get('demo') === 'on' || car.data().demo;
        const shown = () => !closing && !stopped && ui.isVisible && ui.isVisible('MAIN') && (!ui.hasFocus || ui.hasFocus('MAIN')) && !(ctx.display && ctx.display.sheet);
        function invalidate() {
            leavePreview();
            epoch++;
            if (busy && link) link.cancel();
            fuelActive = null;
            reading = false;
            note = '';
        }
        function visibility(name, on) { if (name === 'MAIN' && !on) invalidate(); }
        if (ui.onVisible) ui.onVisible(visibility);
        if (ui.onFocus) ui.onFocus(visibility);
        if (ctx.onPanic) ctx.onPanic(on => { stopped = on; if (on) invalidate(); });
        if (ctx.app && ctx.app.on) ctx.app.on('shutdown', () => { closing = true; invalidate(); });

        async function connect(retry) {
            if (!link || (retry && link.error)) {
                link = new ReadOnlyDiag(ctx.signals, log);
                // DidReader may try another candidate after a page change.
                rd = new DidReader({ physical: (...args) => fuelActive && fuelActive() ? link.physical(...args) : null }, { ecu: 0x12 });
                try { await link.init(); } catch (e) { link = null; throw e; }
            }
            return link.available;
        }
        async function readFlex(id) {
            const active = () => id === epoch && page === 3 && shown() && !demoOn();
            if (busy || !active()) return;
            busy = reading = attempted = true;
            samples = []; note = '';
            try {
                const available = await connect(true);
                if (!active()) return;
                if (!available) { note = 'No diagnostic link. Check ignition and try again.'; return; }
                link.wake(0x12);
                const rows = await require('./flexprobe').sample(link, active);
                if (active()) {
                    samples = rows;
                    if (rows.length !== 3) note = 'Last sample incomplete / not live. Try again.';
                }
            } catch (e) {
                if (active()) { note = 'Read failed. Check connection and try again.'; log.warn('Flex Test: ' + e); }
            } finally {
                busy = reading = false;
                if (active()) loop.kick();
            }
        }
        function poll() {
            const id = epoch;
            const active = () => page === 1 && id === epoch && shown() && !demoOn();
            if (busy || !active()) return;
            busy = true;
            fuelActive = active;
            (async () => {
                if (!await connect(false) || !active()) return;
                // ethanol every 5 s, once a minute after 3 misses in a row
                if (Date.now() - lastE > (ethMiss >= 3 ? 60000 : 5000)) {
                    lastE = Date.now();
                    const e = await rd.value('ethanol', ETHANOL);
                    if (!active()) return;
                    if (e === null) ethMiss++; else { ethMiss = 0; x.ethanol = e; x.ethanolSrc = DidReader.label(ETHANOL[rd.pick.ethanol]); }
                    if (!logged) { logged = true; log.info('ethanol replies: ' + JSON.stringify(rd.raws)); }
                }
                const iat = await rd.value('iat', IAT);
                if (!active()) return;
                x.iatC = iat;
                const volts = await rd.value('volts', VOLTS);
                if (!active()) return;
                x.volts = volts;
                if (link.silent(0x12)) link.wake(0x12);
            })().catch((e) => log.warn('poll: ' + e)).then(() => { fuelActive = null; busy = false; });
        }
        setInterval(poll, 1000);

        /* ---------- what the page shows ---------- */
        function fuelState(d) {
            const tankGal = num('tankGal', 15.6), tankL = tankGal * L_PER_GAL;
            const src = d.demo ? DEMO : x;
            const liveL = G.isNum(src.tankL) && (d.demo || Date.now() - x.tankT < 120000) && src.tankL <= tankL + 5 ? Math.min(src.tankL, tankL) : null;
            const mode = settings.get('ethanolSource');
            const dmeE = d.demo ? DEMO.ethanol : x.ethanol;
            // a DME 0 % with E10 or better in the tank is its default, not a sensor
            const dmeOk = G.isNum(dmeE) && dmeE >= 5;
            const useDme = mode === 'dme' || (mode !== 'manual' && dmeOk);
            const eNow = useDme ? (G.isNum(dmeE) ? dmeE : null) : num('ethanolNow', 10);
            const eSrc = useDme ? (G.isNum(dmeE) ? (d.demo ? 'DEMO' : 'DME ' + (x.ethanolSrc || '')) : 'DME: NO ANSWER') : 'SET BY HAND';
            return { tankGal, tankL, liveL, eNow, eSrc, useDme, target: num('targetE', 50), flex: num('flexShare', 69), pump: num('pumpShare', 10) };
        }

        /* ---------- Home ---------- */
        function backdrop(cv) {
            cv.fillRect(0, 0, W, H, '#080e18');
            cv.quad([[430, 44], [970, 44], [1290, 520], [750, 520]], '#101b2b');
            cv.quad([[810, 44], [1120, 44], [1440, 520], [1130, 520]], '#172437');
            cv.quad([[1055, 44], [1175, 44], [1495, 520], [1375, 520]], '#1c2c40');
            cv.line(1018, 44, 1338, 520, 1, '#2b3c53');
            cv.line(436, 44, 756, 520, 1, '#1b2c42');
        }
        function mStripe(cv, x0, y, h, colors = INK.stripe, w = 6) {
            colors.forEach((c, i) => {
                const x = x0 + i * (w + 4);
                cv.quad([[x + 8, y], [x + w + 8, y], [x + w, y + h], [x, y + h]], c);
            });
        }
        function drawHome(cv) {
            backdrop(cv);
            const d = car.data();
            mStripe(cv, 48, 80, 40);
            cv.text("BISHAL'S M3", 96, 116, 44, INK.white, { font: 'bold', spacing: 0.4 });
            cv.text('Powered by Balkan Automotive', 98, 152, 24, INK.red);
            cv.fillRect(48, 172, 520, 2, INK.blue);
            cv.text('G80 M3 COMPETITION xDRIVE', 50, 214, 22, INK.muted, { font: 'bold', spacing: 0.3 });

            const mph = G.isNum(d.speed) ? d.speed * KMH_TO_MPH : null;
            cv.text('VEHICLE SPEED', 50, 290, 22, INK.muted, { font: 'bold', spacing: 0.3 });
            const vw = cv.text(G.fmt(mph, 0), 46, 420, 150, G.isNum(mph) ? INK.white : INK.quiet, { font: 'num' });
            cv.text('mph', 60 + vw, 420, 36, INK.muted);
            cv.text(d.demo ? 'DEMO DATA / NOT FROM THE CAR' : G.isNum(mph) ? 'LIVE' : 'WAITING FOR THE CAR', 50, 470, 20, d.demo ? '#d9b675' : INK.quiet, { font: 'bold', spacing: 0.3 });

            // the blend at a glance
            const s = fuelState(d);
            cv.text('ETHANOL', 1552, 290, 22, INK.muted, { align: 'right', font: 'bold', spacing: 0.3 });
            cv.text(G.isNum(s.eNow) ? 'E' + Math.round(s.eNow) : 'E--', 1552, 380, 84, INK.corn, { align: 'right', font: 'bold' });
            cv.text('target E' + s.target + ' / Fuel & Ethanol page', 1552, 420, 20, INK.quiet, { align: 'right' });
            cv.text('v' + ctx.spec.version, 1552, 498, 18, INK.quiet, { align: 'right' });
            G.button(cv, ctx.theme(), 760, 442, 300, 60, 'Ambient MPH', () => { ambientOpen = true; return render(); }, { key: 'ambient:open', primary: true });
            G.button(cv, ctx.theme(), 1100, 450, 260, 52, 'Replay intro', () => { intro.replay(); return render(); }, { key: 'intro' });
        }

        /* ---------- Fuel & Ethanol ---------- */
        function drawFuel(cv, t) {
            const d = car.data(), s = fuelState(d), src = d.demo ? DEMO : x;
            const nowL = s.liveL !== null ? s.liveL : num('tankManual', 4) * L_PER_GAL;
            const nowGal = nowL / L_PER_GAL;
            const step = (k, by, lo, hi, dflt) => () => { settings.set(k, Math.max(lo, Math.min(hi, num(k, dflt) + by))); return render(); };

            // 1. ethanol and the tank
            const P1 = 24, W1 = 520;
            G.panel(cv, t, P1, G.TOP, W1, 468, 'Ethanol in the tank');
            const ew = cv.text(G.isNum(s.eNow) ? 'E' + Math.round(s.eNow) : 'E--', P1 + 24, G.TOP + 150, 104, G.isNum(s.eNow) ? INK.corn : t.dim, { font: 'bold' });
            if (G.isNum(s.eNow)) cv.text(s.eNow.toFixed(1) + ' %', P1 + 40 + ew, G.TOP + 150, 30, t.dim);
            G.pill(cv, t, P1 + W1 - 214, G.TOP + 66, 190, 34, s.eSrc, { color: s.useDme && G.isNum(s.eNow) ? 'accent' : 'warn', size: 16 });
            if (!s.useDme) {
                G.button(cv, t, P1 + W1 - 154, G.TOP + 112, 62, 48, '-', step('ethanolNow', -1, 0, 100, 10), { key: 'eth-' });
                G.button(cv, t, P1 + W1 - 84, G.TOP + 112, 62, 48, '+', step('ethanolNow', 1, 0, 100, 10), { key: 'eth+' });
            }
            // 0..100 with the target marked
            const bx = P1 + 24, bw = W1 - 66, by = G.TOP + 186;
            G.bar(cv, t, bx, by, bw + 18, 70, { value: s.eNow, min: 0, max: 100, step: 25, head: false, color: INK.corn });
            const tx = bx + (s.target / 100) * bw;
            cv.line(tx + 18, by - 10, tx, by + 32, 4, INK.white);
            cv.text('E' + s.target, tx + 10, by - 14, 18, INK.white, { align: 'center', font: 'bold' });

            G.bar(cv, t, bx, G.TOP + 290, bw + 18, 100, { label: 'Fuel', value: nowGal, min: 0, max: s.tankGal, step: s.tankGal / 4, decimals: 1, unit: 'gal',
                labels: [{ value: 0, text: 'E' }, { value: s.tankGal / 2, text: '1/2' }, { value: s.tankGal, text: 'F' }], color: INK.blue });
            const rangeMi = G.isNum(src.rangeKm) ? src.rangeKm * KMH_TO_MPH : null;
            cv.text(Math.round(nowGal / s.tankGal * 100) + ' % of ' + s.tankGal + ' gal' + (s.liveL === null ? ' (set by hand, the car sent none)' : ''), bx, G.TOP + 444, 18, t.dim);
            cv.text('Range ' + G.fmt(rangeMi, 0) + ' mi', P1 + W1 - 24, G.TOP + 444, 22, t.text, { align: 'right', font: 'bold' });
            if (s.liveL === null) {
                G.button(cv, t, P1 + W1 - 154, G.TOP + 272, 62, 40, '-', step('tankManual', -1, 0, s.tankGal, 4), { key: 'tank-' });
                G.button(cv, t, P1 + W1 - 84, G.TOP + 272, 62, 40, '+', step('tankManual', 1, 0, s.tankGal, 4), { key: 'tank+' });
            }

            // 2. the fill-up plan
            const P2 = 560, W2 = 520;
            G.panel(cv, t, P2, G.TOP, W2, 468, 'Fill up to E' + s.target);
            const ok = G.isNum(s.eNow);
            const r = ok ? blend({ tank: s.tankL, now: nowL, nowE: s.eNow, target: s.target, e85: s.flex, pump: s.pump }) : null;
            const gal = (l) => (l / L_PER_GAL).toFixed(1);
            if (!r) cv.text('Set the ethanol in the tank first', P2 + 24, G.TOP + 120, 26, t.dim, { font: 'bold' });
            else if (r.fill <= 0) cv.text(r.why || 'The tank is full', P2 + 24, G.TOP + 120, 26, t.dim, { font: 'bold' });
            else {
                cv.text('FLEX E' + s.flex, P2 + 24, G.TOP + 92, 22, INK.corn, { font: 'bold', spacing: 0.3 });
                const w1 = cv.text(gal(r.e85L), P2 + 24, G.TOP + 172, 80, t.text, { font: 'num' });
                cv.text('gal', P2 + 34 + w1, G.TOP + 172, 28, t.dim);
                cv.text('93 E' + s.pump, P2 + 276, G.TOP + 92, 22, INK.blue, { font: 'bold', spacing: 0.3 });
                const w2 = cv.text(gal(r.pumpL), P2 + 276, G.TOP + 172, 80, t.text, { font: 'num' });
                cv.text('gal', P2 + 286 + w2, G.TOP + 172, 28, t.dim);
                cv.text('Ends at E' + r.result + ' with ' + gal(r.fill) + ' gal in', P2 + 24, G.TOP + 226, 26, r.ok ? t.text : t.warn, { font: 'bold' });
                if (!r.ok) cv.text(r.why.replace('E85', 'flex'), P2 + 24, G.TOP + 256, 20, t.warn);
                else cv.text('Flex first, then 93 to the click.', P2 + 24, G.TOP + 256, 20, t.dim);
            }
            // flex only: the least fuel that reaches the target, for a top-up
            if (ok && s.eNow < s.target && s.flex > s.target) {
                const add = Math.min(s.tankL - nowL, nowL * (s.target - s.eNow) / (s.flex - s.target));
                const res = (nowL * s.eNow + add * s.flex) / (nowL + add);
                cv.fillRect(P2 + 24, G.TOP + 290, W2 - 48, 2, t.track || '#243246');
                cv.text('TOP-UP, FLEX ONLY', P2 + 24, G.TOP + 324, 20, t.dim, { font: 'bold', spacing: 0.3 });
                cv.text(gal(add) + ' gal flex  >  E' + res.toFixed(1), P2 + 24, G.TOP + 360, 28, t.text, { font: 'bold' });
            }
            G.button(cv, t, P2 + 24, G.TOP + 388, 220, 58, 'Filled in', () => { if (r) settings.set('ethanolNow', Math.round(r.result)); return render(); },
                { primary: true, key: 'filled', busy: !r || r.fill <= 0 });
            cv.text('sets the tank to E' + (r ? Math.round(r.result) : '--'), P2 + 260, G.TOP + 424, 18, t.dim);

            // 3. engine and car readings
            const P3 = 1096, W3 = 480;
            G.panel(cv, t, P3, G.TOP, W3, 468, 'Car data');
            const cells = [
                ['Coolant', f(d.coolant), '°F', 0], ['Oil', f(d.oil), '°F', 0],
                ['Intake air', f(src.iatC), '°F', 0], ['Outside', f(src.outsideC), '°F', 0],
                ['Battery', src.volts, 'V', 1], ['Odometer', G.isNum(src.odoKm) ? src.odoKm * KMH_TO_MPH : null, 'mi', 0],
            ];
            cells.forEach((c, i) => {
                const cx = P3 + 24 + (i % 2) * 226, cy = G.TOP + 56 + Math.floor(i / 2) * 136;
                G.readout(cv, t, cx, cy, { label: c[0], value: c[1], unit: c[2], decimals: c[3], size: 58 });
            });
        }

        function drawSide(cv, t) {
            sidepage.draw(cv, t, blind, render);
        }

        function drawAmbient(cv, t) {
            const a = ambient && ambient.model();
            checkPreview(a);
            if (preview) return drawAutomatic(cv, t, a);
            const on = a && a.enabled;
            backdrop(cv);
            mStripe(cv, 48, 76, 34);
            cv.text('AMBIENT MPH', 96, 107, 38, t.text, { font: 'bold' });
            cv.text(on ? 'ON / THIS SESSION' : 'OFF', 414, 104, 23, on ? t.accent : t.dim, { font: 'bold' });
            cv.text((a && G.isNum(a.mph) ? Math.floor(a.mph) : '--') + ' MPH', 800, 106, 33, t.text, { align: 'right', font: 'bold' });
            cv.text('BMW profile ' + (a && G.isNum(a.profile) ? a.profile : '--'), 828, 106, 27, t.text);
            G.button(cv, t, 1080, 62, 212, 62, 'Automatic', () => {
                if (ambientOpen && !preview && (!ui.isVisible || shown()) && !previewBlocked(ambient && ambient.model())) {
                    preview = ambientFade.create(template.id);
                    browse(template.collection);
                }
                return render();
            }, { key: 'ambient:automatic', busy: previewBlocked(a) });
            G.button(cv, t, 1312, 62, 240, 62, 'Back to Home', () => select(0), { key: 'ambient:back' });
            cv.text('While parked, choose a profile in the BMW ambient lighting menu. Return here and assign it to a speed range.', 48, 164, 24, t.text);

            ['<30 MPH', '30–59 MPH', '60+ MPH'].forEach((label, i) => {
                const left = 48 + i * 508, active = a && a.band === i, value = a && a.slots[i];
                cv.fillRect(left, 198, 488, 192, active ? '#203954' : INK.panel);
                cv.fillRect(left, 194, 488, active ? 5 : 2, active ? t.accent : '#43536a');
                cv.text(label, left + 24, 239, 28, t.text, { font: 'bold' });
                if (active) cv.text('CURRENT', left + 464, 237, 21, t.accent, { align: 'right', font: 'bold' });
                cv.text(G.isNum(value) ? 'Profile ' + value : 'Not assigned', left + 24, 293, 38, G.isNum(value) ? t.text : t.dim);
                G.button(cv, t, left + 24, 312, 440, 60, 'Assign ' + label, () => {
                    if (ambientOpen && !preview && ambient.model().canCapture) ambient.capture(i);
                    return render();
                }, { key: 'ambient:assign:' + i, busy: !a || !a.canCapture });
            });
            const status = a ? a.status : 'Ambient lighting unavailable';
            cv.text(status, 48, 444, 25 * Math.min(1, 1080 / cv.textWidth(status, 25)), t.text);
            cv.text('Music sync unavailable', 48, 486, 21, t.dim);
            cv.text(on ? 'Turn off adaptive lighting to preview Automatic.' : 'Automatic: screen preview only. No assignments needed.', 320, 486, 21, on ? t.warn : t.dim);
            G.button(cv, t, 1172, 418, 380, 70, on ? 'Turn off' : 'Enable this session', () => {
                const now = ambient.model();
                if (ambientOpen && !preview && now.enabled === on && (on || now.canEnable)) ambient.toggle();
                return render();
            }, { key: 'ambient:toggle', primary: true, busy: !a || (!on && !a.canEnable) });
        }

        function drawTemplates(cv, t, act) {
            const name = collection[0].collection, index = COLLECTIONS.indexOf(name), count = COLLECTIONS.length;
            const step = by => act(() => browse(COLLECTIONS[(index + by + count) % count]));
            const center = { align: 'center', font: 'bold' };
            G.button(cv, t, 48, 132, 76, 56, '<', step(-1), { key: 'ambient:collection:prev' });
            cv.text('COLLECTION ' + (index + 1) + ' / ' + count, 232, 152, 20, INK.muted, center);
            cv.text(name, 232, 181, 26, t.text, center);
            G.button(cv, t, 340, 132, 76, 56, '>', step(1), { key: 'ambient:collection:next' });
            collection.forEach((item, i) => {
                const y = 196 + i * 64;
                G.chip(cv, t, 48, y, 368, 56, item.name, item === template, act(() => {
                    if (item !== template) {
                        preview.select(item.id);
                        template = item;
                    }
                }), { key: 'ambient:template:' + item.id, maxSize: 24 });
                mStripe(cv, 264, y + 14, 28, item.colors, 22);
            });
        }

        function drawAutomatic(cv, t, a) {
            const session = preview, items = collection, now = clock(), simulated = simulation !== null;
            const act = fn => () => {
                if (preview !== session || collection !== items) return;
                const current = ambient && ambient.model();
                checkPreview(current);
                if (preview) fn(current);
                return render();
            };
            const live = a && G.isNum(a.mph) ? a.mph : null;
            const mph = simulated ? ambientFade.demoMph(now - simulation) : live;
            const state = session.step(now, mph);
            // Between speed samples the filter reports steady. Avoid flashing the label.
            if (state.motion !== 'steady') {
                direction = state.motion;
                directionUntil = now + (direction === 'accelerating' || direction === 'slowing' ? 400 : 0);
            }
            const motion = now < directionUntil ? direction : state.motion;
            const bold = { font: 'bold' }, center = { align: 'center', font: 'bold' };
            cv.fillRect(0, 44, W, H - 44, '#080e18');
            mStripe(cv, 48, 76, 34);
            cv.text('AUTOMATIC', 96, 107, 38, t.text, bold);
            cv.text('Screen preview only', 464, 103, 27, INK.stripe[0], bold);
            cv.text('Does not control vehicle lights', 770, 102, 23, t.dim);
            G.button(cv, t, 1216, 62, 336, 62, 'Back to Ambient MPH', act(leavePreview), { key: 'ambient:return' });

            drawTemplates(cv, t, act);
            const cx = 1012;
            cv.text((mph === null ? '--' : Math.floor(mph)) + ' MPH', 626, 218, 58, t.text, center);
            cv.text(simulated ? 'SIMULATION' : 'LIVE', cx, 166, 23, simulated ? t.warn : INK.stripe[0], center);
            cv.text(motion === 'waiting' ? 'Waiting for speed' : motion[0].toUpperCase() + motion.slice(1), cx, 218, 37, t.text, center);
            cv.text(Math.round(state.alpha * 100) + '%', 1398, 218, 58, t.text, center);
            cv.text('FADE LEVEL', 1398, 166, 20, t.dim, center);

            // Dashboard crease and mirrored door returns. Only the light layers fade.
            const dash = [[720, 288], [764, 272], [1260, 272], [1304, 288]];
            const left = [[480, 366], [566, 318], [700, 291]];
            const strips = [left, dash, left.map(p => [2 * cx - p[0], p[1]])];
            strips.forEach(path => {
                cv.polyline(path, 34, '#111e30');
                cv.polyline(path, 12, '#2b4059');
                cv.polyline(path, 9, '#060b14');
            });
            strips.forEach((path, i) => {
                const color = template.colors[i];
                cv.alpha(state.levels[i]);
                cv.polyline(path, 74, color + '17');
                cv.polyline(path, 42, color + '38');
                cv.polyline(path, 22, color + '66');
                cv.polyline(path, 10, color);
                cv.polyline(path, 4, G.mix(color, '#ffffff', 0.75));
            });
            cv.alpha(1);
            cv.text('ACTIVE / ' + template.collection, cx, 333, 20, INK.stripe[0], center);
            cv.text(template.name, cx, 373, 36, t.text, center);
            cv.text(template.pattern, cx, 407, 25, INK.muted, center);
            const moving = live > 0;
            cv.text(simulated ? 'Simulated speed. Live resumes on motion.' : moving ? 'Stop to simulate a drive.' : 'Simulate acceleration, cruising and braking.', 854, 469, 23, t.dim);
            G.button(cv, t, 480, 428, 336, 66, simulated ? 'Return to live' : 'Simulate drive', act(current => {
                if (simulated === (simulation !== null) && (simulated || !current || !(current.mph > 0))) {
                    simulation = simulated ? null : clock();
                    resetFade();
                }
            }), { key: 'ambient:simulate', primary: true, busy: moving });
        }

        function drawFlex(cv, t) {
            const id = epoch, demo = demoOn(), blocked = stopped || closing || demo;
            const rows = blocked ? [] : samples;
            G.panel(cv, t, 24, G.TOP, 1552, 468, 'DME ethanol / read only');
            const message = stopped || closing ? 'Diagnostics stopped' : demo ? 'Demo active. Turn off demo data to read the car.' :
                reading ? 'Reading DME...' : busy ? 'Waiting for diagnostics' : note || (rows.length ? 'Last sample / not live' : 'No sample yet');
            cv.text(message, 1550, 83, 23, blocked || note ? t.warn : t.text, { align: 'right', font: 'bold' });
            const columns = [52, 300, 550, 930, 1390];
            ['Channel', 'Ethanol', 'Status', 'Raw reply / hex', 'Age'].forEach((s, i) => cv.text(s, columns[i], 142, 20, t.dim));
            ['550D', 'OBD 52', 'F452'].forEach((label, i) => {
                const r = rows[i], y = 206 + 80 * i, value = r && G.isNum(r.value);
                const sec = r && Math.max(0, Math.floor((Date.now() - r.at) / 1000));
                const age = !r ? '--' : sec < 60 ? sec + ' s' : sec < 3600 ? Math.floor(sec / 60) + ' min' : Math.floor(sec / 3600) + ' h';
                cv.line(52, y - 46, 1548, y - 46, 1, '#ffffff22');
                cv.text(r ? r.label : label, columns[0], y, 27, t.text, { font: 'bold' });
                cv.text(value ? r.value.toFixed(1) + '%' : '--', columns[1], y, 36, value ? t.accent : t.dim, { font: 'bold' });
                cv.text(r ? r.status : '--', columns[2], y, 23, r && !value ? t.warn : t.text);
                const raw = r && r.raw || '--';
                cv.text(raw, columns[3], y, 23 * Math.min(1, 430 / cv.textWidth(raw, 23)), t.text);
                cv.text(age, columns[4], y, 23, t.dim);
            });
            cv.text('Compare with the BM3 dashboard. A reply does not verify the sensor.', 52, 462, 22, t.dim);
            G.button(cv, t, 1240, 418, 308, 66, attempted ? 'Read again' : 'Read', () => readFlex(id),
                { key: 'flex:read', primary: true, busy: busy || blocked });
        }

        async function render() {
            if ((reading || (fuelActive && busy)) && (demoOn() || (ctx.display && ctx.display.sheet))) invalidate();
            const t = ctx.theme();
            const cv = ctx.canvas(W, H).clear(t.bg || '#080e18');
            try { [ambientOpen ? drawAmbient : drawHome, drawFuel, drawSide, drawFlex][page](cv, t); } catch (e) { log.warn('draw: ' + (e && e.stack || e)); }
            G.frame(cv, t, PAGES, page, [!ambientOpen && page !== 2 && car.data().demo && { text: 'DEMO' }]);
            await ui.image('MAIN_GFX', cv);
        }

        function select(i) {
            leavePreview();
            ambientOpen = false;
            if (i >= 0 && i < PAGES.length && i !== page) { invalidate(); page = i; }
            if (page === 2 && blind) blind.wake();
            return render();
        }
        ui.onClick('BTN_PAGE', () => select((page + 1) % PAGES.length));
        ui.onClick('BTN_PREV', () => select((page + PAGES.length - 1) % PAGES.length));
        ctx.onTab(select);
        settings.onChange(() => render());
        const loop = ctx.loop('MAIN', 6, render);
        if (ambient) ambient.onChange(() => {
            if (preview) checkPreview(ambient.model());
            if (ambientOpen) loop.kick();
        });
        if (blind) blind.onChange(() => { if (page === 2) loop.kick(); });
        render().then(() => log.info('first frame done')).catch((e) => log.warn('first render: ' + e));

        // the gear is the kit's guess from rpm and speed: no gearbox interface in the manifest
        intro.start(ctx, {});
        widget.start(ctx, { data: () => {
            const d = car.data(), s = fuelState(d), demo = d.demo;
            const fresh = (t) => demo || Date.now() - (t || 0) < 5000;
            return {
                rpm: d.rpm, speed: d.speed, gear: d.gear, coolant: d.coolant, oil: d.oil,
                boost: demo ? 18 * Math.max(0, (d.rpm - 2500) / 4500) : fresh(x.boostT) ? x.boostPsi : null,
                ethanol: s.eNow, fuelPct: s.liveL !== null ? s.liveL / s.tankL * 100 : null,
                mode: x.modeM || x.modeFes || null, demo,
            };
        } });
    },
});
