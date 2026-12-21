'use strict';
// szs-blindspot apps/szs_blindspot/decide.js at fd35123 (MIT, Copyright (c) 2026 SzymonStach19; see NOTICE).
/**
 * blinddecide.js - which side's camera to show now, or none. Node 8, no dependencies, no clock of its own.
 *
 *   const d = createDecider(cfg);
 *   d.step({ active, turn, stage, speed, minSpeed, holdMs }, now) -> { side: 'left' | 'right' | null, why, test }
 *   d.test('left' | 'right' | null, now, at?)  the test on the app's page (standing still only); the same side again: off;
 *                                            with at ({ turn, stage, speed }) a start is refused unless standing still
 *
 * why: turn | hold | test | idle | off (switched off) | gear (not in D) | hazard | reverse | slow
 *
 * A signal of any length: after a short tap (three flashes) the picture is held on for holdMs, and with the stalk pushed all
 * the way it stays for as long as the signal flashes, however long that is. The lowest speed counts only until the picture is
 * there: whoever brakes for the turn keeps it until the signal is over.
 *
 * Only in D (S and the manual gears are sent as D), standing at a light too. In P, N and R, and before the car has told its
 * gear, a signal shows nothing; a signal that is on when D is selected shows at once. The test works in any gear but R.
 *
 * Leaving D and the hazard lights take the picture away at once, also one that is only held on after the signal. A signal to
 * the other side changes it at once; a signal in D ends the test. A speed the car does not send does not stop the picture.
 *
 * bishal_m3: the test only at a speed of 0 the car sent and a known gear; any other speed, or none, the hazard lights and
 * switching it off end it.
 */
function createDecider(cfg) {
    let held = null, until = 0, on = false, test = null, was = false;
    const none = (why) => { on = false; return { side: null, why, test: false }; };
    // an unknown speed is not standing still
    const standing = (speed) => speed === 0;
    const may = (i) => standing(i.speed) && i.stage !== undefined && i.stage !== 'R' && i.turn !== 'both';
    return {
        test(side, now, at) {
            const again = !!(test && test.side === side);
            test = side && !again && (!at || may(at)) ? { side, until: now + cfg.testMs } : null;
            return test ? test.side : null;
        },
        step(i, now) {
            const off = was && !i.active;
            was = !!i.active;
            if (i.stage === 'R') { held = null; test = null; return none('reverse'); }
            if (test && (off || now >= test.until || !may(i) || (i.turn && i.active && i.stage === 'D'))) test = null;
            if (test) { held = null; on = true; return { side: test.side, why: 'test', test: true }; }
            if (!i.active) { held = null; return none('off'); }
            if (i.stage !== 'D') { held = null; return none('gear'); }
            if (i.turn === 'both') { held = null; return none('hazard'); }
            if (i.turn) {
                const there = on && held === i.turn;
                if (!there && typeof i.speed === 'number' && i.speed < (i.minSpeed || 0)) { held = null; return none('slow'); }
                held = i.turn; until = now + (i.holdMs || 0); on = true;
                return { side: i.turn, why: 'turn', test: false };
            }
            if (held && now < until) return { side: held, why: 'hold', test: false };
            held = null;
            return none('idle');
        },
    };
}

module.exports = { createDecider };
