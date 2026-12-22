'use strict';
/**
 * blindspot.js - Blind Spot: with the turn signal on in D, the side camera of that side on the cluster's map area, from
 * the kit's background entry. The state and the wiring of szs-blindspot's main.js (MIT, see NOTICE), without its page.
 *
 *   const side = require('./blindspot').start(bg);      bg = the kit's background ctx; never throws
 *   side.model()   upstream main.js model(): { act: { test, step, reset }, now, turn, turnSeen, speed, stage, active, cam,
 *                  program, state, view, mirror, own, cfg } plus awake, blocked (null | 'stop' | 'quiet') and
 *                  laneWarning: { left, right }, laneAlert: { side, reports, matches }; wakes it
 *   side.onChange(fn) -> unsubscribe     side.wake()     side.quiet(on)     side.stop() -> promise     side.status()
 *
 * Contract with the page: .scratch/backendbs/contract.txt. Changes from upstream, all toward doing less:
 *  - asleep (no watch, no socket, no timer) until the setting active is true, the page asks for the model, a test is
 *    asked, or the memo says a view or client of this app was left over from a crash (then it is given back); with
 *    Driver profiles each its own, only who is signed in is watched, so a profile that has it on switches it on;
 *  - active counts only when it is true (a missing key is off) and the app.json default is false;
 *  - the test only standing still with a speed the car sent, a known gear, no hazard lights (blinddecide.js);
 *  - leaving D, R, the hazard lights, switched off, Stop all and quiet() give the camera back at once, not after keepMs.
 * The camera is only ever asked through ICAM2Proxy / XView3D (blindcamsvc.js) and drawn by the separate video program
 * (blindlink.js); nothing here touches cluster-render, the gauge or the intro.
 */
const fs = require('fs');
const path = require('path');
const cfg = require('./blindconfig');
const T = require('./blindturn');
const { createDrive } = require('./blinddrive');
const { createDecider } = require('./blinddecide');
const { createCamera } = require('./blindcamera');
const { createService } = require('./blindcamsvc');
const { createLink } = require('./blindlink');
const { createView } = require('./blindview');
const { createDrivers } = require('./blinddrivers');

const LIGHT = 'de.bmw.body.Light';
const LATERAL = 'de.bmw.dass.driverassistanceapplications.LateralCollisionAvoidance';
const LANE_WARNING_MS = 2000;   // subscription only: silence is not a fresh report
const SESSION = 'de.bmw.infotainment.personalization.SessionManager';
const TICK_MS = 200;              // the lease, the asks, the holds; a signal or R acts at once
const PLACE = { box: { x: 0, y: 0, w: cfg.map.w, h: cfg.map.h } };       // the whole map
const RELEASE = ['off', 'gear', 'hazard', 'reverse', 'stop', 'quiet'];
const SIDES = ['left', 'right'];

// Signal and warning codes: Redline hud-signals.js blindOf() (#331, idrive7-apps 568ac70042cf7b05a0362bf5136426ac236cb0cc).
function laneLevel(v, side) {
    if (v === 0) return 'inactive';   // no warning reported, not a clear lane
    if (v === 1 || v === 'WARNING_' + side) return 'warning';
    if (v === 2 || v === 3 || v === 'ACUTE_WARNING_' + side) return 'acute';
    return 'unknown';
}
const noLaneWarning = () => ({ left: 'unknown', right: 'unknown' });

/** bg = { app, log, settings, signals, spec, dataDir, onPanic }; opts (tests): { net, bootFile } */
function start(bg, opts) {
    const o = opts || {};
    const { app, log, settings, signals } = bg;
    const guard = (name, fn) => function () {
        try { return fn.apply(this, arguments); } catch (e) { log.error('blind spot: error in ' + name + ': ' + (e && e.stack || e)); return undefined; }
    };
    const get = (k) => settings.get(k);
    const dir = bg.dataDir || null;
    const file = (n) => (dir ? path.join(dir, 'blind-' + n + '.json') : null);
    const memoFile = file('camera');
    let memo = null;
    try { if (memoFile && fs.existsSync(memoFile)) memo = JSON.parse(fs.readFileSync(memoFile, 'utf8')); } catch (e) { log.warn('blind spot: camera memo not read: ' + e.message); }
    // a client and a view left over are this app's only until the head unit starts again: then the numbers are given anew
    let boot = null;
    try { boot = fs.readFileSync(o.bootFile || '/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch (e) { /* not on the head unit */ }
    if (memo && (memo.boot || null) !== boot) memo = { way: memo.way };
    const saveMemo = (m) => {
        if (!memoFile) return;
        try { fs.writeFileSync(memoFile + '.tmp', JSON.stringify(Object.assign({ boot }, m))); fs.renameSync(memoFile + '.tmp', memoFile); } catch (e) { log.warn('blind spot: camera memo not saved: ' + e.message); }
    };

    const view = createView({ file: file('view'), log });
    const drivers = createDrivers({ file: file('drivers'), log, guestAfterMs: cfg.guestAfterMs });
    const decide = createDecider(cfg);
    const own = () => get('drivers') === 'own';
    const active = () => get('active') === true;
    let awake = false, over = false, panic = false, hush = false;
    let drive = null, cam = null, link = null, turn = null, turnAt = 0;
    let now0 = { side: null, why: 'off', test: false }, said = '', following = false;
    const timers = [], fns = [];
    const blocked = () => (panic ? 'stop' : hush ? 'quiet' : null);
    const every = (fn, ms) => { const t = setInterval(fn, ms); if (t.unref) t.unref(); timers.push(t); };

    let queued = false;
    const tell = guard('changed', () => { queued = false; fns.slice().forEach((fn) => guard('onChange', fn)()); });
    function changed() { if (!queued && fns.length) { queued = true; setTimeout(tell, 0); } }

    let laneWarning = noLaneWarning(), laneAt = null, laneTimer = null, laneWatch = null;
    let alertSide = null, reports = 0, matches = 0;
    function updateLaneAlert(stage) {
        const level = laneWarning[turn];
        const side = !over && !blocked() && get('demo') !== 'on' && !now0.test && stage === 'D' && laneFresh() &&
            (level === 'warning' || level === 'acute') ? turn : null;
        if (side === alertSide) return;
        alertSide = side;
        if (side) matches++;
        changed();
    }
    function setLaneWarning(next) {
        if (next.left !== laneWarning.left || next.right !== laneWarning.right) { laneWarning = next; changed(); }
    }
    function resetLaneWarning() {
        clearTimeout(laneTimer);
        laneTimer = laneAt = null;
        setLaneWarning(noLaneWarning());
        updateLaneAlert();
    }
    const watchLaneWarning = guard('lane warning watch', () => {
        signals.watch(LATERAL, '1', { lateralCollisionAvoidanceQualifiers: guard('lane warning', (v) => {
            if (over) return;
            const w = v && typeof v === 'object' && !Array.isArray(v) ? v.statusLaneChangeWarning : null;
            if (!w || typeof w !== 'object' || Array.isArray(w)) { resetLaneWarning(); return; }
            clearTimeout(laneTimer);
            if (!laneFresh()) updateLaneAlert();
            laneAt = process.hrtime();
            const next = { left: laneLevel(w.statusLaneChangeWarningLeft, 'LEFT'), right: laneLevel(w.statusLaneChangeWarningRight, 'RIGHT') };
            SIDES.forEach((side) => { if (next[side] !== 'unknown') { reports++; changed(); } });
            setLaneWarning(next);
            updateLaneAlert(drive.get().stage);
            laneTimer = setTimeout(resetLaneWarning, LANE_WARNING_MS);
            if (laneTimer.unref) laneTimer.unref();
        }) }, log).then(guard('lane warning watch result', (s) => {
            if (over || s.error) {
                if (s.shutdown) s.shutdown();
                if (s.error && !over) { resetLaneWarning(); log.warn('blind spot: lane warning: ' + s.error); }
            } else laneWatch = s;
        }), (e) => { if (!over) { resetLaneWarning(); log.warn('blind spot: lane warning: ' + e); } });
    });
    function laneFresh() {
        if (!laneAt) return false;
        const age = process.hrtime(laneAt);
        return age[0] * 1000 + age[1] / 1e6 < LANE_WARNING_MS;
    }

    /* ---------- what to show ---------- */
    const tick = guard('tick', () => {
        if (!awake || over) return;
        const t = Date.now(), d = drive.get();
        const at = { active: active(), turn, stage: d.stage, speed: d.speed, minSpeed: Number(get('minSpeed')) || 0, holdMs: (Number(get('hold')) || 0) * 1000 };
        const block = blocked();
        if (block) {
            decide.test(null, t);
            decide.step(Object.assign({}, at, { active: false }), t);       // a hold from before is not taken up again
            now0 = { side: null, why: block, test: false };
        } else now0 = decide.step(at, t);
        updateLaneAlert(d.stage);
        const release = RELEASE.indexOf(now0.why) >= 0;
        const driving = d.stage === 'D';
        // without the video program there is nothing to show: the camera unit is left alone
        const up = link.up();
        cam.tick({ ready: !release && up && ((driving && at.active) || now0.test), side: up ? now0.side : null, always: get('ready') === 'always', release }, t);
        // the program draws only frames of this side, so it may wait for the camera unit to change over
        link.tick(now0.side ? Object.assign({ camera: now0.side, mirror: get('mirror') === true }, PLACE, view.get()) : null, t);
        const key = now0.side + '|' + now0.why + '|' + cam.status().phase;
        if (key !== said) { said = key; log.info('blind spot: show ' + (now0.side || 'nothing') + ' (' + now0.why + '), camera ' + cam.status().phase); changed(); }
    });

    /* ---------- the car, the camera, the video program: only once wanted ---------- */
    function wake() {
        if (awake || over) return;
        awake = true;
        log.info('blind spot: awake (' + (active() ? 'switched on' : 'switched off') + ')');
        const seen = [];
        // a test ends with the speed's report, not at the next tick
        drive = createDrive({ signals, log, guard, onStage: () => tick(), onSpeed: (s) => { if (now0.test && s !== 0) tick(); } });
        signals.watch(LIGHT, '1', { StatusFunctionsIndicators: guard('turn signal', (v) => {
            const raw = T.rawOf(v);
            if (seen.length < 30 && seen.indexOf(String(raw)) < 0) { seen.push(String(raw)); log.info('blind spot: turn signal: the car sends ' + JSON.stringify(raw)); }
            const t = T.turnOf(v);
            turnAt = Date.now();
            if (t !== turn) { turn = t; tick(); }
        }) }, log).then(guard('turn watch', (s) => { if (s.error) log.warn('blind spot: turn signal: ' + s.error); }), (e) => log.warn('blind spot: turn signal: ' + e));
        const svc = createService({ signals, log, guard, onState: (which, v) => { if (cam) cam.state(which, v); } });
        cam = createCamera({ svc, cfg, log, memo, onMemo: saveMemo });
        link = createLink({ cfg, log, guard, app: (bg.spec && bg.spec.id) || 'bishal_m3', net: o.net, onState: guard('program state', () => changed()) });
        every(tick, TICK_MS);
        profiles();
        every(guard('status', () => log.info('blind spot: status ' + JSON.stringify(status()))), cfg.statusLogMs);
        watchLaneWarning();
        tick(); changed();
    }
    /** The driver profile: each has its own switch, the one in the menu is that of who is signed in. */
    let watching = false;
    function profiles() {
        if (watching || over) return;
        watching = true;
        const another = (is) => { if (is) { log.info('blind spot: driver profile ' + drivers.who()); follow(); } };
        const onSession = guard('signed in', (v) => another(drivers.seen(v, Date.now())));
        every(guard('guest', () => another(drivers.settle(Date.now()))), 1000);
        signals.watch(SESSION, SESSION, { currentUserAccountReference: onSession }, log, { pollMs: 30000 }).then(guard('session', (s) => {
            if (s.error) log.warn('blind spot: driver profile: ' + s.error);
            if (s.proxy && signals.on) signals.on(s.proxy, 'currentUserOnChange', onSession, log).catch((e) => log.warn('blind spot: driver profile: ' + e));
        }), (e) => log.warn('blind spot: driver profile: ' + e));
    }
    const follow = guard('driver profile', () => {
        const now = active();
        if (!own() || drivers.choice(now) === now) return;
        log.info('blind spot: driver profile: the camera is ' + (now ? 'off' : 'on') + ' for this one');
        following = true;
        try { settings.set('active', !now, 'app'); } finally { following = false; }
    });

    function status() {
        return { show: now0, cam: cam ? cam.status() : null, program: !!link && link.up(), state: link ? link.state() : null };
    }
    function stop() {
        if (over) return Promise.resolve();
        // the platform stops the app 200 ms after 'shutdown': hidden and the camera given back first
        const back = cam ? cam.release().catch(() => {}) : Promise.resolve();
        if (link) link.close();
        over = true;
        resetLaneWarning();
        if (laneWatch && laneWatch.shutdown) laneWatch.shutdown();
        timers.forEach((t) => clearInterval(t));
        now0 = { side: null, why: 'off', test: false };
        log.info('blind spot: stopped');
        return back;
    }

    const acts = {
        test: guard('test', (side) => {
            wake();
            if (over || !awake) return null;
            const d = drive.get();
            const may = SIDES.indexOf(side) >= 0 && link.up() && !blocked();
            // switching the test off is always taken
            const r = decide.test(may ? side : null, Date.now(), { turn, stage: d.stage, speed: d.speed });
            tick(); changed();
            return r;
        }),
        step: guard('step', (k, dir2) => { const s = view.step(k, dir2 > 0 ? 1 : -1); if (s) { tick(); changed(); } return s; }),
        reset: guard('reset', () => { view.reset(); tick(); changed(); }),
    };
    function model() {
        wake();
        const d = drive ? drive.get() : {};
        const fresh = laneFresh();
        return { act: acts, now: now0, turn, turnSeen: turnAt > 0, speed: d.speed, stage: d.stage, active: active(), cam: cam ? cam.status() : { phase: 'idle' },
            program: !!link && link.up(), state: link ? link.state() : null, view: view.get(), mirror: get('mirror') === true, own: own(), cfg, awake, blocked: blocked(), laneWarning: fresh ? Object.assign({}, laneWarning) : noLaneWarning(),
            laneAlert: { side: fresh ? alertSide : null, reports, matches } };
    }

    settings.onChange(guard('settings', (k) => {
        if (k === 'active' && active()) wake();
        if (k === 'drivers' && own()) profiles();
        // switched by the one signed in, or just given to each: that one keeps it as it stands
        if (own() && (k === 'drivers' || (k === 'active' && !following))) drivers.switched(active());
        tick(); changed();
    }));
    if (bg.onPanic) bg.onPanic(guard('stop all', (on) => { panic = !!on; tick(); changed(); }));
    if (app && app.on) app.on('shutdown', guard('shutdown', stop));
    process.on('exit', () => { try { if (link) link.close(); } catch (e) { /* exiting */ } });

    if (own()) profiles();
    if (active() || (memo && ((memo.mine && memo.mine.length) || (memo.cookie !== undefined && memo.cookie !== null)))) wake();
    log.info('blind spot: ' + (active() ? 'switched on' : 'switched off') + (awake ? '' : ', asleep'));

    return {
        model, wake, stop, status,
        quiet: guard('quiet', (on) => { hush = !!on; tick(); changed(); }),
        onChange(fn) { fns.push(fn); return () => { const i = fns.indexOf(fn); if (i >= 0) fns.splice(i, 1); }; },
    };
}

module.exports = { start };
