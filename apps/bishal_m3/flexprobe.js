'use strict';

const DME = 0x12;
const CANDIDATES = [
    ['550D', 0x22, [0x55, 0x0D]],
    ['OBD 52', 0x01, [0x52]],
    ['F452', 0x22, [0xF4, 0x52]],
];
const byte = (n) => Number.isInteger(n) && n >= 0 && n <= 0xFF;
const hex = (n) => ('0' + n.toString(16).toUpperCase()).slice(-2);

function result(label, sid, data, reply, matches) {
    const row = { label, value: null, raw: '', status: 'Invalid reply', at: Date.now() };
    if (reply === null) row.status = 'Timeout';
    else if (reply === undefined) row.status = 'Cancelled';
    else if (Array.isArray(reply)) {
        const bytes = Array.from(reply);
        if (!bytes.every(byte)) return row;
        row.raw = bytes.map(hex).join(' ');
        if (!matches(bytes)) return row;
        if (bytes[0] === 0x7F) {
            if (bytes.length === 3) row.status = 'NRC ' + hex(bytes[2]);
        } else if (bytes.length === data.length + 2) {
            row.value = bytes[bytes.length - 1] * (100 / 255);
            row.status = 'OK';
        }
    }
    return row;
}

// Cancellation returns only the completed prefix and never cancels other users of the link.
async function sample(link, stillActive) {
    const rows = [];
    for (const [label, sid, data] of CANDIDATES) {
        if (!stillActive()) break;
        if (link.silent(DME)) {
            rows.push({ label, value: null, raw: '', status: 'Link silent', at: Date.now() });
            continue;
        }
        const matches = (u) => (u[0] === sid + 0x40 && data.every((b, i) => u[i + 1] === b)) ||
            (u[0] === 0x7F && u[1] === sid);
        let reply;
        try {
            reply = await link.physical(DME, sid, data.slice(), 1500, matches);
        } catch (e) {
            if (!stillActive()) break;
            rows.push({ label, value: null, raw: '', status: 'Link error', at: Date.now() });
            continue;
        }
        if (!stillActive()) break;
        rows.push(result(label, sid, data, reply, matches));
        if (reply === undefined) break;
    }
    return rows;
}

module.exports = { sample };
