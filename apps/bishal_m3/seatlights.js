'use strict';
/**
 * seatlights.js - Seat lights (seat_light.js) wired into the app: the owner's settings, the car's state, Stop all and
 * the app's lifecycle. Started from the kit's background entry (impl.background, every start), so with the switch ON
 * the hold runs while the app's process runs, with or without its screen; start(ctx) reuses the handle (ctx.background).
 *
 * Settings (kit settings.json): seatLights (app.json: the switch, the owner's kept intent), demo ('on' never holds), and
 * seatLightsMapping: the record layout the owner confirmed for this car, set on the Seat lights sheet (sheet()). It is
 * not in app.json's schema, so the kit's reset to defaults (safe mode) drops it: unconfirmed again, nothing sent.
 * While the switch is OFF or nothing is confirmed, it opens no diagnostic link and watches no signal.
 *
 * The car's state, as upstream reads it (MIT, grabandrey/idrive-apps seatlights; see NOTICE):
 *   VehicleCondition.statusConditionVehicle   1-3 parked (locked, nobody in it), 5-12 not; else (4, 13+) unknown
 *   CDS.statusEngineSpeed2                    rpm x 4: running from 400 rpm, off at 50 or less
 *   Vehicle2.statusCarSpeed2                  1/64 km/h: a stop is when a refusal while driving is asked again
 */
const { Diag } = require('./kit/diag');
const Car = require('./kit/car');
const { listSheet } = require('./kit/sheet');
const { SeatUds } = require('./seat_uds');
const { SeatLight } = require('./seat_light');

const MAPPING = { l1: 0, l2: 1, l3: 2, l4: 3 };
const CONFIRM = {
    key: 'seatLightsMapping', label: 'Confirmed for this car', type: 'choice', default: 'unverified',
    options: [['unverified', 'Not confirmed (sends nothing)'], ['l1', 'BDC output 45, record 03 2C 01'], ['l2', 'BDC output 45, record 03 00 2C 01'],
        ['l3', 'BDC output 45, record 03 2C 01 00'], ['l4', 'BDC output 45, record 03 2C 00 01']],
};
const KEYS = ['seatLights', 'seatLightsMapping', 'demo'];

/** bg = the kit's background context { app, log, settings, signals, onPanic }; returns { state(), stop(), light } */
function start(bg, opts) {
    const { app, log, settings, signals } = bg;
    const diag = (opts && opts.diag) || new Diag(signals, log);
    diag.quiet = true;
    const uds = new SeatUds(diag, log);
    const light = new SeatLight(Object.assign({ uds, log }, opts && opts.light));
    let linked = false, condSub = null, condKnown = false;

    // the link and the car's state: only once the switch is ON with a confirmed record
    function link() {
        if (linked) return;
        linked = true;
        log.info('seat lights: opening the diagnostic link and the car\'s state');
        diag.on('available', () => light.tick());
        diag.init().then(() => light.tick());
        signals.watch('de.bmw.infotainment.vehicle.CDS', '1', { statusEngineSpeed2: (v) => {
            const raw = v && v.actualValueRPMEngineCrankshaft;
            if (typeof raw !== 'number' || raw === 65535) return;
            if (raw * 0.25 >= 400) light.car({ engine: true }); else if (raw * 0.25 <= 50) light.car({ engine: false });
        } }, log);
        signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', { statusCarSpeed2: (v) => {
            const raw = v && v.speedVehicleCentreOfGravity;
            if (typeof raw === 'number' && raw !== 65535) light.car({ kmh: raw * 0.015625 });
        } }, log, { pollMs: 2000 });
        // (notified only, "s" as upstream: unknown, so nothing held, until the car sends a state)
        signals.watch('de.bmw.infrastructure.VehicleCondition', '1', { VehicleCondition: (v) => {
            // only 1-3 (parked) and 5-12 (not) are known states; 4 and anything else is unknown: never held
            const n = Car.conditionOf(v && v.statusConditionVehicle);
            condKnown = n !== undefined && n !== 4;
            light.car({ locked: condKnown ? n <= 3 : null });
        } }, log).then((s) => {
            condSub = s;
            log.info('seat lights: vehicle state ' + (s.error ? 'not available (' + s.error + '): never held' : 'subscribed'));
        });
        // the provider gone: the state is unknown again (fail safe)
        const t = setInterval(() => { if (condSub && !condSub.available && condKnown) { condKnown = false; light.car({ locked: null }); } }, 2000);
        if (t.unref) t.unref();
    }

    let mapping = settings.get('seatLightsMapping');
    function apply() {
        // checked on every notification: a rollback or reset (kit Settings._replace) installs every value before the
        // first listener runs, so an earlier key's notification already sees the new confirmation
        const now = settings.get('seatLightsMapping');
        if (now !== mapping && settings.get('seatLights') === true) {
            // the confirmation changed under a switch that is ON: OFF, the owner switches on again on purpose
            mapping = now;
            light.setup({ on: false, layout: MAPPING[now] === undefined ? null : MAPPING[now], demo: settings.get('demo') === 'on' });
            settings.set('seatLights', false, 'app');
            return;
        }
        mapping = now;
        const on = settings.get('seatLights') === true, layout = MAPPING[now] === undefined ? null : MAPPING[now];
        if (on && layout !== null) link();
        light.setup({ on, layout, demo: settings.get('demo') === 'on' });
    }
    settings.onChange((key) => { if (KEYS.indexOf(key) >= 0) apply(); });
    light.on('giveup', () => { if (settings.get('seatLights') === true) settings.set('seatLights', false, 'app'); });
    if (bg.onPanic) bg.onPanic((on) => light.panic(on));
    if (app && app.on) app.on('shutdown', () => light.stop());
    apply();
    log.info('seat lights: switch ' + (settings.get('seatLights') === true ? 'ON' : 'OFF') + ', record ' + (mapping || 'unverified'));
    return { state: () => light.state, stop: () => light.stop(), light };
}

/**
 * The Seat lights sheet (a kit settings row's open(), GPU renderer only): the confirmation, offered while the switch
 * is OFF, and what it does now. Without the renderer there is no way to confirm, so nothing is ever sent.
 */
function sheet(settings, seat) {
    const off = () => settings.get('seatLights') !== true;
    const one = {
        schema: [CONFIRM],
        get: (k) => (k === CONFIRM.key ? settings.get(k) || CONFIRM.default : settings.get(k)),
        set: (k, v, by) => settings.set(k, v, by),
        shown: () => off(),
        display: (k) => { const o = CONFIRM.options.find((x) => x[0] === one.get(k)); return o ? o[1] : String(one.get(k)); },
    };
    return listSheet(one, 'Seat lights', { extra: () => [
        { label: 'Now', value: () => seat.state().note },
        off() ? { label: 'Confirm only what you verified on this car (docs/seat-lights.md)', value: '' }
            : { label: 'Switch Seat lights OFF to change the confirmation', value: '' },
    ] });
}

module.exports = { start, sheet, MAPPING, CONFIRM };
