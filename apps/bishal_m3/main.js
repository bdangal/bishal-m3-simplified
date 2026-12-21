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

const W = 1600, H = 520;
const INK = { white: '#f3f6fc', muted: '#94a4bb', quiet: '#62738b', blue: '#389cff', red: '#eb405c', corn: '#e8c547', panel: '#101b2b', stripe: ['#6fc3ff', '#1f5cb0', '#eb405c'] };
const KMH_TO_MPH = 0.621371192237334, L_PER_GAL = 3.785411784;
const PAGES = ['Home', 'Fuel & Ethanol', 'Blind Spot'];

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
        return { seat, blind };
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

        let page = 0;
        const num = (k, d) => (G.isNum(Number(settings.get(k))) ? Number(settings.get(k)) : d);
        const f = (c) => (G.isNum(c) ? c * 9 / 5 + 32 : null);

        /* ---------- DME reads, only while Fuel & Ethanol is shown ---------- */
        let link = null, rd = null, busy = false, lastE = 0, ethMiss = 0, logged = false, drawnAt = 0;
        function poll() {
            // drawnAt: the screen is up (the loop draws only while it is visible)
            if (page !== 1 || busy || car.data().demo || Date.now() - drawnAt > 3000) return;
            if (!link) {
                link = new ReadOnlyDiag(ctx.signals, log);
                rd = new DidReader(link, { ecu: 0x12 });
                link.init().catch((e) => log.warn('diag: ' + e));
            }
            if (!link.available) return;
            busy = true;
            (async () => {
                // ethanol every 5 s, once a minute after 3 misses in a row
                if (Date.now() - lastE > (ethMiss >= 3 ? 60000 : 5000)) {
                    lastE = Date.now();
                    const e = await rd.value('ethanol', ETHANOL);
                    if (e === null) ethMiss++; else { ethMiss = 0; x.ethanol = e; x.ethanolSrc = DidReader.label(ETHANOL[rd.pick.ethanol]); }
                    if (!logged) { logged = true; log.info('ethanol replies: ' + JSON.stringify(rd.raws)); }
                }
                x.iatC = await rd.value('iat', IAT);
                x.volts = await rd.value('volts', VOLTS);
                if (link.silent(0x12)) link.wake(0x12);
            })().catch((e) => log.warn('poll: ' + e)).then(() => { busy = false; });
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
        function mStripe(cv, x0, y, h) {
            INK.stripe.forEach((c, i) => cv.quad([[x0 + i * 10 + 8, y], [x0 + i * 10 + 14, y], [x0 + i * 10 + 6, y + h], [x0 + i * 10, y + h]], c));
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

        async function render() {
            drawnAt = Date.now();
            const t = ctx.theme();
            const cv = ctx.canvas(W, H).clear(t.bg || '#080e18');
            try { [drawHome, drawFuel, drawSide][page](cv, t); } catch (e) { log.warn('draw: ' + (e && e.stack || e)); }
            G.frame(cv, t, PAGES, page, [page !== 2 && car.data().demo && { text: 'DEMO' }]);
            await ui.image('MAIN_GFX', cv);
        }

        function select(i) {
            if (i >= 0 && i < PAGES.length) page = i;
            if (page === 2 && blind) blind.wake();
            return render();
        }
        ui.onClick('BTN_PAGE', () => select((page + 1) % PAGES.length));
        ui.onClick('BTN_PREV', () => select((page + PAGES.length - 1) % PAGES.length));
        ctx.onTab(select);
        settings.onChange(() => render());
        const loop = ctx.loop('MAIN', 6, render);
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
