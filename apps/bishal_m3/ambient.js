'use strict';

// Native profile field and COLOUR enum: cauliflowermossgrape/idrive7-apps, ambient_config.
const LIGHT = 'de.bmw.body.interiorillumination.AmbientLight';
const VEHICLE = 'de.bmw.infotainment.vehicle.Vehicle2';
const PROFILE = 'currentInteriorLightProfile';
const ACTIVE = 'ambientLightActive';
const SPEED = 'statusCarSpeed2';
const KEYS = ['ambientLow', 'ambientMid', 'ambientHigh'];
const CAPTURES = '_ambientCaptures';
const FRESH = 2500, DWELL = 2000, GAP = 5000, ACK = 1800;
const clock = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };

function profileOf(v) {
    const raw = v && v.currentLightProfileId;
    if (typeof raw !== 'string' && typeof raw !== 'number') return null;
    const m = /^(?:COLOUR)?([1-9]\d?)$/.exec(String(raw));
    return m && Number(m[1]) <= 50 ? Number(m[1]) : null;
}

function start(bg) {
    const { app, log, settings, signals } = bg;
    let light, active = false, profile = null, mph = null, speedAt = -Infinity;
    let enabled = false, panic = false, closing = false, original = null, owned = null;
    let band = null, candidate = null, since = 0, lastWrite = -Infinity, pending = null;
    let restoreUntil = -Infinity, note = '', published, nextPoll = -Infinity;
    const listeners = [], feeds = [];
    const demo = () => settings.get('demo') === 'on';
    const speed = (now) => !demo() && now - speedAt < FRESH ? mph : null;
    const slots = () => {
        const captured = settings.get(CAPTURES);
        return KEYS.map((key, i) => {
            const n = settings.get(key);
            return Array.isArray(captured) && captured[i] === n && Number.isInteger(n) && n >= 1 && n <= 50 ? n : null;
        });
    };
    const lit = () => active && profile !== null && light && light.up();
    function model() {
        const v = speed(clock()), assigned = slots();
        const handingBack = !enabled && (original !== null || pending !== null);
        const canCapture = !!(!closing && !enabled && !panic && !pending && original === null && lit() && v === 0);
        const status = closing ? 'Stopped' : panic ? 'Stop all' : demo() ? 'Demo: no lighting control' : !lit() ? 'Waiting for active ambient lighting'
            : enabled ? (v === null ? 'Waiting for fresh speed' : 'Adaptive lighting on') : original !== null ? 'Handing lighting back'
                : note || (v === null ? 'Waiting for fresh speed' : v !== 0 ? 'Stop to capture or enable' : 'Adaptive lighting off');
        return { enabled, handingBack, mph: v, profile, slots: assigned, band, status, canCapture, canEnable: canCapture && assigned.every(n => n !== null) };
    }
    function publish() {
        const state = model(), key = JSON.stringify(state);
        if (key === published) return;
        published = key;
        listeners.slice().forEach(fn => { try { fn(state); } catch (e) { log.warn('ambient listener: ' + e); } });
    }
    function clearDwell() { candidate = null; }
    function release() { original = owned = null; restoreUntil = -Infinity; }
    function disable(reason, restore) {
        enabled = false;
        band = null;
        clearDwell();
        note = reason;
        if (restore && original !== null) restoreUntil = Math.max(clock(), lastWrite + GAP) + ACK;
        else release();
    }
    function receiveProfile(v) {
        const n = profileOf(v), before = profile;
        profile = n;
        if (n !== before) {
            if (n !== null && pending && pending.sent && clock() - lastWrite < ACK && n === pending.target && original !== null) {
                pending.echo = true;
                if (pending.restore) release(); else owned = n;
            } else if (original !== null) disable(n === null ? 'Profile unavailable' : 'BMW profile changed; adaptive lighting off', false);
        }
        tick();
    }
    function receiveActive(v) {
        active = v === true;
        if (!active && original !== null) disable('Ambient lighting inactive', false);
        tick();
    }
    function receiveSpeed(v, at) {
        if (demo()) return;
        const raw = v !== null && typeof v === 'object' && !Array.isArray(v)
            && Object.prototype.hasOwnProperty.call(v, 'speedVehicleCentreOfGravity') ? v.speedVehicleCentreOfGravity : null;
        // Same Vehicle2 decoding as kit/car and kit/parked: 1/64 km/h, 65535 invalid.
        if (at - speedAt >= FRESH) clearDwell();
        mph = Number.isInteger(raw) && raw >= 0 && raw < 65535 ? raw * 0.015625 / 1.609344 : null;
        speedAt = at;
        updateBand(clock());
    }
    function updateBand(now) {
        const v = speed(now);
        if (!enabled || v === null) { clearDwell(); return; }
        const low = band === 0 ? 32 : band === null ? 30 : 28;
        const high = band === 2 ? 58 : band === null ? 60 : 62;
        const next = v < low ? 0 : v < high ? 1 : 2;
        if (candidate !== next) { candidate = next; since = now; }
    }
    function wanted(now) {
        const assigned = slots();
        return enabled && !panic && !closing && lit() && speed(now) !== null && candidate !== null
            && now - since >= DWELL && assigned.every(n => n !== null) ? assigned[candidate] : null;
    }
    function mayRestore(now) {
        return !enabled && !demo() && lit() && original !== null && owned !== null && profile === owned && original !== owned && now < restoreUntil;
    }
    function write(target, restore) {
        const job = pending = { target, restore, sent: false, done: false, echo: false };
        signals.set(light.proxy, PROFILE, { currentLightProfileId: 'COLOUR' + target }, ACK, () => {
            const now = clock();
            if (target === profile || now - lastWrite < GAP || (restore ? !mayRestore(now) || target !== original : wanted(now) !== target)) return false;
            if (!restore) band = candidate;
            lastWrite = now;
            job.sent = true;
            return true;
        }).then(() => { job.done = true; tick(); }, e => {
            log.warn('ambient profile setter: ' + e);
            if (job.sent) disable('Profile write failed; adaptive lighting off', false);
            pending = null;
            tick();
        });
    }
    function tick() {
        const now = clock();
        updateBand(now);
        if (pending && pending.done) {
            if (!pending.sent || pending.echo || original === null) pending = null;
            else if (now - lastWrite >= ACK) {
                pending = null;
                disable('Profile not confirmed; adaptive lighting off', false);
            }
        }
        if (!enabled && original !== null && (now >= restoreUntil || (!pending && (!owned || owned === original)))) release();
        if (!pending && now - lastWrite >= GAP) {
            if (mayRestore(now)) write(original, true);
            else {
                const target = wanted(now);
                if (target !== null) {
                    if (target === profile) band = candidate;
                    else write(target, false);
                }
            }
        }
        if (closing && !pending) {
            release();
            feeds.splice(0).forEach(s => { if (s.proxy.shutdown) Promise.resolve().then(() => s.proxy.shutdown()).catch(() => {}); });
        }
        publish();
    }

    // Ignore a getter overtaken by a notification, provider loss or a newer offer.
    async function feed(iface, fields, lost) {
        const p = await signals.proxy(iface, '1');
        if (closing) { if (p.shutdown) await p.shutdown(); return null; }
        let online = false, epoch = 0;
        const revisions = {}, reads = {};
        function receive(key, v, at) {
            revisions[key] = (revisions[key] || 0) + 1;
            fields[key](v, at);
        }
        function read(key) {
            if (!online || closing || reads[key] === epoch) return;
            const offer = epoch, rev = revisions[key], at = clock();
            reads[key] = offer;
            Promise.resolve().then(() => p.getValue(key, 800)).then(v => {
                if (!closing && offer === epoch && rev === revisions[key] && clock() - at < 1000) receive(key, v, at);
            }).catch(() => {}).then(() => { if (reads[key] === offer) delete reads[key]; });
        }
        const result = { proxy: p, up: () => online, read };
        feeds.push(result);
        if (iface === LIGHT) light = result;
        for (const key of Object.keys(fields)) {
            if (closing) return null;
            await signals.on(p, key, v => { if (online && !closing) receive(key, v, clock()); }, log);
        }
        if (closing) return null;
        await signals.onAvailable(p, up => {
            if (closing || up === online) return;
            online = up;
            epoch++;
            if (up) Object.keys(fields).forEach(read);
            else lost();
        });
        return result;
    }
    let vehicle;
    feed(LIGHT, { [ACTIVE]: receiveActive, [PROFILE]: receiveProfile }, () => {
        active = false;
        profile = null;
        disable('Ambient lighting unavailable', false);
        tick();
    }).catch(e => log.warn('ambient light signals: ' + e));
    feed(VEHICLE, { [SPEED]: receiveSpeed }, () => { mph = null; speedAt = -Infinity; tick(); })
        .then(s => { vehicle = s; }).catch(e => log.warn('ambient speed signals: ' + e));
    const timer = setInterval(() => {
        const now = clock();
        if (vehicle && now >= nextPoll) { nextPoll = now + 1000; vehicle.read(SPEED); }
        tick();
    }, 250);
    timer.unref();
    settings.onChange(key => {
        if (key === 'demo' && demo()) {
            mph = null;
            speedAt = -Infinity;
            disable('Demo: no lighting control', false);
        } else if (enabled && (KEYS.indexOf(key) >= 0 || key === CAPTURES)) disable('Assignments changed; adaptive lighting off', true);
        tick();
    });
    if (bg.onPanic) bg.onPanic(on => {
        panic = !!on;
        if (panic && enabled) disable('Adaptive lighting off', true);
        tick();
    });
    app.on('shutdown', () => {
        closing = true;
        clearInterval(timer);
        if (enabled) disable('Stopped', true);
        // MainApp grants only 200 ms; don't bypass the rate limit for a final restore.
        tick();
    });
    return {
        model,
        capture(index) {
            if (!Number.isInteger(index) || index < 0 || index >= KEYS.length || !model().canCapture) return false;
            const captured = slots();
            captured[index] = profile;
            note = '';
            settings.set(CAPTURES, captured, 'app');
            settings.set(KEYS[index], captured[index], 'app');
            publish();
            return true;
        },
        toggle() {
            if (enabled) disable('Adaptive lighting off', true);
            else {
                if (!model().canEnable) return false;
                enabled = true;
                original = profile;
                note = '';
            }
            tick();
            return true;
        },
        onChange(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
    };
}

module.exports = { start };
