/* Keyboard and Mobile Touch D-Pad Input Controller for EKOL */

(() => {
  class EkolInput {
    constructor({ dpadButtons, onAction, isBlocked }) {
      this.keys = new Set();
      this.touchDirs = { up: false, down: false, left: false, right: false };
      this.activePointers = new Map(); // pointerId -> dir
      this.onAction = onAction;
      this.isBlocked = isBlocked || (() => false);

      this._bindKeyboard();
      this._bindTouchDpad(dpadButtons);
      this._bindSafetyRelease();
    }

    _bindKeyboard() {
      window.addEventListener("keydown", (e) => {
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "INPUT" || tag === "TEXTAREA" || this.isBlocked()) {
          return;
        }
        const k = e.key.toLowerCase();
        if (["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d"].includes(k)) {
          e.preventDefault();
          this.keys.add(k);
        } else if (k === "e" || k === " ") {
          e.preventDefault();
          if (!e.repeat && this.onAction) {
            this.onAction();
          }
        }
      });

      window.addEventListener("keyup", (e) => {
        this.keys.delete(e.key.toLowerCase());
      });
    }

    _bindTouchDpad(dpadButtons) {
      if (!dpadButtons) return;

      const releasePointer = (pointerId) => {
        const dir = this.activePointers.get(pointerId);
        if (!dir) return;
        this.activePointers.delete(pointerId);
        this._recomputeTouchDirs();
        const btn = dpadButtons[dir];
        if (btn) btn.classList.remove("is-pressed");
      };

      for (const [dir, btn] of Object.entries(dpadButtons)) {
        if (!btn) continue;

        btn.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          if (this.isBlocked()) return;
          try {
            btn.setPointerCapture(e.pointerId);
          } catch (_) {
            // Ignore if pointer capture is unavailable
          }
          this.activePointers.set(e.pointerId, dir);
          this._recomputeTouchDirs();
          btn.classList.add("is-pressed");
        });

        btn.addEventListener("pointerup", (e) => {
          e.preventDefault();
          releasePointer(e.pointerId);
        });
        btn.addEventListener("pointercancel", (e) => {
          releasePointer(e.pointerId);
        });
        btn.addEventListener("lostpointercapture", (e) => {
          releasePointer(e.pointerId);
        });
        btn.addEventListener("contextmenu", (e) => e.preventDefault());
      }
    }

    _recomputeTouchDirs() {
      this.touchDirs.up = false;
      this.touchDirs.down = false;
      this.touchDirs.left = false;
      this.touchDirs.right = false;
      for (const dir of this.activePointers.values()) {
        if (dir in this.touchDirs) {
          this.touchDirs[dir] = true;
        }
      }
    }

    _bindSafetyRelease() {
      const clearAll = () => {
        this.keys.clear();
        this.activePointers.clear();
        this._recomputeTouchDirs();
        document.querySelectorAll(".dpad-btn.is-pressed").forEach((el) => {
          el.classList.remove("is-pressed");
        });
      };
      window.addEventListener("blur", clearAll);
      window.addEventListener("pagehide", clearAll);
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) clearAll();
      });
    }

    getVector() {
      if (this.isBlocked()) {
        return { vx: 0, vy: 0 };
      }
      let vx = 0;
      let vy = 0;

      if (this.keys.has("a") || this.keys.has("arrowleft") || this.touchDirs.left) vx -= 1;
      if (this.keys.has("d") || this.keys.has("arrowright") || this.touchDirs.right) vx += 1;
      if (this.keys.has("w") || this.keys.has("arrowup") || this.touchDirs.up) vy -= 1;
      if (this.keys.has("s") || this.keys.has("arrowdown") || this.touchDirs.down) vy += 1;

      if (vx !== 0 && vy !== 0) {
        const inv = 1 / Math.SQRT2;
        vx *= inv;
        vy *= inv;
      }
      return { vx, vy };
    }
  }

  window.EkolInput = EkolInput;
})();
