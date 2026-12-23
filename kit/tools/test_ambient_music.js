'use strict';
const assert = require('assert'), fs = require('fs'), vm = require('vm'), Events = require('events');
const file = require.resolve('../../docs/ambient-music');
const script = new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });

function target(props) {
    const el = Object.assign(new Events(), props);
    el.addEventListener = el.on;
    return el;
}

function setup(sampleRate) {
    const input = target(), urls = new Set();
    const audio = target({
        paused: true, volume: 1, autoplay: true,
        pause() { this.paused = true; },
        removeAttribute(name) { delete this[name]; },
        load() { this.error = null; this.readyState = 0; this.ended = false; },
    });
    const analyser = {
        get frequencyBinCount() { return this.fftSize / 2; },
        connect(to) { assert.strictEqual(to, ctx.destination); },
        getFloatFrequencyData(data) {
            if (ctx.broken) throw new Error('Analyser unavailable');
            assert.strictEqual(data.length, this.frequencyBinCount);
            data.fill(-Infinity);
            if (this.hz != null) data[Math.round(this.hz * this.fftSize / sampleRate)] = this.db;
        },
    };
    const ctx = {
        sampleRate, currentTime: 0, state: 'suspended', destination: {}, sources: 0,
        createAnalyser() { return analyser; },
        createMediaElementSource(el) {
            assert.strictEqual(el, audio);
            this.sources++;
            return { connect(to) { assert.strictEqual(to, analyser); } };
        },
        async resume() {
            if (this.locked) throw new Error('Gesture required');
            this.state = 'running';
        },
        async suspend() { this.state = 'suspended'; },
        async close() { this.state = 'closed'; },
    };
    let serial = 0;
    const window = target({
        AudioContext: sampleRate && function () { return ctx; },
        setTimeout(fn) { this.timeout = fn; return 1; },
        clearTimeout() { this.timeout = null; },
        URL: {
            createObjectURL(blob) {
                assert.strictEqual(blob, input.files[0]);
                const url = 'blob:' + (++serial);
                urls.add(url);
                return url;
            },
            revokeObjectURL(url) { assert(urls.delete(url)); },
        },
    });
    script.runInNewContext({ window });
    const music = window.AmbientMusic.attach(input, audio, (state, message) => {
        assert(typeof message === 'string' && message && message.length < 60);
        window.state = state;
        window.message = message;
    });
    assert.strictEqual(window.state, 'empty');
    assert(input.accept === 'audio/*' && audio.controls && !audio.autoplay);
    function choose(type = 'audio/mpeg') {
        input.files = type === null ? [] : [{ type, size: 2048 }];
        input.value = type === null ? '' : 'track';
        input.emit('change');
    }
    function play() {
        Object.assign(audio, { paused: false, ended: false, readyState: 4 });
        audio.emit('play');
        assert.strictEqual(music.levels(), null);
        audio.emit('playing');
    }
    function frame(hz, seconds = 1 / 60, db = -30) {
        Object.assign(analyser, { hz, db });
        ctx.currentTime += seconds;
        const values = Array.from(music.levels());
        assert(values.length === 3 && values.every(v => v >= 0 && v <= 1));
        return values;
    }
    return { input, audio, ctx, urls, window, music, choose, play, frame };
}

for (const rate of [32000, 44100, 48000, 51200, 96000]) {
    const t = setup(rate);
    t.choose();
    t.play();
    assert.deepStrictEqual(t.frame(), [0, 0, 0]);
    const tones = rate === 51200 ? [225, 250, 4000] : [100, 1000, 8000];
    tones.forEach((hz, band) => {
        const first = t.frame(hz), peak = t.frame(hz, .2), tail = t.frame();
        assert(first[band] > 0 && first[band] < peak[band] && peak[band] > .4);
        assert(peak.every((v, i) => i === band || v === 0));
        assert(tail[band] > 0 && tail[band] < peak[band]);
        assert.deepStrictEqual(t.frame(null, 2), [0, 0, 0]);
    });
    assert.deepStrictEqual(t.frame(0), [0, 0, 0]);
    if (rate === 51200) assert.deepStrictEqual(t.frame(20000), [0, 0, 0]);
}

const { input, audio, ctx, urls, window, music, choose, play, frame } = setup(48000);
function idle(state) {
    assert.strictEqual(window.state, state);
    assert.strictEqual(music.levels(), null);
}
idle('empty');
choose();
idle('ready');
assert(audio.paused && urls.has(audio.src));
play();
assert.strictEqual(window.state, 'playing');
assert(frame(100)[0] > 0);
audio.muted = true;
assert.deepStrictEqual(frame(100, 2), [0, 0, 0]);
audio.muted = false;
assert(frame(100, 1, 0)[0] > .99);
audio.seeking = true;
audio.emit('seeking');
idle('paused');
audio.seeking = false;
audio.emit('seeked');
assert.deepStrictEqual(frame(), [0, 0, 0]);
audio.emit('waiting');
idle('paused');
audio.pause();
audio.emit('pause');
assert.strictEqual(window.message, 'Paused');
play();
audio.ended = true;
audio.emit('ended');
idle('paused');
play();
const old = audio.src;
choose('audio/wav');
audio.emit('pause');
idle('ready');
assert(!urls.has(old) && urls.size === 1 && audio.paused);
play();
audio.error = {};
audio.emit('error');
idle('error');
assert(!audio.src && !urls.size && !input.value);
choose('text/plain');
idle('error');
choose('audio/x-mpegurl');
idle('error');
ctx.locked = true;
choose();
play();
idle('paused');
window.timeout();
audio.emit('pause');
idle('ready');
assert(audio.paused && /Play/.test(window.message));
ctx.locked = false;
audio.emit('keydown');
assert.strictEqual(ctx.state, 'running');
play();
ctx.state = 'interrupted';
ctx.onstatechange();
idle('paused');
ctx.state = 'running';
ctx.onstatechange();
assert(!window.timeout && frame(500)[1] > 0);
music.clear();
idle('empty');
assert(!urls.size && !input.value && !audio.src && audio.paused && ctx.state === 'suspended');
choose();
choose(null);
idle('empty');
choose();
play();
ctx.broken = true;
assert.strictEqual(music.levels(), null);
idle('error');
ctx.broken = false;
choose();
play();
assert.strictEqual(ctx.sources, 1);
window.emit('pagehide', {});
assert(!urls.size && audio.paused && ctx.state === 'closed');
const unsupported = setup();
unsupported.choose();
assert.strictEqual(unsupported.window.state, 'error');
console.log('Ambient music OK: bands, silence, playback, gestures and cleanup (fake Web Audio)');
