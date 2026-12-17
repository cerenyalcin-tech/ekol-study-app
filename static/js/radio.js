/* EKOL Lo-Fi Radio: Built-in Web Audio API Ambient Beats + Strict Foreground-Only Pause */

(() => {
  const TRACKS = [
    {
      title: "Yağmurlu Kampüs Lo-Fi",
      bpm: 74,
      chords: [
        [261.63, 329.63, 392.0, 493.88], // Cmaj7
        [220.0, 261.63, 329.63, 392.0],  // Am7
        [174.61, 220.0, 261.63, 329.63], // Fmaj7
        [196.0, 246.94, 293.66, 349.23], // G7
      ],
      melody: [523.25, 0, 493.88, 392.0, 440.0, 0, 392.0, 329.63],
      rainLevel: 0.032,
    },
    {
      title: "Gece Yarısı Vize Çalışması",
      bpm: 70,
      chords: [
        [293.66, 349.23, 440.0, 523.25], // Dm7
        [196.0, 246.94, 293.66, 349.23], // G7
        [261.63, 329.63, 392.0, 493.88], // Cmaj7
        [220.0, 261.63, 329.63, 392.0],  // Am7
      ],
      melody: [587.33, 523.25, 0, 440.0, 392.0, 0, 349.23, 329.63],
      rainLevel: 0.022,
    },
    {
      title: "Kantin Kahvesi & Caz",
      bpm: 80,
      chords: [
        [174.61, 220.0, 261.63, 329.63], // Fmaj7
        [164.81, 196.0, 246.94, 293.66], // Em7
        [293.66, 349.23, 440.0, 523.25], // Dm7
        [261.63, 329.63, 392.0, 493.88], // Cmaj7
      ],
      melody: [440.0, 523.25, 0, 493.88, 392.0, 440.0, 0, 329.63],
      rainLevel: 0.015,
    },
    {
      title: "Mühendislik Gün Batımı",
      bpm: 72,
      chords: [
        [246.94, 293.66, 369.99, 440.0], // Bm7
        [164.81, 196.0, 246.94, 293.66], // Em7
        [220.0, 261.63, 329.63, 392.0],  // Am7
        [146.83, 220.0, 261.63, 329.63], // D9sus
      ],
      melody: [440.0, 0, 493.88, 587.33, 523.25, 0, 440.0, 392.0],
      rainLevel: 0.02,
    },
    {
      title: "Kütüphane Sessizliği",
      bpm: 66,
      chords: [
        [233.08, 293.66, 349.23, 440.0], // Bbmaj7
        [196.0, 233.08, 293.66, 349.23], // Gm7
        [261.63, 311.13, 392.0, 466.16], // Cm7
        [174.61, 220.0, 261.63, 311.13], // F7
      ],
      melody: [466.16, 440.0, 0, 349.23, 392.0, 0, 349.23, 293.66],
      rainLevel: 0.018,
    },
    {
      title: "Sabah Çayı Lo-Fi",
      bpm: 78,
      chords: [
        [196.0, 246.94, 293.66, 369.99], // Gmaj7
        [164.81, 196.0, 246.94, 293.66], // Em7
        [261.63, 329.63, 392.0, 493.88], // Cmaj7
        [293.66, 369.99, 440.0, 523.25], // D7
      ],
      melody: [587.33, 0, 493.88, 440.0, 392.0, 440.0, 0, 493.88],
      rainLevel: 0.012,
    },
  ];

  const TARGET_MASTER_GAIN = 0.68;

  class EkolRadio {
    constructor({ marqueeEl, toggleBtn, nextBtn, muteBtn, eqEl }) {
      this.marqueeEl = marqueeEl;
      this.toggleBtn = toggleBtn;
      this.nextBtn = nextBtn;
      this.muteBtn = muteBtn;
      this.eqEl = eqEl || null;

      this.trackIndex = 0;
      this.userPlaying = false;
      this.muted = false;
      this.bgPaused = false;
      this.unlocked = false;

      this.ctx = null;
      this.compressor = null;
      this.masterGain = null;
      this.warmFilter = null;
      this.noiseSource = null;
      this.noiseGain = null;
      this.noiseBuffer = null;

      this.stepIndex = 0;
      this.schedulerTimer = null;

      this._bindUI();
      this._bindFirstGestureUnlock();
      this._bindVisibilityGuard();
      this._updateUI();
    }

    _bindUI() {
      if (this.toggleBtn) {
        this.toggleBtn.addEventListener("click", () => {
          this.unlockAudio();
          if (this.userPlaying) {
            this.pauseByUser();
          } else {
            this.playByUser();
          }
        });
      }
      if (this.nextBtn) {
        this.nextBtn.addEventListener("click", () => {
          this.unlockAudio();
          this.nextTrack();
        });
      }
      if (this.muteBtn) {
        this.muteBtn.addEventListener("click", () => {
          this.unlockAudio();
          this.toggleMute();
        });
      }
    }

    _bindFirstGestureUnlock() {
      const unlockHandler = () => {
        if (this.unlockAudio()) {
          document.removeEventListener("pointerdown", unlockHandler, true);
          document.removeEventListener("touchend", unlockHandler, true);
          document.removeEventListener("click", unlockHandler, true);
        }
      };
      document.addEventListener("pointerdown", unlockHandler, true);
      document.addEventListener("touchend", unlockHandler, true);
      document.addEventListener("click", unlockHandler, true);
    }

    unlockAudio() {
      if (!this._ensureContext()) return false;
      try {
        if (this.ctx.state === "suspended") {
          this.ctx.resume().then(() => this._updateUI()).catch(() => {});
        }
        if (!this.unlocked) {
          // iOS Safari requires a short silent buffer started synchronously inside a user gesture
          const silentBuf = this.ctx.createBuffer(1, 1, 22050);
          const src = this.ctx.createBufferSource();
          src.buffer = silentBuf;
          src.connect(this.ctx.destination);
          src.start(0);
          this.unlocked = true;
        }
      } catch (_) {}
      return this.ctx.state === "running" || this.unlocked;
    }

    _bindVisibilityGuard() {
      const pauseForBackground = () => {
        if (!this.userPlaying) return;
        this.bgPaused = true;
        this._stopEngine(true);
        this._updateUI();
      };

      const resumeFromForeground = () => {
        if (document.hidden) return;
        if (this.userPlaying && this.bgPaused && !this.muted) {
          this.bgPaused = false;
          this._startEngine();
          this._updateUI();
        }
      };

      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          pauseForBackground();
        } else {
          resumeFromForeground();
        }
      });
      window.addEventListener("pagehide", pauseForBackground);
      window.addEventListener("blur", pauseForBackground);
      window.addEventListener("focus", resumeFromForeground);
      window.addEventListener("pageshow", resumeFromForeground);
    }

    _ensureContext() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;
        this.ctx = new AudioCtx();
        this.ctx.onstatechange = () => this._updateUI();

        this.warmFilter = this.ctx.createBiquadFilter();
        this.warmFilter.type = "lowpass";
        this.warmFilter.frequency.value = 2600;
        this.warmFilter.Q.value = 0.65;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : TARGET_MASTER_GAIN;

        if (typeof this.ctx.createDynamicsCompressor === "function") {
          this.compressor = this.ctx.createDynamicsCompressor();
          this.compressor.threshold.value = -14;
          this.compressor.knee.value = 18;
          this.compressor.ratio.value = 4;
          this.compressor.attack.value = 0.005;
          this.compressor.release.value = 0.15;
          this.warmFilter.connect(this.masterGain);
          this.masterGain.connect(this.compressor);
          this.compressor.connect(this.ctx.destination);
        } else {
          this.warmFilter.connect(this.masterGain);
          this.masterGain.connect(this.ctx.destination);
        }

        // Prebuild warm lo-fi vinyl/rain noise buffer
        const len = this.ctx.sampleRate * 2;
        this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        let last = 0;
        for (let i = 0; i < len; i++) {
          const white = Math.random() * 2 - 1;
          last = (last + 0.04 * white) / 1.04;
          data[i] = last * 1.4;
        }
      }
      return true;
    }

    _startAmbientNoise() {
      if (!this.ctx || this.noiseSource) return;
      const track = TRACKS[this.trackIndex];
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const bandpass = this.ctx.createBiquadFilter();
      bandpass.type = "bandpass";
      bandpass.frequency.value = 900;
      bandpass.Q.value = 0.6;

      const gain = this.ctx.createGain();
      gain.gain.value = track.rainLevel;

      src.connect(bandpass);
      bandpass.connect(gain);
      gain.connect(this.masterGain);
      src.start();

      this.noiseSource = src;
      this.noiseGain = gain;
    }

    _stopAmbientNoise() {
      if (this.noiseSource) {
        try {
          this.noiseSource.stop();
          this.noiseSource.disconnect();
        } catch (_) {}
        this.noiseSource = null;
      }
      if (this.noiseGain) {
        try {
          this.noiseGain.disconnect();
        } catch (_) {}
        this.noiseGain = null;
      }
    }

    _playChord(freqs, time, dur) {
      for (const f of freqs) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = "triangle";
        // Subtle tape warble
        osc.frequency.setValueAtTime(f * (1 + (Math.random() - 0.5) * 0.003), time);

        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(0.13, time + 0.05);
        g.gain.exponentialRampToValueAtTime(0.032, time + dur * 0.85);
        g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

        osc.connect(g);
        g.connect(this.warmFilter);
        osc.start(time);
        osc.stop(time + dur + 0.03);
      }
    }

    _playBass(freq, time, dur) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq * 0.5, time);

      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(0.26, time + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

      osc.connect(g);
      g.connect(this.warmFilter);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }

    _playMelodyNote(freq, time, dur) {
      if (!freq) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, time);

      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(0.11, time + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

      osc.connect(g);
      g.connect(this.warmFilter);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }

    _playKick(time) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(118, time);
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);

      g.gain.setValueAtTime(0.42, time);
      g.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);

      osc.connect(g);
      g.connect(this.warmFilter);
      osc.start(time);
      osc.stop(time + 0.24);
    }

    _playSnare(time) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = "bandpass";
      hp.frequency.value = 1400;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.20, time);
      g.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);

      src.connect(hp);
      hp.connect(g);
      g.connect(this.warmFilter);
      src.start(time);
      src.stop(time + 0.14);
    }

    _playHat(time, accent = false) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 4800;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(accent ? 0.085 : 0.045, time);
      g.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

      src.connect(hp);
      hp.connect(g);
      g.connect(this.warmFilter);
      src.start(time);
      src.stop(time + 0.05);
    }

    _tickStep() {
      if (!this.ctx) return;
      if (this.ctx.state !== "running") {
        if (this.userPlaying && !document.hidden) {
          this.ctx.resume().catch(() => {});
        }
        return;
      }
      const track = TRACKS[this.trackIndex];
      const stepSec = 60 / track.bpm / 2; // eighth-note groove
      const swing = this.stepIndex % 2 === 1 ? stepSec * 0.12 : 0;
      const t = this.ctx.currentTime + 0.04 + swing;

      const barStep = this.stepIndex % 8;
      const chordIdx = Math.floor(this.stepIndex / 8) % track.chords.length;
      const chord = track.chords[chordIdx];

      if (barStep === 0) {
        this._playChord(chord, t, stepSec * 7.6);
        this._playBass(chord[0], t, stepSec * 3.8);
      } else if (barStep === 4) {
        this._playBass(chord[0], t, stepSec * 3.6);
      }

      // Soft boom-bap lo-fi drums
      if (barStep === 0 || barStep === 3 || barStep === 5) {
        if (barStep !== 5 || Math.random() > 0.35) {
          this._playKick(t);
        }
      }
      if (barStep === 2 || barStep === 6) {
        this._playSnare(t);
      }
      this._playHat(t, barStep % 2 === 0);

      // Gentle bell/Rhodes top melody every 2nd loop
      if (Math.floor(this.stepIndex / 32) % 2 === 1) {
        const note = track.melody[barStep];
        if (note) {
          this._playMelodyNote(note, t, stepSec * 1.6);
        }
      }

      this.stepIndex = (this.stepIndex + 1) % 64;
    }

    _startEngine() {
      if (!this._ensureContext()) return;
      if (document.hidden) {
        this.bgPaused = true;
        return;
      }
      this.unlockAudio();
      if (this.masterGain) {
        this.masterGain.gain.setTargetAtTime(
          this.muted ? 0 : TARGET_MASTER_GAIN,
          this.ctx.currentTime,
          0.04
        );
      }
      if (this.ctx.state === "suspended") {
        this.ctx
          .resume()
          .then(() => {
            if (this.userPlaying && !document.hidden) {
              this._startAmbientNoise();
              this._tickStep();
              this._updateUI();
            }
          })
          .catch(() => {});
      } else {
        this._startAmbientNoise();
      }
      if (!this.schedulerTimer) {
        const track = TRACKS[this.trackIndex];
        const intervalMs = Math.round((60 / track.bpm / 2) * 1000);
        if (this.ctx.state === "running") {
          this._tickStep();
        }
        this.schedulerTimer = window.setInterval(() => this._tickStep(), intervalMs);
      }
    }

    _stopEngine(suspendAudio = true) {
      if (this.schedulerTimer) {
        clearInterval(this.schedulerTimer);
        this.schedulerTimer = null;
      }
      this._stopAmbientNoise();
      if (suspendAudio && this.ctx && this.ctx.state === "running") {
        this.ctx.suspend().catch(() => {});
      }
    }

    playByUser() {
      this.unlockAudio();
      this.userPlaying = true;
      this.bgPaused = false;
      this._startEngine();
      this._updateUI();
    }

    pauseByUser() {
      this.userPlaying = false;
      this.bgPaused = false;
      this._stopEngine(true);
      this._updateUI();
    }

    nextTrack() {
      this.unlockAudio();
      this.trackIndex = (this.trackIndex + 1) % TRACKS.length;
      this.stepIndex = 0;
      if (this.userPlaying && !document.hidden) {
        this._stopEngine(false);
        this._startEngine();
      }
      this._updateUI();
    }

    toggleMute() {
      this.unlockAudio();
      this.muted = !this.muted;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(
          this.muted ? 0 : TARGET_MASTER_GAIN,
          this.ctx.currentTime,
          0.04
        );
      }
      if (!this.muted && this.userPlaying && this.bgPaused && !document.hidden) {
        this.bgPaused = false;
        this._startEngine();
      }
      this._updateUI();
    }

    _updateUI() {
      const track = TRACKS[this.trackIndex];
      const text = `♪ EKOL Radyo — ${track.title}   •   ♪ EKOL Radyo — ${track.title}`;
      if (this.marqueeEl) {
        this.marqueeEl.textContent = text;
      }
      if (this.toggleBtn) {
        this.toggleBtn.textContent = this.userPlaying ? "⏸" : "▶";
        this.toggleBtn.setAttribute(
          "aria-label",
          this.userPlaying ? "Radyoyu duraklat" : "Radyoyu çal"
        );
      }
      if (this.muteBtn) {
        this.muteBtn.textContent = this.muted ? "🔇" : "🔊";
        this.muteBtn.setAttribute(
          "aria-label",
          this.muted ? "Sesi aç" : "Sesi kapat"
        );
      }
      if (this.eqEl) {
        const audioRunning = !this.ctx || this.ctx.state === "running";
        const active = this.userPlaying && !this.muted && !this.bgPaused && audioRunning;
        this.eqEl.classList.toggle("is-playing", active);
      }
    }
  }

  window.EkolRadio = EkolRadio;
})();
