/* EKOL Main Application Controller */

(() => {
  const MapData = window.EkolMap;
  const Sprites = window.EkolSprites;
  const EkolRenderer = window.EkolRenderer;
  const EkolInput = window.EkolInput;
  const EkolNetwork = window.EkolNetwork;
  const EkolRadio = window.EkolRadio;

  const STORAGE_KEYS = {
    CLIENT_ID: "ekol_client_id",
    NICKNAME: "ekol_nickname",
    AVATAR: "ekol_avatar_type",
    IOS_TIP_DISMISSED: "ekol_ios_tip_dismissed",
  };

  function generateUUID() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function formatHMS(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const hh = String(Math.floor(s / 3600)).padStart(2, "0");
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  function formatTurkishDuration(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h > 0) return `${h} sa ${m} dk`;
    if (m > 0) return `${m} dk`;
    return `${s} sn`;
  }

  // DOM References
  const canvas = document.getElementById("game-canvas");
  const hud = document.getElementById("hud");
  const countsPill = document.getElementById("room-counts-pill");
  const timerPill = document.getElementById("study-timer-pill");
  const timerText = document.getElementById("study-timer-text");
  const connPill = document.getElementById("conn-pill");
  const hudAvatarMini = document.getElementById("hud-avatar-mini");
  const profileBtn = document.getElementById("profile-btn");
  const topLeaveBtn = document.getElementById("top-leave-btn");
  const postStandLeaveBtn = document.getElementById("post-stand-leave-btn");
  const primaryActionBtn = document.getElementById("primary-action-btn");
  const toastEl = document.getElementById("toast");
  const iosTipBanner = document.getElementById("ios-tip-banner");
  const iosTipClose = document.getElementById("ios-tip-close");

  const welcomeModal = document.getElementById("welcome-modal");
  const welcomeForm = document.getElementById("welcome-form");
  const welcomeNicknameInput = document.getElementById("welcome-nickname");
  const welcomeAvatarGrid = document.getElementById("welcome-avatar-grid");
  const welcomeError = document.getElementById("welcome-error");

  const profileModal = document.getElementById("profile-modal");
  const profileForm = document.getElementById("profile-form");
  const profileNicknameInput = document.getElementById("profile-nickname");
  const profileAvatarGrid = document.getElementById("profile-avatar-grid");
  const profileTotalStats = document.getElementById("profile-total-stats");
  const profileError = document.getElementById("profile-error");
  const profileCancelBtn = document.getElementById("profile-cancel-btn");

  const exitScreen = document.getElementById("exit-screen");
  const exitSummary = document.getElementById("exit-summary");
  const rejoinBtn = document.getElementById("rejoin-btn");

  // State
  let clientId = localStorage.getItem(STORAGE_KEYS.CLIENT_ID);
  if (!clientId) {
    clientId = generateUUID();
    localStorage.setItem(STORAGE_KEYS.CLIENT_ID, clientId);
  }
  let savedNickname = localStorage.getItem(STORAGE_KEYS.NICKNAME) || "";
  let savedAvatar = localStorage.getItem(STORAGE_KEYS.AVATAR) || "female";

  let inRoom = false;
  let hasInitializedLocalPos = false;
  let hasStoodUpThisVisit = false;
  let pendingJoinProfile = null;
  let pendingProfileModalUpdate = false;
  let lastSessionDuration = 0;
  const ACTION_COOLDOWN_MS = 400;
  let nearestSeat = null;
  let nearestGameTable = null;
  let preActionPos = null;
  let optimisticKind = null;
  let lastActionTriggerMs = 0;
  let isActionPending = false;
  let pendingReleaseTimer = null;
  let localActionSeq = 0;
  let inFlightAction = null;
  let toastTimer = null;
  let swReg = null;

  const remotePlayers = new Map();
  let localPlayer = {
    client_id: clientId,
    nickname: savedNickname || "Öğrenci",
    avatar_type: savedAvatar,
    x: MapData.SPAWN.x,
    y: MapData.SPAWN.y,
    dir: MapData.SPAWN.dir,
    is_moving: false,
    is_studying: false,
    seat_id: null,
    study_started_at: null,
    total_study_seconds: 0,
    game_id: null,
    game_slot: null,
  };

  // Register Service Worker
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        swReg = reg;
      })
      .catch(() => {});
  }

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.classList.add("hidden");
    }, 3200);
  }

  function isIOSNonStandalone() {
    const ua = navigator.userAgent || "";
    const isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
    return isIOS && !isStandalone;
  }

  function maybeShowIOSTip() {
    if (!iosTipBanner) return;
    if (
      isIOSNonStandalone() &&
      localStorage.getItem(STORAGE_KEYS.IOS_TIP_DISMISSED) !== "1"
    ) {
      iosTipBanner.classList.remove("hidden");
    }
  }

  if (iosTipClose) {
    iosTipClose.addEventListener("click", () => {
      iosTipBanner.classList.add("hidden");
      localStorage.setItem(STORAGE_KEYS.IOS_TIP_DISMISSED, "1");
    });
  }

  async function triggerStudyNotification() {
    if (!("Notification" in window)) return;
    let perm = Notification.permission;
    if (perm === "default") {
      try {
        perm = await Notification.requestPermission();
      } catch (_) {
        return;
      }
    }
    if (perm !== "granted") return;

    const reg =
      swReg ||
      (navigator.serviceWorker && (await navigator.serviceWorker.getRegistration().catch(() => null)));

    if (reg && reg.active) {
      reg.active.postMessage({ type: "SHOW_STUDY_NOTIFICATION" });
    } else if (reg && typeof reg.showNotification === "function") {
      reg.showNotification("EKOL'desiniz", {
        body: "Ders çalışmaya devam ediyorsunuz. Bitirmek için uygulamaya dönüp 'Kalk' butonuna basın.",
        tag: "ekol-study",
        renotify: false,
        silent: true,
        icon: "/static/icons/icon-192.png",
      });
    }
  }

  async function clearStudyNotification() {
    if (!("serviceWorker" in navigator)) return;
    const reg =
      swReg || (await navigator.serviceWorker.getRegistration().catch(() => null));
    if (reg && reg.active) {
      reg.active.postMessage({ type: "CLEAR_STUDY_NOTIFICATION" });
    }
  }

  // Subsystems
  const renderer = new EkolRenderer(canvas);
  window.addEventListener("resize", () => renderer.resize());

  const radio = new EkolRadio({
    marqueeEl: document.getElementById("radio-marquee"),
    toggleBtn: document.getElementById("radio-toggle-btn"),
    nextBtn: document.getElementById("radio-next-btn"),
    muteBtn: document.getElementById("radio-mute-btn"),
  });

  const network = new EkolNetwork({
    onStatus: (status) => {
      if (!connPill) return;
      if (status === "reconnecting" || status === "connecting") {
        if (inRoom) connPill.classList.remove("hidden");
      } else {
        connPill.classList.add("hidden");
      }
    },
    onMessage: handleServerMessage,
  });

  const input = new EkolInput({
    dpadButtons: {
      up: document.getElementById("dpad-up"),
      down: document.getElementById("dpad-down"),
      left: document.getElementById("dpad-left"),
      right: document.getElementById("dpad-right"),
    },
    onAction: handlePrimaryAction,
    isBlocked: () =>
      !inRoom ||
      !welcomeModal.classList.contains("hidden") ||
      !profileModal.classList.contains("hidden") ||
      !exitScreen.classList.contains("hidden"),
  });

  // Avatar card selection wiring + live animated sprite previews
  function setupAvatarSelector(gridEl, initialAvatar) {
    let selected = initialAvatar || "female";
    const cards = Array.from(gridEl.querySelectorAll(".avatar-card"));
    const apply = (val) => {
      selected = val;
      for (const c of cards) {
        c.classList.toggle("is-selected", c.dataset.avatar === val);
      }
    };
    apply(selected);
    for (const c of cards) {
      c.addEventListener("click", () => apply(c.dataset.avatar));
    }
    return {
      get: () => selected,
      set: apply,
    };
  }

  const welcomeAvatarPicker = setupAvatarSelector(welcomeAvatarGrid, savedAvatar);
  const profileAvatarPicker = setupAvatarSelector(profileAvatarGrid, savedAvatar);

  // Animate avatar previews inside modals
  let previewFrame = 0;
  window.setInterval(() => {
    previewFrame = (previewFrame + 1) % 3;
    document.querySelectorAll(".avatar-preview").forEach((c) => {
      Sprites.drawAvatarPreview(c, c.dataset.avatar, previewFrame);
    });
  }, 320);

  function refreshMiniAvatar() {
    Sprites.drawAvatarPreview(hudAvatarMini, localPlayer.avatar_type, 0);
  }

  function updateRoomCounts(counts) {
    if (!counts || !countsPill) return;
    countsPill.textContent = `${counts.online ?? 0} Kişi • ${counts.studying ?? 0} Çalışıyor`;
  }

  function getGameCounts() {
    const counts = new Map();
    if (localPlayer && localPlayer.game_id) {
      counts.set(localPlayer.game_id, (counts.get(localPlayer.game_id) || 0) + 1);
    }
    for (const rp of remotePlayers.values()) {
      if (rp.game_id) {
        counts.set(rp.game_id, (counts.get(rp.game_id) || 0) + 1);
      }
    }
    return counts;
  }

  function updateActionButtons() {
    if (!primaryActionBtn) return;
    if (localPlayer.is_studying) {
      primaryActionBtn.disabled = false;
      primaryActionBtn.textContent = "Kalk";
      primaryActionBtn.className = "action-btn is-stand-mode";
      postStandLeaveBtn.classList.add("hidden");
    } else if (localPlayer.game_id) {
      primaryActionBtn.disabled = false;
      primaryActionBtn.textContent = "Ayrıl";
      primaryActionBtn.className = "action-btn is-game-leave";
      postStandLeaveBtn.classList.add("hidden");
    } else if (nearestGameTable) {
      const counts = getGameCounts();
      const occupied = counts.get(nearestGameTable.game_id) || 0;
      if (occupied >= 4) {
        primaryActionBtn.disabled = true;
        primaryActionBtn.textContent = "Dolu (4/4)";
        primaryActionBtn.className = "action-btn is-disabled";
      } else {
        primaryActionBtn.disabled = false;
        primaryActionBtn.textContent = "Oyna";
        primaryActionBtn.className = "action-btn is-play-ready";
      }
      postStandLeaveBtn.classList.toggle("hidden", !hasStoodUpThisVisit);
    } else if (nearestSeat) {
      primaryActionBtn.disabled = false;
      primaryActionBtn.textContent = "Otur";
      primaryActionBtn.className = "action-btn is-sit-ready";
      postStandLeaveBtn.classList.toggle("hidden", !hasStoodUpThisVisit);
    } else {
      primaryActionBtn.disabled = true;
      primaryActionBtn.textContent = "Otur";
      primaryActionBtn.className = "action-btn is-disabled";
      postStandLeaveBtn.classList.toggle("hidden", !hasStoodUpThisVisit);
    }
  }

  function updateTimerPill() {
    if (!timerPill || !timerText) return;
    if (!localPlayer.is_studying || !localPlayer.study_started_at) {
      timerPill.classList.add("hidden");
      return;
    }
    const startedMs = Date.parse(localPlayer.study_started_at);
    if (Number.isNaN(startedMs)) {
      timerPill.classList.add("hidden");
      return;
    }
    const elapsedSec = Math.max(0, (network.getServerNowMs() - startedMs) / 1000);
    timerText.textContent = `Çalışıyor • ${formatHMS(elapsedSec)}`;
    timerPill.classList.remove("hidden");
  }

  function lockActionCooldown() {
    isActionPending = true;
    lastActionTriggerMs = performance.now();
    if (pendingReleaseTimer) clearTimeout(pendingReleaseTimer);
    pendingReleaseTimer = window.setTimeout(() => {
      isActionPending = false;
      pendingReleaseTimer = null;
    }, ACTION_COOLDOWN_MS);
  }

  function isStaleLocalEvent(msg, expectedTypes) {
    if (!inFlightAction) return false;
    if (msg.action_seq !== undefined && msg.action_seq !== null) {
      return msg.action_seq < localActionSeq;
    }
    if (Date.now() - inFlightAction.startedAt < 1500) {
      if (expectedTypes && !expectedTypes.includes(inFlightAction.type)) {
        return true;
      }
      return true;
    }
    return false;
  }

  function handlePrimaryAction() {
    if (!inRoom || isActionPending) return;
    const nowMs = performance.now();
    if (nowMs - lastActionTriggerMs < ACTION_COOLDOWN_MS) return;

    if (localPlayer.is_studying) {
      lockActionCooldown();
      const seq = ++localActionSeq;
      const seat = MapData.SEATS[localPlayer.seat_id];
      const standX = seat ? seat.stand_x : localPlayer.x;
      const standY = seat ? seat.stand_y : localPlayer.y;
      const startedMs = localPlayer.study_started_at ? Date.parse(localPlayer.study_started_at) : NaN;
      const approxDuration = Number.isNaN(startedMs)
        ? 0
        : Math.max(0, Math.floor((network.getServerNowMs() - startedMs) / 1000));

      inFlightAction = { seq, type: "stand", startedAt: Date.now() };
      optimisticKind = "stand";
      preActionPos = null;
      localPlayer.is_studying = false;
      localPlayer.seat_id = null;
      localPlayer.study_started_at = null;
      localPlayer.x = standX;
      localPlayer.y = standY;
      localPlayer.is_moving = false;
      lastSessionDuration = approxDuration;
      hasStoodUpThisVisit = true;
      nearestSeat = null;
      updateTimerPill();
      updateActionButtons();
      clearStudyNotification();
      showToast(`Çalışma kaydedildi (${formatTurkishDuration(approxDuration)}).`);
      network.sendStand(seq);
      return;
    }

    if (localPlayer.game_id) {
      lockActionCooldown();
      const seq = ++localActionSeq;
      const gt = MapData.GAME_TABLES[localPlayer.game_id];
      const slot =
        gt && localPlayer.game_slot !== null && gt.slots[localPlayer.game_slot]
          ? gt.slots[localPlayer.game_slot]
          : null;
      inFlightAction = { seq, type: "leave_game", startedAt: Date.now() };
      optimisticKind = "leave_game";
      preActionPos = null;
      localPlayer.game_id = null;
      localPlayer.game_slot = null;
      if (slot) {
        localPlayer.x = slot.stand_x;
        localPlayer.y = slot.stand_y;
      }
      localPlayer.is_moving = false;
      nearestGameTable = null;
      updateActionButtons();
      network.sendLeaveGame(seq);
      return;
    }

    if (nearestGameTable) {
      const usedSlots = new Set();
      for (const rp of remotePlayers.values()) {
        if (rp.game_id === nearestGameTable.game_id && rp.game_slot !== null && rp.game_slot !== undefined) {
          usedSlots.add(rp.game_slot);
        }
      }
      const openSlot = nearestGameTable.slots.find((s) => !usedSlots.has(s.slot_index));
      if (!openSlot) {
        showToast("Bu masa dolu (4/4)!");
        return;
      }
      lockActionCooldown();
      const seq = ++localActionSeq;
      inFlightAction = { seq, type: "play", startedAt: Date.now() };
      preActionPos = { x: localPlayer.x, y: localPlayer.y, dir: localPlayer.dir };
      optimisticKind = "play";
      localPlayer.game_id = nearestGameTable.game_id;
      localPlayer.game_slot = openSlot.slot_index;
      localPlayer.x = openSlot.play_x;
      localPlayer.y = openSlot.play_y;
      localPlayer.dir = openSlot.play_dir;
      localPlayer.is_moving = false;
      nearestGameTable = null;
      updateActionButtons();
      showToast(`${MapData.GAME_TABLES[localPlayer.game_id].label} masasına katıldın!`);
      network.sendPlay(localPlayer.game_id, seq);
      return;
    }

    if (nearestSeat) {
      lockActionCooldown();
      const seq = ++localActionSeq;
      const seat = nearestSeat;
      inFlightAction = { seq, type: "sit", startedAt: Date.now() };
      preActionPos = { x: localPlayer.x, y: localPlayer.y, dir: localPlayer.dir };
      optimisticKind = "sit";
      localPlayer.is_studying = true;
      localPlayer.seat_id = seat.seat_id;
      localPlayer.x = seat.sit_x;
      localPlayer.y = seat.sit_y;
      localPlayer.dir = seat.sit_dir;
      localPlayer.is_moving = false;
      localPlayer.study_started_at = new Date(network.getServerNowMs()).toISOString();
      hasStoodUpThisVisit = false;
      nearestSeat = null;
      updateTimerPill();
      updateActionButtons();
      triggerStudyNotification();
      showToast("İyi çalışmalar! Kahven masaya geldi.");
      network.sendSit(seat.seat_id, seq);
    }
  }

  // Single event handler on primary action button (prevents pointerdown + click double-fire)
  primaryActionBtn.addEventListener("pointerdown", (e) => {
    if (primaryActionBtn.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    handlePrimaryAction();
  });

  function leaveEkol() {
    if (!inRoom) return;
    inRoom = false;
    hasInitializedLocalPos = false;
    clearStudyNotification();
    radio.pauseByUser();
    network.sendLeave();

    hud.classList.add("hidden");
    profileModal.classList.add("hidden");
    exitSummary.textContent =
      lastSessionDuration > 0
        ? `Son çalışma süren: ${formatTurkishDuration(lastSessionDuration)}. Verimli bir gündü!`
        : "EKOL Kafeterya her zaman seni bekliyor.";
    exitScreen.classList.remove("hidden");
  }

  topLeaveBtn.addEventListener("click", leaveEkol);
  postStandLeaveBtn.addEventListener("click", leaveEkol);

  rejoinBtn.addEventListener("click", () => {
    exitScreen.classList.add("hidden");
    hasInitializedLocalPos = false;
    hasStoodUpThisVisit = false;
    lastSessionDuration = 0;
    enterRoom({
      client_id: clientId,
      nickname: localPlayer.nickname,
      avatar_type: localPlayer.avatar_type,
    });
  });

  // Server WebSocket Event Handler
  function handleServerMessage(msg) {
    switch (msg.type) {
      case "room_state": {
        if (pendingJoinProfile) {
          localStorage.setItem(STORAGE_KEYS.NICKNAME, pendingJoinProfile.nickname);
          localStorage.setItem(STORAGE_KEYS.AVATAR, pendingJoinProfile.avatar_type);
          localPlayer.nickname = pendingJoinProfile.nickname;
          localPlayer.avatar_type = pendingJoinProfile.avatar_type;
          pendingJoinProfile = null;
          inRoom = true;
          welcomeModal.classList.add("hidden");
          exitScreen.classList.add("hidden");
          hud.classList.remove("hidden");
          maybeShowIOSTip();
        }
        remotePlayers.clear();
        const list = msg.players || [];
        const preserveInFlight =
          inFlightAction && Date.now() - inFlightAction.startedAt < 1500;
        for (const p of list) {
          if (p.client_id === clientId) {
            if (preserveInFlight) {
              localPlayer.total_study_seconds =
                p.total_study_seconds ?? localPlayer.total_study_seconds;
            } else if (!hasInitializedLocalPos || p.is_studying || p.game_id) {
              localPlayer = {
                ...localPlayer,
                ...p,
              };
              renderer.camX = localPlayer.x;
              renderer.camY = localPlayer.y;
              if (localPlayer.is_studying) {
                triggerStudyNotification();
              }
            } else {
              // Client is the sole authority for walking (x, y); never rubber-band on reconnect
              localPlayer.total_study_seconds =
                p.total_study_seconds ?? localPlayer.total_study_seconds;
              network.sendMove(
                localPlayer.x,
                localPlayer.y,
                localPlayer.dir,
                localPlayer.is_moving,
                true
              );
            }
            hasInitializedLocalPos = true;
          } else {
            remotePlayers.set(p.client_id, {
              ...p,
              targetX: p.x,
              targetY: p.y,
            });
          }
        }
        updateRoomCounts(msg.counts);
        refreshMiniAvatar();
        updateTimerPill();
        updateActionButtons();
        break;
      }

      case "player_joined": {
        const p = msg.player;
        if (p && p.client_id !== clientId) {
          remotePlayers.set(p.client_id, {
            ...p,
            targetX: p.x,
            targetY: p.y,
          });
        }
        updateRoomCounts(msg.counts);
        break;
      }

      case "positions": {
        const updates = msg.updates || [];
        for (const u of updates) {
          if (u.client_id === clientId) continue;
          const rp = remotePlayers.get(u.client_id);
          if (rp) {
            rp.targetX = u.x;
            rp.targetY = u.y;
            rp.dir = u.dir;
            rp.is_moving = u.is_moving;
          }
        }
        break;
      }

      case "player_sat": {
        updateRoomCounts(msg.counts);
        if (msg.client_id === clientId) {
          if (isStaleLocalEvent(msg, ["sit"])) break;
          const alreadyOptimistic =
            optimisticKind === "sit" && localPlayer.seat_id === msg.seat_id;
          optimisticKind = null;
          inFlightAction = null;
          preActionPos = null;
          localPlayer.is_studying = true;
          localPlayer.seat_id = msg.seat_id;
          localPlayer.x = msg.x;
          localPlayer.y = msg.y;
          localPlayer.dir = msg.dir;
          localPlayer.is_moving = false;
          localPlayer.study_started_at = msg.study_started_at;
          hasStoodUpThisVisit = false;
          updateTimerPill();
          updateActionButtons();
          if (!alreadyOptimistic) {
            triggerStudyNotification();
            showToast("İyi çalışmalar! Kahven masaya geldi.");
          }
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.is_studying = true;
            rp.seat_id = msg.seat_id;
            rp.x = msg.x;
            rp.y = msg.y;
            rp.targetX = msg.x;
            rp.targetY = msg.y;
            rp.dir = msg.dir;
            rp.is_moving = false;
            rp.study_started_at = msg.study_started_at;
          }
        }
        break;
      }

      case "player_stood": {
        updateRoomCounts(msg.counts);
        if (msg.client_id === clientId) {
          if (msg.reason !== "timeout" && isStaleLocalEvent(msg, ["stand"])) break;
          const alreadyOptimistic = optimisticKind === "stand";
          optimisticKind = null;
          inFlightAction = null;
          preActionPos = null;
          localPlayer.is_studying = false;
          localPlayer.seat_id = null;
          localPlayer.study_started_at = null;
          localPlayer.x = msg.x;
          localPlayer.y = msg.y;
          localPlayer.dir = msg.dir || localPlayer.dir;
          localPlayer.total_study_seconds =
            msg.total_study_seconds ?? localPlayer.total_study_seconds;
          lastSessionDuration = msg.duration_seconds || 0;
          hasStoodUpThisVisit = true;
          updateTimerPill();
          updateActionButtons();
          clearStudyNotification();
          if (msg.reason === "timeout") {
            showToast("8 saatlik çalışma süresi doldu, oturum kaydedildi.");
          } else if (!alreadyOptimistic) {
            showToast(`Çalışma kaydedildi (${formatTurkishDuration(lastSessionDuration)}).`);
          }
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.is_studying = false;
            rp.seat_id = null;
            rp.study_started_at = null;
            rp.x = msg.x;
            rp.y = msg.y;
            rp.targetX = msg.x;
            rp.targetY = msg.y;
            rp.is_moving = false;
          }
        }
        break;
      }

      case "player_updated": {
        if (msg.client_id === clientId) {
          localPlayer.nickname = msg.nickname;
          localPlayer.avatar_type = msg.avatar_type;
          localStorage.setItem(STORAGE_KEYS.NICKNAME, msg.nickname);
          localStorage.setItem(STORAGE_KEYS.AVATAR, msg.avatar_type);
          refreshMiniAvatar();
          if (pendingProfileModalUpdate) {
            pendingProfileModalUpdate = false;
            profileNicknameInput.classList.remove("is-invalid");
            profileError.classList.add("hidden");
            profileModal.classList.add("hidden");
            showToast("Profil güncellendi!");
          }
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.nickname = msg.nickname;
            rp.avatar_type = msg.avatar_type;
          }
        }
        break;
      }

      case "player_left": {
        remotePlayers.delete(msg.client_id);
        updateRoomCounts(msg.counts);
        updateActionButtons();
        break;
      }

      case "player_played": {
        if (msg.client_id === clientId) {
          if (isStaleLocalEvent(msg, ["play"])) break;
          const alreadyOptimistic =
            optimisticKind === "play" && localPlayer.game_id === msg.game_id;
          optimisticKind = null;
          inFlightAction = null;
          preActionPos = null;
          localPlayer.game_id = msg.game_id;
          localPlayer.game_slot = msg.game_slot;
          localPlayer.x = msg.x;
          localPlayer.y = msg.y;
          localPlayer.dir = msg.dir;
          localPlayer.is_moving = false;
          if (!alreadyOptimistic) {
            const gt = MapData.GAME_TABLES[msg.game_id];
            showToast(`${gt ? gt.label : "Oyun"} masasına katıldın!`);
          }
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.game_id = msg.game_id;
            rp.game_slot = msg.game_slot;
            rp.x = msg.x;
            rp.y = msg.y;
            rp.targetX = msg.x;
            rp.targetY = msg.y;
            rp.dir = msg.dir;
            rp.is_moving = false;
          }
        }
        updateActionButtons();
        break;
      }

      case "player_left_game": {
        if (msg.client_id === clientId) {
          if (isStaleLocalEvent(msg, ["leave_game"])) break;
          optimisticKind = null;
          inFlightAction = null;
          preActionPos = null;
          localPlayer.game_id = null;
          localPlayer.game_slot = null;
          localPlayer.x = msg.x;
          localPlayer.y = msg.y;
          localPlayer.dir = msg.dir || localPlayer.dir;
          localPlayer.is_moving = false;
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.game_id = null;
            rp.game_slot = null;
            rp.x = msg.x;
            rp.y = msg.y;
            rp.targetX = msg.x;
            rp.targetY = msg.y;
            rp.is_moving = false;
          }
        }
        updateActionButtons();
        break;
      }

      case "sit_rejected": {
        if (isStaleLocalEvent(msg, ["sit"])) break;
        if (optimisticKind === "sit") {
          optimisticKind = null;
          inFlightAction = null;
          localPlayer.is_studying = false;
          localPlayer.seat_id = null;
          localPlayer.study_started_at = null;
          if (preActionPos) {
            localPlayer.x = preActionPos.x;
            localPlayer.y = preActionPos.y;
            localPlayer.dir = preActionPos.dir;
          }
          preActionPos = null;
          clearStudyNotification();
          updateTimerPill();
          updateActionButtons();
        }
        showToast(msg.message || "Bu sandalye şu an dolu!");
        break;
      }

      case "play_rejected": {
        if (isStaleLocalEvent(msg, ["play"])) break;
        if (optimisticKind === "play") {
          optimisticKind = null;
          inFlightAction = null;
          localPlayer.game_id = null;
          localPlayer.game_slot = null;
          if (preActionPos) {
            localPlayer.x = preActionPos.x;
            localPlayer.y = preActionPos.y;
            localPlayer.dir = preActionPos.dir;
          }
          preActionPos = null;
          updateActionButtons();
        }
        showToast(msg.message || "Oyun masasına katılınamadı.");
        break;
      }

      case "error": {
        if (msg.code === "NICKNAME_TAKEN") {
          const errText =
            msg.message ||
            "Bu takma ad şu an kullanılıyor. Lütfen farklı bir isim seçin.";
          if (pendingProfileModalUpdate || !profileModal.classList.contains("hidden")) {
            pendingProfileModalUpdate = false;
            profileError.textContent = errText;
            profileError.classList.remove("hidden");
            profileNicknameInput.classList.add("is-invalid");
            profileNicknameInput.focus();
          } else {
            const rejectedNick =
              (pendingJoinProfile && pendingJoinProfile.nickname) ||
              localPlayer.nickname ||
              welcomeNicknameInput.value.trim();
            pendingJoinProfile = null;
            inRoom = false;
            hasInitializedLocalPos = false;
            network.disconnectSilently();
            hud.classList.add("hidden");
            exitScreen.classList.add("hidden");
            welcomeNicknameInput.value = rejectedNick;
            welcomeError.textContent = errText;
            welcomeError.classList.remove("hidden");
            welcomeNicknameInput.classList.add("is-invalid");
            welcomeModal.classList.remove("hidden");
            welcomeNicknameInput.focus();
          }
          break;
        }
        showToast(msg.message || "Bir hata oluştu.");
        break;
      }
    }
  }

  function enterRoom(profile, keepWelcomeOpen = false) {
    if (keepWelcomeOpen) {
      pendingJoinProfile = { ...profile };
      network.connect(profile);
      return;
    }
    localPlayer.nickname = profile.nickname;
    localPlayer.avatar_type = profile.avatar_type;
    inRoom = true;
    welcomeModal.classList.add("hidden");
    exitScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    refreshMiniAvatar();
    maybeShowIOSTip();
    network.connect(profile);
  }

  welcomeNicknameInput.addEventListener("input", () => {
    welcomeNicknameInput.classList.remove("is-invalid");
    welcomeError.classList.add("hidden");
  });

  profileNicknameInput.addEventListener("input", () => {
    profileNicknameInput.classList.remove("is-invalid");
    profileError.classList.add("hidden");
  });

  // Welcome Form
  welcomeForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const nick = welcomeNicknameInput.value.trim().slice(0, 16);
    if (!nick) {
      welcomeError.textContent = "Lütfen bir takma ad gir.";
      welcomeError.classList.remove("hidden");
      welcomeNicknameInput.classList.add("is-invalid");
      return;
    }
    welcomeNicknameInput.classList.remove("is-invalid");
    welcomeError.classList.add("hidden");
    const avatar = welcomeAvatarPicker.get();
    enterRoom({ client_id: clientId, nickname: nick, avatar_type: avatar }, true);
  });

  // Profile Edit Modal
  profileBtn.addEventListener("click", () => {
    profileNicknameInput.value = localPlayer.nickname;
    profileAvatarPicker.set(localPlayer.avatar_type);
    profileTotalStats.textContent = `Toplam Çalışma: ${formatTurkishDuration(
      localPlayer.total_study_seconds || 0
    )}`;
    profileNicknameInput.classList.remove("is-invalid");
    profileError.classList.add("hidden");
    profileModal.classList.remove("hidden");
  });

  profileCancelBtn.addEventListener("click", () => {
    pendingProfileModalUpdate = false;
    profileNicknameInput.classList.remove("is-invalid");
    profileModal.classList.add("hidden");
  });

  profileForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const nick = profileNicknameInput.value.trim().slice(0, 16);
    if (!nick) {
      profileError.textContent = "Takma ad boş bırakılamaz.";
      profileError.classList.remove("hidden");
      profileNicknameInput.classList.add("is-invalid");
      return;
    }
    profileNicknameInput.classList.remove("is-invalid");
    profileError.classList.add("hidden");
    const avatar = profileAvatarPicker.get();
    pendingProfileModalUpdate = true;
    network.sendProfileUpdate(nick, avatar);
  });

  // Main 60 FPS Game Loop
  const WALK_SPEED = 148; // px / second
  let lastFrameTime = performance.now();
  let lastHudTick = 0;

  function gameLoop(nowMs) {
    const dt = Math.min(0.05, (nowMs - lastFrameTime) / 1000);
    lastFrameTime = nowMs;

    if (inRoom) {
      // 1. Local walking movement & sliding collision
      if (!localPlayer.is_studying && !localPlayer.game_id) {
        const { vx, vy } = input.getVector();
        const moving = vx !== 0 || vy !== 0;

        if (moving) {
          if (Math.abs(vx) >= Math.abs(vy)) {
            localPlayer.dir = vx < 0 ? "left" : "right";
          } else {
            localPlayer.dir = vy < 0 ? "up" : "down";
          }
          const next = MapData.resolveMovement(
            localPlayer.x,
            localPlayer.y,
            vx * WALK_SPEED * dt,
            vy * WALK_SPEED * dt
          );
          localPlayer.x = next.x;
          localPlayer.y = next.y;
          localPlayer.is_moving = true;
          network.sendMove(localPlayer.x, localPlayer.y, localPlayer.dir, true, false);
        } else if (localPlayer.is_moving) {
          localPlayer.is_moving = false;
          network.sendMove(localPlayer.x, localPlayer.y, localPlayer.dir, false, true);
        }

        // Check nearest game table (billiards / foosball) and nearest available study seat
        const occupiedSeats = new Set();
        for (const rp of remotePlayers.values()) {
          if (rp.is_studying && rp.seat_id) occupiedSeats.add(rp.seat_id);
        }
        const gameCandidate = MapData.findNearestGameTable(localPlayer.x, localPlayer.y, 56);
        const seatCandidate = gameCandidate
          ? null
          : MapData.findNearestAvailableSeat(localPlayer.x, localPlayer.y, occupiedSeats, 66);

        const prevGameId = nearestGameTable ? nearestGameTable.game_id : null;
        const nextGameId = gameCandidate ? gameCandidate.game_id : null;
        const prevSeatId = nearestSeat ? nearestSeat.seat_id : null;
        const nextSeatId = seatCandidate ? seatCandidate.seat_id : null;

        nearestGameTable = gameCandidate;
        nearestSeat = seatCandidate;
        if (prevGameId !== nextGameId || prevSeatId !== nextSeatId) {
          updateActionButtons();
        }
      } else {
        nearestSeat = null;
        nearestGameTable = null;
      }

      // 2. Smooth remote player interpolation (lerp)
      const lerpAlpha = Math.min(1, dt * 12);
      for (const rp of remotePlayers.values()) {
        if (
          !rp.is_studying &&
          !rp.game_id &&
          rp.targetX !== undefined &&
          rp.targetY !== undefined
        ) {
          rp.x += (rp.targetX - rp.x) * lerpAlpha;
          rp.y += (rp.targetY - rp.y) * lerpAlpha;
        }
      }

      // 3. Refresh study timer once every ~250ms
      if (localPlayer.is_studying && nowMs - lastHudTick > 250) {
        lastHudTick = nowMs;
        updateTimerPill();
      }
    }

    // Always render cafeteria scene (cozy live backdrop even behind Welcome Modal)
    renderer.update(dt, inRoom ? localPlayer : null, remotePlayers);
    renderer.render(
      nowMs / 1000,
      inRoom ? localPlayer : null,
      remotePlayers,
      inRoom ? nearestSeat : null,
      inRoom ? nearestGameTable : null,
      inRoom ? getGameCounts() : null
    );

    requestAnimationFrame(gameLoop);
  }

  // Zero-Friction Startup: Auto-rejoin if user already saved profile in localStorage!
  if (savedNickname.trim()) {
    welcomeNicknameInput.value = savedNickname;
    enterRoom({
      client_id: clientId,
      nickname: savedNickname.trim().slice(0, 16),
      avatar_type: savedAvatar,
    });
  } else {
    // Draw initial modal previews immediately
    document.querySelectorAll(".avatar-preview").forEach((c) => {
      Sprites.drawAvatarPreview(c, c.dataset.avatar, 0);
    });
  }

  requestAnimationFrame(gameLoop);
})();
