/* EKOL WebSocket Client: Heartbeat, Exponential Backoff, Sync & Lerp */

(() => {
  class EkolNetwork {
    constructor(handlers) {
      this.handlers = handlers || {};
      this.ws = null;
      this.intentionalClose = false;
      this.profile = null;

      this.reconnectAttempts = 0;
      this.reconnectTimer = null;
      this.heartbeatTimer = null;
      this.pongWatchdog = null;
      this.hasJoinedOnce = false;

      this.serverOffsetMs = 0;
      this.lastMoveSentAt = 0;
      this.lastSentMove = null;
      this.pendingAction = null;

      this._bindReconnectListeners();
    }

    isConnected() {
      return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
    }

    ensureConnected() {
      if (this.intentionalClose || !this.profile) return;
      if (!this.ws || this.ws.readyState > WebSocket.OPEN) {
        this.reconnectAttempts = 0;
        this._connectNow();
      }
    }

    _bindReconnectListeners() {
      const tryFastReconnect = () => {
        if (this.intentionalClose || !this.profile) return;
        if (!this.ws || this.ws.readyState > WebSocket.OPEN) {
          this.reconnectAttempts = 0;
          this._connectNow();
        }
      };

      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) tryFastReconnect();
      });
      window.addEventListener("focus", tryFastReconnect);
      window.addEventListener("online", tryFastReconnect);
    }

    connect(profile) {
      this.profile = { ...profile };
      this.intentionalClose = false;
      this.reconnectAttempts = 0;
      this.hasJoinedOnce = false;
      this._connectNow();
    }

    _connectNow() {
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        return;
      }

      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${proto}//${window.location.host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;

      if (this.handlers.onStatus) {
        this.handlers.onStatus("connecting");
      }

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.reconnectAttempts = 0;
        if (this.handlers.onStatus) this.handlers.onStatus("connected");
        this._sendRaw({
          type: "join",
          client_id: this.profile.client_id,
          nickname: this.profile.nickname,
          avatar_type: this.profile.avatar_type,
          has_ribbon: Boolean(this.profile.has_ribbon),
          has_tie: Boolean(this.profile.has_tie),
          accessories: [
            ...(this.profile.has_ribbon ? ["kurdele"] : []),
            ...(this.profile.has_tie ? ["kravat"] : []),
          ],
          auto_reconnect: this.hasJoinedOnce,
        });
        this._startHeartbeat();
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch (_) {
          return;
        }
        if (msg.server_time) {
          const parsed = Date.parse(msg.server_time);
          if (!Number.isNaN(parsed)) {
            this.serverOffsetMs = parsed - Date.now();
          }
        }
        if (msg.type === "pong") {
          if (this.pongWatchdog) {
            clearTimeout(this.pongWatchdog);
            this.pongWatchdog = null;
          }
          return;
        }
        if (msg.type === "room_state") {
          this.hasJoinedOnce = true;
          if (this.handlers.onMessage) {
            this.handlers.onMessage(msg);
          }
          if (this.pendingAction) {
            const action = this.pendingAction;
            this.pendingAction = null;
            this._sendRaw(action);
          }
          return;
        }
        if (this.handlers.onMessage) {
          this.handlers.onMessage(msg);
        }
      };

      ws.onclose = (event) => {
        if (this.ws !== ws) return;
        this._stopHeartbeat();
        if (this.handlers.onStatus) {
          this.handlers.onStatus(this.intentionalClose ? "closed" : "reconnecting");
        }
        if (!this.intentionalClose && this.profile) {
          // Do not spin reconnect loops if superseded, kicked, or while hidden
          if ((event && (event.code === 4000 || event.code === 4001)) || document.hidden) {
            return;
          }
          this._scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // onclose handles reconnection cleanly
      };
    }

    _scheduleReconnect() {
      if (this.reconnectTimer || this.intentionalClose || document.hidden) return;
      const delays = [1000, 2000, 4000, 8000, 15000];
      const delay = delays[Math.min(this.reconnectAttempts, delays.length - 1)];
      this.reconnectAttempts += 1;
      this.reconnectTimer = window.setTimeout(() => {
        this.reconnectTimer = null;
        this._connectNow();
      }, delay);
    }

    _startHeartbeat() {
      this._stopHeartbeat();
      this.heartbeatTimer = window.setInterval(() => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this._sendRaw({ type: "ping" });
        this.pongWatchdog = window.setTimeout(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.close();
          }
        }, 10000);
      }, 20000);
    }

    _stopHeartbeat() {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.pongWatchdog) {
        clearTimeout(this.pongWatchdog);
        this.pongWatchdog = null;
      }
    }

    _sendRaw(payload) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(payload));
        return true;
      }
      return false;
    }

    sendMove(x, y, dir, isMoving, force = false) {
      const now = performance.now();
      const rx = Math.round(x * 10) / 10;
      const ry = Math.round(y * 10) / 10;
      const sig = `${rx},${ry},${dir},${isMoving}`;

      if (!force && sig === this.lastSentMove) return;
      if (!force && now - this.lastMoveSentAt < 75) return; // ~13 Hz cap

      if (
        this._sendRaw({
          type: "move",
          x: rx,
          y: ry,
          dir,
          is_moving: isMoving,
        })
      ) {
        this.lastMoveSentAt = now;
        this.lastSentMove = sig;
      }
    }

    _sendOrQueue(payload) {
      if (this._sendRaw(payload)) {
        this.pendingAction = null;
        return true;
      }
      this.pendingAction = payload;
      this.ensureConnected();
      return false;
    }

    sendSit(seatId, actionSeq = null, durationMinutes = null) {
      const payload = { type: "sit", seat_id: seatId, action_seq: actionSeq };
      if (durationMinutes !== null && durationMinutes !== undefined) {
        payload.duration_minutes = durationMinutes;
      }
      return this._sendOrQueue(payload);
    }

    sendStartBreak(breakMinutes, actionSeq = null) {
      return this._sendOrQueue({
        type: "start_break",
        break_minutes: breakMinutes,
        action_seq: actionSeq,
      });
    }

    sendStand(actionSeq = null) {
      return this._sendOrQueue({ type: "stand", action_seq: actionSeq });
    }

    sendPlay(gameId, actionSeq = null) {
      return this._sendOrQueue({ type: "play", game_id: gameId, action_seq: actionSeq });
    }

    sendLeaveGame(actionSeq = null) {
      return this._sendOrQueue({ type: "leave_game", action_seq: actionSeq });
    }

    sendGameAction() {
      return this._sendRaw({ type: "game_action" });
    }

    sendChat(text) {
      return this._sendRaw({ type: "chat", text });
    }

    sendReportPlayer(targetClientId) {
      return this._sendRaw({ type: "report_player", target_client_id: targetClientId });
    }

    sendOrderFood(item) {
      return this._sendOrQueue({ type: "order_food", item });
    }

    sendPayFood(item) {
      return this._sendOrQueue({ type: "pay_food", item });
    }

    sendProfileUpdate(nickname, avatarType, hasRibbon = false, hasTie = false) {
      const accessories = [
        ...(hasRibbon ? ["kurdele"] : []),
        ...(hasTie ? ["kravat"] : []),
      ];
      if (this.profile) {
        this.profile.nickname = nickname;
        this.profile.avatar_type = avatarType;
        this.profile.has_ribbon = Boolean(hasRibbon);
        this.profile.has_tie = Boolean(hasTie);
        this.profile.accessories = accessories;
      }
      return this._sendRaw({
        type: "profile_update",
        nickname,
        avatar_type: avatarType,
        has_ribbon: Boolean(hasRibbon),
        has_tie: Boolean(hasTie),
        accessories,
      });
    }

    sendLeave() {
      this.intentionalClose = true;
      this._stopHeartbeat();
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      const ws = this.ws;
      const sent = this._sendRaw({ type: "leave" });
      this.ws = null;
      if (ws) {
        if (!sent) {
          try {
            ws.close(1000, "Kullanıcı çıkış yaptı.");
          } catch (_) {}
        } else {
          window.setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
              try {
                ws.close(1000, "Kullanıcı çıkış yaptı.");
              } catch (_) {}
            }
          }, 250);
        }
      }
    }

    disconnectSilently() {
      this.intentionalClose = true;
      this._stopHeartbeat();
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      const ws = this.ws;
      this.ws = null;
      if (ws) {
        try {
          ws.close(1000, "İptal edildi.");
        } catch (_) {}
      }
    }

    getServerNowMs() {
      return Date.now() + this.serverOffsetMs;
    }
  }

  window.EkolNetwork = EkolNetwork;
})();
