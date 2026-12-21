'use strict';
// szs-blindspot apps/szs_blindspot/drive.js at fd35123 (MIT, Copyright (c) 2026 SzymonStach19; see NOTICE).
/**
 * blinddrive.js - the car's speed and the selector's position, nothing else. Node 8.
 *
 * Not the kit's Car class: that one keeps a made-up drive running 20 times a second for its demo, which this app, always
 * running, has no use for. The scaling and the gear decoding are the kit's (BMW's own).
 *
 *   const drive = createDrive({ signals, log, guard, onStage, onSpeed });
 *   drive.get() -> { speed: km/h, stage: 'P' | 'R' | 'N' | 'D' }     undefined: not sent (yet) or not known; N also for "N or P"
 */
const { selectionOf } = require('./kit/car');

const VEHICLE2 = 'de.bmw.infotainment.vehicle.Vehicle2', INFO = 'de.bmw.infrastructure.VehicleInformation';
const STAGES = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };

function createDrive(o) {
    const d = { speed: undefined, stage: undefined };
    const stage = (s) => { if (s === d.stage) return; d.stage = s; o.log.info('gear: ' + (s || 'not known')); if (o.onStage) o.onStage(s); };
    const watch = (iface, on) => {
        Object.keys(on).forEach((k) => { on[k] = o.guard(k, on[k]); });
        o.signals.watch(iface, '1', on, o.log).then((s) => { if (s.error) o.log.warn(iface + ': ' + s.error); }, (e) => o.log.warn(iface + ': ' + e));
    };
    watch(VEHICLE2, { statusCarSpeed2: (v) => {
        const raw = v && v.speedVehicleCentreOfGravity;
        // bishal_m3: 65535 (not known) forgets the speed, so the test does not go on with the last one
        const s = typeof raw === 'number' && raw !== 65535 ? raw * 0.015625 : undefined;
        if (s === d.speed) return;
        d.speed = s;
        if (o.onSpeed) o.onSpeed(s);
    } });
    watch(INFO, {
        // bishal_m3: a value that is no gear (255) forgets the last one, so neither the test nor D goes on with it, on both signals
        statusGearboxDrive: (v) => { const raw = v && v.statusActualStageDrive; if (raw !== undefined && raw !== null) stage(STAGES[raw]); },
        DataPowerTrain2: (v) => {
            const raw = v && v.statusGearSelectionDrive;
            if (raw === undefined || raw === null) return;
            const s = selectionOf(raw);
            stage(s ? s.stage || 'N' : undefined);
        },
    });
    return { get: () => ({ speed: d.speed, stage: d.stage }) };
}

module.exports = { createDrive };
