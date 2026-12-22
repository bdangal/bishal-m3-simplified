'use strict';
// Side camera on the cluster map. The centre display shows the crop, never simulated video.
const G = require('./kit/gauges');
const { shot, frameOf } = require('./blindshot');

const PHASE = {
    idle: 'Idle', ready: 'Ready', kept: 'Ready', starting: 'Starting', asking: 'Requesting view', on: 'On',
    parking: 'Parking view in use', crash: 'BMW recording', other: 'In use', refused: 'View refused', none: 'Service unavailable',
};
const FAULT = { stream: 'No camera network', decoder: 'Decoder error', renderer: 'Renderer offline', refused: 'View refused', held: 'Until next drive' };
const STEPS = [['zoom', 'Zoom', '-', '+'], ['across', 'Position', '<', '>'], ['down', 'Height', '^', 'v']];

function frame(cv, t, m, render) {
    const v = m.view, x = 1064, y = 110, w = 480, h = 180;
    const f = frameOf(v, m.cfg.map.w / m.cfg.map.h), cw = f.w * w, ch = f.h * h;
    const l = x + f.x * w, top = y + f.y * h;
    const example = G.layer('side:example', w, h, (c) => shot(c, { x: 0, y: 0, w, h }, { side: 'left', mirror: false }), cv.textScale);
    cv.blit(example, x, y);
    const shade = '#080e18bb';
    cv.fillRect(x, y, l - x, h, shade);
    cv.fillRect(l + cw, y, Math.max(0, x + w - l - cw), h, shade);
    cv.fillRect(l, y, cw, top - y, shade);
    cv.fillRect(l, top + ch, cw, Math.max(0, y + h - top - ch), shade);
    for (let i = 1; i < 3; i++) {
        cv.line(l + cw * i / 3, top, l + cw * i / 3, top + ch, 1, '#ffffff55');
        cv.line(l, top + ch * i / 3, l + cw, top + ch * i / 3, 1, '#ffffff55');
    }
    cv.strokeRoundRect(l, top, cw, ch, 4, 3, t.sel || t.accent);
    cv.text('REAR', x, 318, 18, t.dim);
    cv.text('FRONT', x + w, 318, 18, t.dim, { align: 'right' });
    cv.text(m.mirror ? 'Mirror on' : 'Mirror off', x + w / 2, 318, 18, t.dim, { align: 'center' });
    STEPS.forEach(([key, label, minus, plus], i) => {
        const bx = x + 166 * i, busy = key === 'down' && v.zoom === 100;
        cv.text(label, bx, 358, 18, t.dim);
        cv.text(v[key] + '%', bx + 148, 358, 19, busy ? t.dim : t.text, { align: 'right', font: 'bold' });
        [minus, plus].forEach((sign, j) => G.button(cv, t, bx + j * 78, 370, 70, 52, sign,
            () => { m.act.step(key, j ? 1 : -1); return render(); }, { key: 'side:' + key + sign, busy }));
    });
    G.button(cv, t, x, 440, w, 50, 'Reset frame', () => { m.act.reset(); return render(); }, { key: 'side:reset' });
}

function status(cv, t, m) {
    const st = m.state || {}, cam = m.cam || {}, side = m.now.side;
    const signal = { left: 'Left', right: 'Right', both: 'Hazards' }[m.turn] || (m.turnSeen ? 'Off' : 'Waiting');
    const picture = !m.program ? 'Program offline' : !side ? 'Standby' : st.shown ? (st.size || 'Video') + (st.fps ? ' / ' + Math.round(st.fps) + ' fps' : '')
        : st.packets === 0 ? 'No video yet' : st.camera && st.camera !== side ? 'Switching view' : 'Waiting for frame';
    const map = !m.program ? '--' : st.map === 'blocked' ? 'Select map' : st.map === 'shown' ? 'Showing video' : side ? 'Waiting' : 'Standby';
    const fault = m.program && st.fault;
    const rows = [
        ['Gear', m.stage || 'Waiting'], ['Speed', G.isNum(m.speed) ? Math.round(m.speed) + ' km/h' : 'Waiting'],
        ['Indicator', signal], ['Camera', PHASE[cam.phase] || 'Waiting', ['none', 'refused'].indexOf(cam.phase) >= 0],
        ['Video', fault === 'stream' || fault === 'decoder' ? FAULT[fault] : picture, !m.program || fault === 'stream' || fault === 'decoder'],
        ['Cluster', fault && ['renderer', 'refused', 'held'].indexOf(fault) >= 0 ? FAULT[fault] : map, st.map === 'blocked' || !!fault],
    ];
    rows.forEach(([label, value, warn], i) => {
        const y = 137 + i * 42;
        cv.text(label, 560, y, 21, t.dim);
        cv.text(value, 992, y, 22, warn ? t.warn : t.text, { align: 'right', font: 'bold' });
        cv.fillRect(560, y + 17, 432, 1, t.track || '#243246');
    });
    const alert = m.laneAlert || {};
    cv.text('LANE CHANGE WARNING', 560, 396, 18, t.dim, { font: 'bold' });
    ['left', 'right'].forEach((side, i) => {
        const state = m.laneWarning && m.laneWarning[side], x = 560 + i * 228;
        const value = state === 'acute' ? 'Acute' : state === 'warning' ? 'Warning' : state === 'inactive' ? 'Inactive' : 'Unavailable';
        const colour = state === 'acute' ? t.crit : state === 'warning' ? t.warn : state === 'inactive' ? t.text : t.dim;
        const match = alert.side === side && (state === 'warning' || state === 'acute');
        if (match) cv.strokeRoundRect(x - 6, 408, 216, 42, 6, 3, colour);
        cv.text(i ? 'Right' : 'Left', x, 436, 19, match ? colour : t.dim, match ? { font: 'bold' } : {});
        cv.text(value, x + 204, 436, 20, colour, { align: 'right', font: 'bold' });
    });
    cv.text('Session', 560, 484, 18, t.dim);
    cv.text('Valid reports  ' + (G.isNum(alert.reports) ? alert.reports : '--'), 650, 484, 18, t.text);
    cv.text('Matches  ' + (G.isNum(alert.matches) ? alert.matches : '--'), 992, 484, 18, t.text, { align: 'right' });
}

function draw(cv, t, controller, render) {
    G.panel(cv, t, 24, G.TOP, 496, 468, 'Blind Spot');
    const m = controller && controller.model();
    if (!m) { cv.text('Camera controller unavailable', 48, 150, 24, t.warn); return; }
    G.panel(cv, t, 536, G.TOP, 480, 468, 'System status');
    G.panel(cv, t, 1032, G.TOP, 544, 468, 'Cluster frame / example');
    cv.text(m.own ? 'THIS PROFILE' : 'ALL DRIVERS', 48, 145, 20, t.dim, { font: 'bold' });
    cv.text(m.active ? 'Auto on' : 'Auto off', 48, 207, 56, m.active ? t.accent : t.text, { font: 'bold' });
    cv.text('Settings  >  Blind Spot', 48, 243, 21, t.dim);
    cv.text('Select the map in the cluster.', 48, 288, 22, t.text);
    cv.text('Check mirrors and look over your shoulder.', 48, 319, 19, t.warn);
    const reason = m.blocked === 'stop' ? 'Stop all active' : m.blocked ? 'Paused' : !m.program ? 'Video program offline'
        : !m.stage ? 'Waiting for gear' : m.stage === 'R' ? 'Shift out of reverse' : m.turn === 'both' ? 'Hazards on'
            : !G.isNum(m.speed) ? 'Waiting for speed' : m.speed !== 0 ? 'Stop to test' : null;
    cv.text(reason || 'Stationary test', 48, 384, 21, t.dim, { font: 'bold' });
    if (m.now.side) cv.text(m.now.side.toUpperCase(), 496, 203, 24, t.accent, { align: 'right', font: 'bold' });
    ['left', 'right'].forEach((side, i) => {
        const on = m.now.test && m.now.side === side;
        G.button(cv, t, 48 + i * 230, 408, 218, 62, (on ? 'Stop ' : 'Test ') + side,
            () => { m.act.test(side); return render(); }, { key: 'test:' + side, primary: on, busy: !!reason && !on });
    });
    status(cv, t, m);
    frame(cv, t, m, render);
}

module.exports = { draw };
