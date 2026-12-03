(function () {
  "use strict";

  const STATIONS = [
    { name: "Horizon Synthwave FM", bpm: 116, mode: "synthwave" },
    { name: "Vice Neon Beats", bpm: 126, mode: "house" },
    { name: "West Coast Classics", bpm: 94, mode: "gfunk" },
    { name: "Police Dispatch Scanner", bpm: 100, mode: "scanner" },
    { name: "Radio Off", bpm: 0, mode: "off" }
  ];

  let ctx = null;
  let masterGain = null;
  let sfxGain = null;
  let radioGain = null;
  let noiseBuffer = null;

  let engineOsc1 = null;
  let engineOsc2 = null;
  let engineFilter = null;
  let engineGain = null;

  let sirenOsc = null;
  let sirenGain = null;

  let isMuted = false;
  let stationIndex = STATIONS.length - 1; // Start with Radio Off
  let radioTimer = null;
  let radioStep = 0;
  let currentWanted = 0;
  let engineActive = false;

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();

      masterGain = ctx.createGain();
      masterGain.gain.value = isMuted ? 0 : 0.7;
      masterGain.connect(ctx.destination);

      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.85;
      sfxGain.connect(masterGain);

      radioGain = ctx.createGain();
      radioGain.gain.value = 0.34;
      radioGain.connect(masterGain);

      noiseBuffer = createNoiseBuffer(ctx, 1.5);
      setupEngineNodes();
      setupSirenNodes();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function createNoiseBuffer(audioCtx, seconds) {
    const length = Math.floor(audioCtx.sampleRate * seconds);
    const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  function setupEngineNodes() {
    engineOsc1 = ctx.createOscillator();
    engineOsc2 = ctx.createOscillator();
    engineFilter = ctx.createBiquadFilter();
    engineGain = ctx.createGain();

    engineOsc1.type = "sawtooth";
    engineOsc2.type = "triangle";
    engineOsc1.frequency.value = 55;
    engineOsc2.frequency.value = 110;

    engineFilter.type = "lowpass";
    engineFilter.frequency.value = 220;
    engineFilter.Q.value = 2.5;

    engineGain.gain.value = 0;

    engineOsc1.connect(engineFilter);
    engineOsc2.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(sfxGain);

    engineOsc1.start();
    engineOsc2.start();
  }

  function setupSirenNodes() {
    sirenOsc = ctx.createOscillator();
    sirenGain = ctx.createGain();

    sirenOsc.type = "sawtooth";
    sirenOsc.frequency.value = 620;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1100;
    filter.Q.value = 1.4;

    sirenGain.gain.value = 0;

    sirenOsc.connect(filter);
    filter.connect(sirenGain);
    sirenGain.connect(sfxGain);
    sirenOsc.start();
  }

  function unlockOnGesture() {
    const c = ensureContext();
    if (c && c.state === "suspended") {
      c.resume().catch(() => {});
    }
  }

  function attachGestureUnlock() {
    const handler = () => {
      unlockOnGesture();
      window.removeEventListener("pointerdown", handler);
      window.removeEventListener("keydown", handler);
    };
    window.addEventListener("pointerdown", handler, { passive: true });
    window.addEventListener("keydown", handler, { passive: true });
  }

  function init() {
    attachGestureUnlock();
    ensureContext();
  }

  function toggleMute() {
    ensureContext();
    isMuted = !isMuted;
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(isMuted ? 0 : 0.7, ctx.currentTime, 0.03);
    }
    return isMuted;
  }

  function playRadioNote(freq, type, duration, vol, filterCutoff) {
    if (!ctx || !radioGain || isMuted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type || "sawtooth";
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    if (filterCutoff) {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(filterCutoff, now);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(radioGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playRadioKick() {
    if (!ctx || !radioGain || isMuted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    gain.gain.setValueAtTime(0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(radioGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  function playRadioSnare(vol) {
    if (!ctx || !radioGain || !noiseBuffer || isMuted) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 1400;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol || 0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(radioGain);
    src.start(now);
    src.stop(now + 0.12);
  }

  function tickRadio() {
    if (!ctx || isMuted || ctx.state !== "running") return;
    const station = STATIONS[stationIndex];
    if (!station || station.mode === "off") return;

    const s = radioStep % 16;
    if (station.mode === "synthwave") {
      const bass = [55, 55, 55, 55, 65.41, 65.41, 73.42, 73.42, 49, 49, 49, 49, 61.74, 61.74, 65.41, 73.42];
      const arp = [220, 261.63, 329.63, 440, 261.63, 329.63, 392, 523.25];
      playRadioNote(bass[s], "sawtooth", 0.18, 0.22, 480);
      if (s % 2 === 0) {
        playRadioNote(arp[(s / 2) % arp.length], "triangle", 0.16, 0.14, 1800);
      }
      if (s % 4 === 0) playRadioKick();
      if (s % 8 === 4) playRadioSnare(0.14);
    } else if (station.mode === "house") {
      const stabs = [293.66, 349.23, 440, 392];
      if (s % 4 === 0) playRadioKick();
      if (s % 4 === 2) playRadioSnare(0.08);
      if (s === 0 || s === 6 || s === 10) {
        const root = stabs[(s === 10 ? 2 : s === 6 ? 1 : 0)];
        playRadioNote(root, "square", 0.22, 0.1, 950);
        playRadioNote(root * 1.25, "sawtooth", 0.22, 0.08, 1200);
      }
      playRadioNote(s % 2 === 0 ? 73.42 : 110, "triangle", 0.12, 0.18, 600);
    } else if (station.mode === "gfunk") {
      const lead = [523.25, 0, 587.33, 659.25, 0, 587.33, 523.25, 440, 392, 0, 440, 523.25, 0, 440, 392, 329.63];
      if (s % 8 === 0 || s === 10) playRadioKick();
      if (s % 8 === 4) playRadioSnare(0.17);
      if (s % 4 === 0) playRadioNote(65.41, "sine", 0.35, 0.28, 300);
      if (lead[s] > 0) playRadioNote(lead[s], "sine", 0.24, 0.14, 2400);
    } else if (station.mode === "scanner") {
      if (s === 0 || s === 9) {
        playRadioSnare(0.06);
        playRadioNote(s === 0 ? 1180 : 940, "sine", 0.07, 0.09, 2500);
      } else if (s === 2 || s === 11) {
        playRadioNote(780 + (s * 20), "triangle", 0.11, 0.05, 1600);
      }
    }

    radioStep = (radioStep + 1) % 64;
  }

  function startRadioLoop() {
    stopRadioLoop();
    const station = STATIONS[stationIndex];
    if (!station || station.mode === "off") return;
    const stepMs = Math.max(95, Math.round((60 / station.bpm / 4) * 1000));
    radioStep = 0;
    tickRadio();
    radioTimer = window.setInterval(tickRadio, stepMs);
  }

  function stopRadioLoop() {
    if (radioTimer !== null) {
      window.clearInterval(radioTimer);
      radioTimer = null;
    }
  }

  function toggleRadio() {
    ensureContext();
    stationIndex = (stationIndex + 1) % STATIONS.length;
    const station = STATIONS[stationIndex];
    if (station.mode === "off") {
      stopRadioLoop();
    } else {
      startRadioLoop();
    }
    return station.name;
  }

  function updateEngine(speed, active, vehicleType) {
    if (!ctx || !engineGain || !engineOsc1 || !engineOsc2 || !engineFilter) return;
    engineActive = Boolean(active);
    const now = ctx.currentTime;
    if (!engineActive || isMuted) {
      engineGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const vType = vehicleType ? String(vehicleType).toLowerCase() : "car";
    const spd = Math.min(110, Math.abs(Number(speed) || 0));
    const norm = Math.min(1.4, spd / 60);

    if (vType === "helicopter") {
      const chopRate = 34 + norm * 22;
      const chop = 0.48 + 0.52 * (0.5 + 0.5 * Math.sin(now * chopRate));
      engineOsc1.frequency.setTargetAtTime(68 + norm * 36, now, 0.05);
      engineOsc2.frequency.setTargetAtTime(28 + norm * 16, now, 0.05);
      engineFilter.frequency.setTargetAtTime(280 + norm * 520, now, 0.06);
      engineGain.gain.setTargetAtTime((0.065 + norm * 0.04) * chop, now, 0.025);
    } else if (vType === "boat") {
      const baseFreq = 38 + norm * 72;
      engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.07);
      engineOsc2.frequency.setTargetAtTime(baseFreq * 1.5, now, 0.07);
      engineFilter.frequency.setTargetAtTime(185 + norm * 650, now, 0.08);
      engineGain.gain.setTargetAtTime(0.05 + norm * 0.07, now, 0.08);
    } else {
      const baseFreq = 46 + norm * 118;
      engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
      engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.06);
      engineFilter.frequency.setTargetAtTime(220 + norm * 1100, now, 0.07);
      engineGain.gain.setTargetAtTime(0.055 + norm * 0.075, now, 0.08);
    }
  }

  function updateSiren(wantedLevel) {
    currentWanted = Number(wantedLevel) || 0;
    if (!ctx || !sirenGain || !sirenOsc) return;
    const now = ctx.currentTime;
    if (currentWanted < 1 || isMuted) {
      sirenGain.gain.setTargetAtTime(0, now, 0.1);
      return;
    }
    const wail = 690 + Math.sin(ctx.currentTime * 6.5) * 210;
    sirenOsc.frequency.setTargetAtTime(wail, now, 0.04);
    const vol = Math.min(0.065, 0.025 + currentWanted * 0.008);
    sirenGain.gain.setTargetAtTime(vol, now, 0.08);
  }

  function playShoot() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;

    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.11);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(now);
    osc.stop(now + 0.13);

    if (noiseBuffer) {
      const src = c.createBufferSource();
      src.buffer = noiseBuffer;
      const filter = c.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1800;
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.2, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      src.connect(filter);
      filter.connect(ng);
      ng.connect(sfxGain);
      src.start(now);
      src.stop(now + 0.09);
    }
  }

  function playPunch() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.11);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  function playStick() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;

    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(82, now + 0.13);
    gain.gain.setValueAtTime(0.34, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(now);
    osc.stop(now + 0.15);

    if (noiseBuffer) {
      const src = c.createBufferSource();
      src.buffer = noiseBuffer;
      const filter = c.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1150;
      filter.Q.value = 2.0;
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.28, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      src.connect(filter);
      filter.connect(ng);
      ng.connect(sfxGain);
      src.start(now);
      src.stop(now + 0.1);
    }
  }

  function playBombThrow() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;

    if (noiseBuffer) {
      const src = c.createBufferSource();
      src.buffer = noiseBuffer;
      const filter = c.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(920, now);
      filter.frequency.exponentialRampToValueAtTime(260, now + 0.22);
      filter.Q.value = 1.4;
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.02, now);
      ng.gain.linearRampToValueAtTime(0.22, now + 0.05);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      src.connect(filter);
      filter.connect(ng);
      ng.connect(sfxGain);
      src.start(now);
      src.stop(now + 0.25);
    }

    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.16);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  function playExplosion() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;

    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(26, now + 0.55);
    gain.gain.setValueAtTime(0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(now);
    osc.stop(now + 0.62);

    if (noiseBuffer) {
      const src = c.createBufferSource();
      src.buffer = noiseBuffer;
      const filter = c.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1100, now);
      filter.frequency.exponentialRampToValueAtTime(180, now + 0.55);
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.45, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
      src.connect(filter);
      filter.connect(ng);
      ng.connect(sfxGain);
      src.start(now);
      src.stop(now + 0.6);
    }
  }

  function playCash() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;
    const notes = [987.77, 1318.51];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.065;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.22, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(sfxGain);
      osc.start(t);
      osc.stop(t + 0.17);
    });
  }

  function playEnterCar() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.09);
    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(now);
    osc.stop(now + 0.11);

    const rev = c.createOscillator();
    const revGain = c.createGain();
    rev.type = "sawtooth";
    rev.frequency.setValueAtTime(60, now + 0.08);
    rev.frequency.exponentialRampToValueAtTime(130, now + 0.25);
    revGain.gain.setValueAtTime(0.001, now + 0.08);
    revGain.gain.linearRampToValueAtTime(0.12, now + 0.14);
    revGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    rev.connect(revGain);
    revGain.connect(sfxGain);
    rev.start(now + 0.08);
    rev.stop(now + 0.32);
  }

  function playHorn() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;
    [349.23, 440].forEach((freq) => {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, now);
      const filter = c.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 1400;
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.setValueAtTime(0.14, now + 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(sfxGain);
      osc.start(now);
      osc.stop(now + 0.25);
    });
  }

  function playMissionComplete() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;
    const fanfare = [523.25, 659.25, 783.99, 1046.5];
    fanfare.forEach((freq, idx) => {
      const t = now + idx * 0.095;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.24, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      osc.connect(gain);
      gain.connect(sfxGain);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  function playDamage() {
    const c = ensureContext();
    if (!c || isMuted) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(45, now + 0.16);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  window.GTAAudio = {
    init,
    toggleMute,
    toggleRadio,
    updateEngine,
    updateSiren,
    playShoot,
    playPunch,
    playStick,
    playBombThrow,
    playExplosion,
    playCash,
    playEnterCar,
    playHorn,
    playMissionComplete,
    playDamage
  };
})();
