(function () {
  'use strict';

  function attach(input, audio, onState) {
    var Context = window.AudioContext || window.webkitAudioContext;
    var context, analyser, bins, edges, url, state, pending;
    var light, last;
    input.accept = 'audio/*';
    audio.controls = true;
    audio.autoplay = false;
    audio.preload = 'metadata';

    function show(next, message) {
      if (pending) window.clearTimeout(pending);
      pending = null;
      if (next !== 'playing') {
        light = [0, 0, 0];
        last = null;
      }
      state = next;
      onState(next, message);
    }
    function unload() {
      if (!url) return;
      var old = url;
      url = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      window.URL.revokeObjectURL(old);
    }
    function reset(error) {
      unload();
      input.value = '';
      if (context && context.suspend && context.state !== 'closed') context.suspend().catch(function () {});
      show(error ? 'error' : 'empty', error || 'Choose a song');
    }
    function moving() {
      return url && !audio.paused && !audio.ended && !audio.error && !audio.seeking &&
        audio.readyState >= 3 && audio.playbackRate !== 0;
    }
    function playing() {
      if (!moving()) return;
      if (context.state === 'running') return show('playing', 'Playing');
      // A blocked resume can stay pending instead of rejecting. Don't run the song silently.
      show('paused', 'Enabling sound');
      pending = window.setTimeout(function () {
        if (!moving()) return;
        if (context.state === 'running') return playing();
        audio.pause();
        show('ready', 'Press Play again to enable sound');
      }, 750);
    }
    function resume() {
      if (url && context.state !== 'running') context.resume().catch(function () {});
    }
    function connect() {
      // A media element can only be bound once, even when its file changes.
      if (analyser) return;
      if (!context) context = new Context();
      var node = context.createAnalyser();
      node.fftSize = context.sampleRate > 64000 ? 4096 : 2048;
      node.smoothingTimeConstant = 0;
      bins = new Float32Array(node.frequencyBinCount);
      edges = [20, 250, 4000, 20000].map(function (hz) {
        return Math.min(bins.length, Math.ceil(hz * node.fftSize / context.sampleRate));
      });
      context.createMediaElementSource(audio).connect(node);
      node.connect(context.destination);
      analyser = node;
      context.onstatechange = function () {
        if (url && context.state === 'closed') return reset('Web Audio unavailable');
        if (pending || state === 'playing') playing();
      };
    }
    input.addEventListener('change', function () {
      var file = input.files[0];
      if (!file) return reset();
      // A local HLS playlist can still point the native player at remote segments.
      if (!file.size || (file.type && !/^audio\//i.test(file.type)) ||
          /mpegurl/i.test(file.type) || /\.m3u8?$/i.test(file.name)) return reset('Choose an audio file');
      unload();
      try {
        connect();
        url = window.URL.createObjectURL(file);
        audio.src = url;
        resume();
      } catch (error) {
        return reset(analyser ? 'Cannot open this file' : 'Web Audio unavailable');
      }
      show('ready', 'Press Play');
    });
    ['pointerdown', 'touchend', 'keydown', 'click', 'play'].forEach(function (event) {
      audio.addEventListener(event, resume, true);
    });
    audio.addEventListener('playing', playing);
    audio.addEventListener('seeked', playing);
    audio.addEventListener('seeking', function () {
      if (url && !audio.paused) show('paused', 'Seeking');
    });
    audio.addEventListener('waiting', function () {
      if (url && !audio.paused) show('paused', 'Buffering');
    });
    audio.addEventListener('pause', function () {
      if (url && audio.paused && !audio.ended && state !== 'ready') show('paused', 'Paused');
    });
    audio.addEventListener('ended', function () {
      if (url && audio.ended) show('paused', 'Ended');
    });
    audio.addEventListener('error', function () {
      if (url && audio.error) reset('Cannot play this file');
    });
    window.addEventListener('pagehide', function (event) {
      if (event.persisted) return audio.pause();
      if (pending) window.clearTimeout(pending);
      unload();
      if (context && context.close) context.close().catch(function () {});
    });

    function levels() {
      if (state !== 'playing' || !moving() || context.state !== 'running') return null;
      try {
        analyser.getFloatFrequencyData(bins);
      } catch (error) {
        reset('Cannot analyse this song');
        return null;
      }
      var now = context.currentTime, dt = last === null ? 1 / 60 : Math.max(0, now - last);
      last = now;
      for (var i = 0; i < 3; i++) {
        // Sum power, not dB. Compress the range and lift quieter high frequencies.
        var power = 0;
        for (var j = edges[i]; j < edges[i + 1]; j++) power += Math.pow(10, bins[j] / 10);
        var target = Math.min(1, Math.pow(power * (i === 2 ? 512 : 64), .25));
        if (audio.muted || audio.volume === 0 || power < 1e-7) target = 0;
        var tau = target > light[i] ? .045 : .15;
        light[i] += (target - light[i]) * (1 - Math.exp(-dt / tau));
        if (light[i] < .003) light[i] = 0;
      }
      return light.slice();
    }
    show('empty', 'Choose a song');
    return { levels: levels, clear: function () { reset(); } };
  }
  window.AmbientMusic = { attach: attach };
}());
