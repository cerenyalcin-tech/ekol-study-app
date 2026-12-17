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
    ACCESSORY: "ekol_accessory",
    HAS_RIBBON: "ekol_has_ribbon",
    HAS_TIE: "ekol_has_tie",
    IOS_TIP_DISMISSED: "ekol_ios_tip_dismissed",
    MUTED_NICKNAMES: "ekol_muted_nicknames",
  };

  function normalizeNick(raw) {
    return String(raw || "")
      .trim()
      .slice(0, 16)
      .replace(/İ/g, "i")
      .replace(/I/g, "ı")
      .toLowerCase();
  }

  function loadMutedNicknames() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.MUTED_NICKNAMES);
      const arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) {
        return new Set(arr.map(normalizeNick).filter(Boolean));
      }
    } catch (_) {}
    return new Set();
  }

  function readSavedAccessories() {
    const rawR = localStorage.getItem(STORAGE_KEYS.HAS_RIBBON);
    const rawT = localStorage.getItem(STORAGE_KEYS.HAS_TIE);
    if (rawR !== null || rawT !== null) {
      return { hasRibbon: rawR === "1", hasTie: rawT === "1" };
    }
    const legacy = localStorage.getItem(STORAGE_KEYS.ACCESSORY) || "none";
    return {
      hasRibbon: legacy.includes("ribbon"),
      hasTie: legacy.includes("tie"),
    };
  }

  function formatStudyWheelSummary(hours, minutes) {
    if (hours > 0) {
      return `${hours} saat ${String(minutes).padStart(2, "0")} dk`;
    }
    return `${minutes} dk`;
  }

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

  function getConsumeVerb(item) {
    return MapData.isDrinkItem(item) ? "içiyor" : "yiyor";
  }

  function getConsumeCanVerb(item) {
    return MapData.isDrinkItem(item) ? "içebilirsin" : "yiyebilirsin";
  }

  function hasUnpaidOrder() {
    return Boolean(localPlayer.order_item && !localPlayer.order_paid);
  }

  // DOM References
  const canvas = document.getElementById("game-canvas");
  const hud = document.getElementById("hud");
  const countsPill = document.getElementById("room-counts-pill");
  const timerPill = document.getElementById("study-timer-pill");
  const timerText = document.getElementById("study-timer-text");
  const orderStatusPill = document.getElementById("order-status-pill");
  const gameMatchPill = document.getElementById("game-match-pill");
  const connPill = document.getElementById("conn-pill");
  const hudAvatarMini = document.getElementById("hud-avatar-mini");
  const profileBtn = document.getElementById("profile-btn");
  const topLeaveBtn = document.getElementById("top-leave-btn");
  const postStandLeaveBtn = document.getElementById("post-stand-leave-btn");
  const recenterCamBtn = document.getElementById("recenter-cam-btn");
  const gameActionBtn = document.getElementById("game-action-btn");
  const primaryActionBtn = document.getElementById("primary-action-btn");
  const toastEl = document.getElementById("toast");
  const graceBannerEl = document.getElementById("grace-banner");
  const goalBannerEl = document.getElementById("goal-banner");
  const winnerBannerEl = document.getElementById("winner-banner");
  const iosTipBanner = document.getElementById("ios-tip-banner");
  const iosTipClose = document.getElementById("ios-tip-close");

  const chatPanel = document.getElementById("chat-panel");
  const chatToggleBtn = document.getElementById("chat-toggle-btn");
  const chatCloseBtn = document.getElementById("chat-close-btn");
  const chatUnreadDot = document.getElementById("chat-unread-dot");
  const chatMessagesEl = document.getElementById("chat-messages");
  const chatForm = document.getElementById("chat-form");
  const chatInput = document.getElementById("chat-input");
  const chatWordCounter = document.getElementById("chat-word-counter");

  const welcomeModal = document.getElementById("welcome-modal");
  const welcomeForm = document.getElementById("welcome-form");
  const welcomeNicknameInput = document.getElementById("welcome-nickname");
  const welcomeAvatarGrid = document.getElementById("welcome-avatar-grid");
  const welcomeAccessoryGrid = document.getElementById("welcome-accessory-grid");
  const welcomeError = document.getElementById("welcome-error");

  const profileModal = document.getElementById("profile-modal");
  const profileForm = document.getElementById("profile-form");
  const profileNicknameInput = document.getElementById("profile-nickname");
  const profileAvatarGrid = document.getElementById("profile-avatar-grid");
  const profileAccessoryGrid = document.getElementById("profile-accessory-grid");
  const profileTotalStats = document.getElementById("profile-total-stats");
  const profileError = document.getElementById("profile-error");
  const profileCancelBtn = document.getElementById("profile-cancel-btn");

  const menuModal = document.getElementById("menu-modal");
  const menuListEl = document.getElementById("menu-list");
  const menuCloseBtn = document.getElementById("menu-close-btn");

  const cashierModal = document.getElementById("cashier-modal");
  const cashierItemBtn = document.getElementById("cashier-item-btn");
  const cashierPayBox = document.getElementById("cashier-pay-box");
  const cashierPayBtn = document.getElementById("cashier-pay-btn");
  const cashierCloseBtn = document.getElementById("cashier-close-btn");

  const studyPickerModal = document.getElementById("study-picker-modal");
  const studyHourWheelEl = document.getElementById("study-hour-wheel");
  const studyMinWheelEl = document.getElementById("study-min-wheel");
  const studyPickerSummary = document.getElementById("study-picker-summary");
  const studyPickerCancelBtn = document.getElementById("study-picker-cancel-btn");
  const studyPickerStartBtn = document.getElementById("study-picker-start-btn");

  const breakPickerModal = document.getElementById("break-picker-modal");
  const breakMinWheelEl = document.getElementById("break-min-wheel");
  const breakPickerSummary = document.getElementById("break-picker-summary");
  const breakPickerCancelBtn = document.getElementById("break-picker-cancel-btn");
  const breakPickerStartBtn = document.getElementById("break-picker-start-btn");

  const playersModal = document.getElementById("players-modal");
  const playersListEl = document.getElementById("players-list");
  const playersCloseBtn = document.getElementById("players-close-btn");

  const exitScreen = document.getElementById("exit-screen");
  const exitTitle = document.getElementById("exit-title");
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
  const initialAcc = readSavedAccessories();
  let savedHasRibbon = initialAcc.hasRibbon;
  let savedHasTie = initialAcc.hasTie;

  let inRoom = false;
  let hasInitializedLocalPos = false;
  let hasStoodUpThisVisit = false;
  let pendingJoinProfile = null;
  let pendingProfileModalUpdate = false;
  let lastSessionDuration = 0;
  const ACTION_COOLDOWN_MS = 400;
  let nearestSeat = null;
  let pendingStudySeat = null;
  let nearestGameTable = null;
  let nearFoodWindow = false;
  let nearCashier = false;
  let preActionPos = null;
  let optimisticKind = null;
  let lastActionTriggerMs = 0;
  let isActionPending = false;
  let pendingReleaseTimer = null;
  let localActionSeq = 0;
  let inFlightAction = null;
  let toastTimer = null;
  let goalTimer = null;
  let winnerTimer = null;
  let swReg = null;
  let graceNotifiedForEndIso = null;

  const remotePlayers = new Map();
  const gameMatches = new Map();
  const mutedNicknames = loadMutedNicknames();
  const reportedClientIds = new Set();
  let lastModalOpenedAtMs = 0;

  function markModalOpened() {
    lastModalOpenedAtMs = performance.now();
  }

  function isWithinModalOpenGuard() {
    return performance.now() - lastModalOpenedAtMs < 200;
  }

  function saveMutedNicknames() {
    try {
      localStorage.setItem(
        STORAGE_KEYS.MUTED_NICKNAMES,
        JSON.stringify(Array.from(mutedNicknames))
      );
    } catch (_) {}
  }
  let localPlayer = {
    client_id: clientId,
    nickname: savedNickname || "Öğrenci",
    avatar_type: savedAvatar,
    accessory: Sprites.normalizeAccessoryKey(savedHasRibbon, savedHasTie),
    has_ribbon: savedHasRibbon,
    has_tie: savedHasTie,
    x: MapData.SPAWN.x,
    y: MapData.SPAWN.y,
    dir: MapData.SPAWN.dir,
    is_moving: false,
    is_studying: false,
    seat_id: null,
    study_started_at: null,
    study_ends_at: null,
    in_study_grace: false,
    grace_ends_at: null,
    on_break: false,
    break_ends_at: null,
    total_study_seconds: 0,
    order_item: null,
    order_paid: false,
    is_eating: false,
    eating_ends_at: null,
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

  function showGoalBanner(message) {
    if (!goalBannerEl) return;
    goalBannerEl.textContent = message;
    goalBannerEl.classList.remove("hidden");
    if (goalTimer) clearTimeout(goalTimer);
    goalTimer = window.setTimeout(() => {
      goalBannerEl.classList.add("hidden");
    }, 1050);
  }

  function showWinnerBanner(message) {
    if (!winnerBannerEl) return;
    winnerBannerEl.textContent = message;
    winnerBannerEl.classList.remove("hidden");
    if (winnerTimer) clearTimeout(winnerTimer);
    winnerTimer = window.setTimeout(() => {
      winnerBannerEl.classList.add("hidden");
    }, 4500);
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

  async function triggerSwNotice(messageType, fallbackTitle, fallbackBody, tag) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const reg =
      swReg ||
      (navigator.serviceWorker && (await navigator.serviceWorker.getRegistration().catch(() => null)));
    if (reg && reg.active) {
      reg.active.postMessage({ type: messageType });
    } else if (reg && typeof reg.showNotification === "function") {
      reg.showNotification(fallbackTitle, {
        body: fallbackBody,
        tag,
        renotify: true,
        silent: false,
        icon: "/static/icons/icon-192.png",
      });
    }
  }

  async function clearBreakNotification() {
    if (!("serviceWorker" in navigator)) return;
    const reg =
      swReg || (await navigator.serviceWorker.getRegistration().catch(() => null));
    if (reg && reg.active) {
      reg.active.postMessage({ type: "CLEAR_BREAK_NOTIFICATION" });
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
    eqEl: document.getElementById("radio-eq"),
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

  function isAnyModalOpen() {
    return (
      !welcomeModal.classList.contains("hidden") ||
      !profileModal.classList.contains("hidden") ||
      !menuModal.classList.contains("hidden") ||
      !cashierModal.classList.contains("hidden") ||
      !studyPickerModal.classList.contains("hidden") ||
      !breakPickerModal.classList.contains("hidden") ||
      (playersModal && !playersModal.classList.contains("hidden")) ||
      !exitScreen.classList.contains("hidden")
    );
  }

  const input = new EkolInput({
    dpadButtons: {
      up: document.getElementById("dpad-up"),
      down: document.getElementById("dpad-down"),
      left: document.getElementById("dpad-left"),
      right: document.getElementById("dpad-right"),
    },
    onAction: handlePrimaryAction,
    isBlocked: () =>
      !inRoom || isAnyModalOpen() || document.activeElement === chatInput,
  });

  // Free-Look Camera Panning (touch-drag on mobile, left-click drag on PC)
  let panPointerId = null;
  let panStartX = 0;
  let panStartY = 0;
  let panLastX = 0;
  let panLastY = 0;
  let panMoved = false;

  function cancelPanAndRecenter() {
    panPointerId = null;
    panMoved = false;
    canvas.classList.remove("is-panning");
    renderer.recenterCamera();
    if (recenterCamBtn) recenterCamBtn.classList.add("hidden");
  }

  if (recenterCamBtn) {
    recenterCamBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      cancelPanAndRecenter();
    });
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (!inRoom || isAnyModalOpen() || panPointerId !== null) return;
    if (
      e.target !== canvas ||
      (e.target &&
        e.target.closest(
          ".hud, .modal-backdrop, .modal-card, .chat-widget, .radio-widget, .touch-cluster, button, input, label"
        ))
    ) {
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    panPointerId = e.pointerId;
    panStartX = e.clientX;
    panStartY = e.clientY;
    panLastX = e.clientX;
    panLastY = e.clientY;
    panMoved = false;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {
      // Ignore if pointer capture is unavailable
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== panPointerId) return;
    if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
      panPointerId = null;
      panMoved = false;
      canvas.classList.remove("is-panning");
      return;
    }
    const dx = e.clientX - panLastX;
    const dy = e.clientY - panLastY;
    if (!panMoved) {
      if (Math.hypot(e.clientX - panStartX, e.clientY - panStartY) < 4) return;
      panMoved = true;
      canvas.classList.add("is-panning");
    }
    renderer.panByScreenDelta(dx, dy, localPlayer);
    panLastX = e.clientX;
    panLastY = e.clientY;
    if (recenterCamBtn) {
      recenterCamBtn.classList.toggle("hidden", !renderer.isPannedAway(localPlayer));
    }
  });

  const endCanvasPan = (e) => {
    if (e.pointerId !== panPointerId) return;
    panPointerId = null;
    panMoved = false;
    canvas.classList.remove("is-panning");
  };
  canvas.addEventListener("pointerup", endCanvasPan);
  canvas.addEventListener("pointercancel", endCanvasPan);
  canvas.addEventListener("lostpointercapture", endCanvasPan);

  // Avatar & Accessory selectors + live animated sprite previews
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

  function setupAccessoryCheckboxes(gridEl, initRibbon, initTie, onChange) {
    const ribbonCb = gridEl.querySelector('input[data-acc="ribbon"]');
    const tieCb = gridEl.querySelector('input[data-acc="tie"]');
    const syncClasses = () => {
      for (const cb of [ribbonCb, tieCb]) {
        if (!cb) continue;
        const card = cb.closest(".accessory-check-card");
        if (card) card.classList.toggle("is-checked", cb.checked);
      }
    };
    const set = (hasRibbon, hasTie) => {
      if (ribbonCb) ribbonCb.checked = Boolean(hasRibbon);
      if (tieCb) tieCb.checked = Boolean(hasTie);
      syncClasses();
      if (onChange) onChange(Boolean(hasRibbon), Boolean(hasTie));
    };
    set(initRibbon, initTie);
    for (const cb of [ribbonCb, tieCb]) {
      if (!cb) continue;
      cb.addEventListener("change", () => {
        syncClasses();
        if (onChange) {
          onChange(Boolean(ribbonCb && ribbonCb.checked), Boolean(tieCb && tieCb.checked));
        }
      });
    }
    return {
      get: () => ({
        hasRibbon: Boolean(ribbonCb && ribbonCb.checked),
        hasTie: Boolean(tieCb && tieCb.checked),
      }),
      set,
    };
  }

  const welcomeAvatarPicker = setupAvatarSelector(welcomeAvatarGrid, savedAvatar);
  const profileAvatarPicker = setupAvatarSelector(profileAvatarGrid, savedAvatar);

  let previewFrame = 0;
  let welcomeAccessoryPicker = null;
  let profileAccessoryPicker = null;

  function refreshWelcomePreviews(accOverride) {
    const state =
      accOverride !== undefined
        ? accOverride
        : welcomeAccessoryPicker
        ? welcomeAccessoryPicker.get()
        : { hasRibbon: savedHasRibbon, hasTie: savedHasTie };
    const accKey = Sprites.normalizeAccessoryKey(state.hasRibbon, state.hasTie);
    welcomeAvatarGrid.querySelectorAll(".avatar-preview").forEach((c) => {
      Sprites.drawAvatarPreview(c, c.dataset.avatar, previewFrame, accKey);
    });
  }

  function refreshProfilePreviews(accOverride) {
    const state =
      accOverride !== undefined
        ? accOverride
        : profileAccessoryPicker
        ? profileAccessoryPicker.get()
        : { hasRibbon: localPlayer.has_ribbon, hasTie: localPlayer.has_tie };
    const accKey = Sprites.normalizeAccessoryKey(state.hasRibbon, state.hasTie);
    profileAvatarGrid.querySelectorAll(".avatar-preview").forEach((c) => {
      Sprites.drawAvatarPreview(c, c.dataset.avatar, previewFrame, accKey);
    });
  }

  welcomeAccessoryPicker = setupAccessoryCheckboxes(
    welcomeAccessoryGrid,
    savedHasRibbon,
    savedHasTie,
    (hasRibbon, hasTie) => refreshWelcomePreviews({ hasRibbon, hasTie })
  );
  profileAccessoryPicker = setupAccessoryCheckboxes(
    profileAccessoryGrid,
    savedHasRibbon,
    savedHasTie,
    (hasRibbon, hasTie) => refreshProfilePreviews({ hasRibbon, hasTie })
  );

  // Animate avatar previews inside modals
  window.setInterval(() => {
    previewFrame = (previewFrame + 1) % 3;
    refreshWelcomePreviews();
    refreshProfilePreviews();
  }, 320);

  function refreshMiniAvatar() {
    const accKey = Sprites.normalizeAccessoryKey(
      localPlayer.has_ribbon,
      localPlayer.has_tie,
      localPlayer.accessory
    );
    Sprites.drawAvatarPreview(hudAvatarMini, localPlayer.avatar_type, 0, accKey);
  }

  // Alarm-style scroll-snap wheel drum controller
  function createWheelDrum(scrollerEl, values, formatFn, onSelect) {
    const ITEM_H = 44;
    let currentIndex = 0;
    let scrollTimer = null;

    scrollerEl.innerHTML = "";
    const topSpacer = document.createElement("div");
    topSpacer.className = "wheel-spacer";
    scrollerEl.appendChild(topSpacer);

    const items = values.map((val, idx) => {
      const div = document.createElement("div");
      div.className = "wheel-item";
      div.dataset.value = String(val);
      div.textContent = formatFn ? formatFn(val) : String(val);
      div.addEventListener("click", () => setValue(val, true));
      scrollerEl.appendChild(div);
      return div;
    });

    const botSpacer = document.createElement("div");
    botSpacer.className = "wheel-spacer";
    scrollerEl.appendChild(botSpacer);

    function markActive(idx) {
      currentIndex = Math.max(0, Math.min(values.length - 1, idx));
      items.forEach((el, i) => {
        el.classList.toggle("is-active", i === currentIndex);
      });
    }

    function setValue(val, smooth = false) {
      const idx = values.indexOf(val);
      if (idx === -1) return;
      markActive(idx);
      scrollerEl.scrollTo({
        top: idx * ITEM_H,
        behavior: smooth ? "smooth" : "auto",
      });
      if (onSelect) onSelect(values[currentIndex]);
    }

    scrollerEl.addEventListener("scroll", () => {
      const idx = Math.max(
        0,
        Math.min(values.length - 1, Math.round(scrollerEl.scrollTop / ITEM_H))
      );
      if (idx !== currentIndex) {
        markActive(idx);
        if (onSelect) onSelect(values[currentIndex]);
      }
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        const snapIdx = Math.max(
          0,
          Math.min(values.length - 1, Math.round(scrollerEl.scrollTop / ITEM_H))
        );
        const targetTop = snapIdx * ITEM_H;
        if (Math.abs(scrollerEl.scrollTop - targetTop) > 1) {
          scrollerEl.scrollTo({ top: targetTop, behavior: "smooth" });
        }
      }, 90);
    });

    markActive(0);
    return {
      getValue: () => values[currentIndex],
      setValue,
      getItems: () => items,
    };
  }

  let studyHourWheel = null;
  let studyMinWheel = null;
  let breakMinWheel = null;
  let studyWheelUpdating = false;

  function syncStudyPickerState() {
    if (!studyHourWheel || !studyMinWheel || studyWheelUpdating) return;
    studyWheelUpdating = true;
    const h = studyHourWheel.getValue();
    let m = studyMinWheel.getValue();
    if (h === 2 && m !== 0) {
      m = 0;
      studyMinWheel.setValue(0, false);
    } else if (h === 0 && m < 5) {
      m = 5;
      studyMinWheel.setValue(5, false);
    }
    const minItems = studyMinWheel.getItems();
    for (let i = 0; i < minItems.length; i++) {
      const disabled = (h === 2 && i > 0) || (h === 0 && i < 5);
      minItems[i].classList.toggle("is-disabled", disabled);
    }
    if (studyPickerSummary) {
      studyPickerSummary.textContent = formatStudyWheelSummary(h, m);
    }
    studyWheelUpdating = false;
  }

  studyHourWheel = createWheelDrum(
    studyHourWheelEl,
    [0, 1, 2],
    (v) => String(v),
    () => syncStudyPickerState()
  );
  studyMinWheel = createWheelDrum(
    studyMinWheelEl,
    Array.from({ length: 60 }, (_, i) => i),
    (v) => String(v).padStart(2, "0"),
    () => syncStudyPickerState()
  );
  breakMinWheel = createWheelDrum(
    breakMinWheelEl,
    Array.from({ length: 30 }, (_, i) => i + 1),
    (v) => String(v).padStart(2, "0"),
    (v) => {
      if (breakPickerSummary) breakPickerSummary.textContent = `${v} dk`;
    }
  );

  function updateRoomCounts(counts) {
    if (!counts || !countsPill) return;
    countsPill.textContent = `👥 Kişiler • ${counts.online ?? 0} Kişi • ${counts.studying ?? 0} Çalışıyor`;
  }

  function applyMuteToChatLog() {
    if (!chatMessagesEl) return;
    for (const row of Array.from(chatMessagesEl.children)) {
      const norm = row.dataset.normNick;
      if (norm) {
        row.classList.toggle("hidden", mutedNicknames.has(norm));
      }
    }
  }

  function toggleMutePlayer(nickname, targetClientId) {
    const norm = normalizeNick(nickname);
    if (!norm) return;
    const willMute = !mutedNicknames.has(norm);
    if (willMute) {
      mutedNicknames.add(norm);
      if (targetClientId) renderer.speechBubbles.delete(targetClientId);
      showToast(`${nickname} susturuldu.`);
    } else {
      mutedNicknames.delete(norm);
      showToast(`${nickname} susturması kaldırıldı.`);
    }
    saveMutedNicknames();
    applyMuteToChatLog();
    renderPlayersModalList();
  }

  function renderPlayersModalList() {
    if (!playersListEl) return;
    playersListEl.innerHTML = "";

    const everyone = [
      { ...localPlayer, isSelf: true },
      ...Array.from(remotePlayers.values())
        .sort((a, b) => (a.nickname || "").localeCompare(b.nickname || "", "tr"))
        .map((rp) => ({ ...rp, isSelf: false })),
    ];

    for (const person of everyone) {
      const row = document.createElement("div");
      row.className = "player-row";

      const info = document.createElement("div");
      info.className = "player-row-info";
      const dot = document.createElement("span");
      dot.className = `player-status-dot${person.is_studying ? " is-studying" : ""}`;
      dot.title = person.is_studying ? "Çalışıyor" : "Kafeteryada";
      const nameSpan = document.createElement("span");
      nameSpan.className = "player-row-name";
      nameSpan.textContent = person.nickname || "Öğrenci";
      info.appendChild(dot);
      info.appendChild(nameSpan);
      row.appendChild(info);

      const actions = document.createElement("div");
      actions.className = "player-row-actions";

      if (person.isSelf) {
        const selfBadge = document.createElement("span");
        selfBadge.className = "player-self-badge";
        selfBadge.textContent = "Sen";
        actions.appendChild(selfBadge);
      } else {
        const isMuted = mutedNicknames.has(normalizeNick(person.nickname));
        const muteBtn = document.createElement("button");
        muteBtn.type = "button";
        muteBtn.className = `player-action-btn player-mute-btn${isMuted ? " is-muted" : ""}`;
        muteBtn.textContent = isMuted ? "Sesi Aç" : "Sustur";
        muteBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (isWithinModalOpenGuard()) return;
          toggleMutePlayer(person.nickname, person.client_id);
        });

        const isReported = reportedClientIds.has(person.client_id);
        const reportBtn = document.createElement("button");
        reportBtn.type = "button";
        reportBtn.className = "player-action-btn player-report-btn";
        reportBtn.textContent = isReported ? "Şikayet Edildi" : "Şikayet / Banla";
        reportBtn.disabled = isReported;
        reportBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (isWithinModalOpenGuard() || reportedClientIds.has(person.client_id)) return;
          reportedClientIds.add(person.client_id);
          reportBtn.disabled = true;
          reportBtn.textContent = "Şikayet Edildi";
          network.sendReportPlayer(person.client_id);
        });

        actions.appendChild(muteBtn);
        actions.appendChild(reportBtn);
      }

      row.appendChild(actions);
      playersListEl.appendChild(row);
    }
  }

  function openPlayersModal() {
    if (!playersModal || !inRoom) return;
    renderPlayersModalList();
    markModalOpened();
    playersModal.classList.remove("hidden");
  }

  if (countsPill) {
    countsPill.addEventListener("click", (e) => {
      e.stopPropagation();
      openPlayersModal();
    });
  }

  if (playersCloseBtn && playersModal) {
    playersCloseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      playersModal.classList.add("hidden");
    });
  }

  if (playersModal) {
    playersModal.addEventListener("click", (e) => {
      if (e.target === playersModal && !isWithinModalOpenGuard()) {
        playersModal.classList.add("hidden");
      }
    });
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

  function updateOrderPill() {
    if (!orderStatusPill) return;
    if (localPlayer.is_eating && localPlayer.order_item) {
      orderStatusPill.textContent = `Afiyet olsun! ${localPlayer.order_item} ${getConsumeVerb(localPlayer.order_item)}...`;
      orderStatusPill.className = "pill order-pill is-paid";
      orderStatusPill.classList.remove("hidden");
    } else if (localPlayer.order_item && localPlayer.order_paid) {
      orderStatusPill.textContent = `Ödendi: ${localPlayer.order_item} (Masaya otur)`;
      orderStatusPill.className = "pill order-pill is-paid";
      orderStatusPill.classList.remove("hidden");
    } else if (localPlayer.order_item) {
      orderStatusPill.textContent = `Sipariş: ${localPlayer.order_item} (Kasada Öde)`;
      orderStatusPill.className = "pill order-pill";
      orderStatusPill.classList.remove("hidden");
    } else {
      orderStatusPill.classList.add("hidden");
    }
  }

  function updateGameMatchPill() {
    if (!gameMatchPill) return;
    if (!localPlayer.game_id) {
      gameMatchPill.classList.add("hidden");
      return;
    }
    const gt = MapData.GAME_TABLES[localPlayer.game_id];
    const match = gameMatches.get(localPlayer.game_id);
    const parts = [gt ? gt.label : "Oyun"];
    if (gt && gt.kind === "billiards") {
      parts.push(`Takım A: ${match ? match.score_a ?? 0 : 0} • Takım B: ${match ? match.score_b ?? 0 : 0}`);
      if (match && match.turn_nickname) {
        let turnStr = `Sıra: ${match.turn_nickname}`;
        if (match.active && match.ends_at) {
          const rem = Math.max(0, Math.ceil((Date.parse(match.ends_at) - network.getServerNowMs()) / 1000));
          if (rem > 0) turnStr += ` (${rem}sn)`;
        }
        parts.push(turnStr);
      }
    } else if (match && match.active) {
      parts.push(`Tur ${match.round_num || 1}/${match.total_rounds || 7}`);
      parts.push(`${match.score_a ?? 0} - ${match.score_b ?? 0}`);
      if (match.phase === "goal") {
        parts.push("GOL!");
      }
    }
    gameMatchPill.textContent = parts.join(" • ");
    gameMatchPill.classList.remove("hidden");
  }

  function isInStudyGrace() {
    if (!localPlayer.is_studying) return false;
    if (localPlayer.in_study_grace) return true;
    if (localPlayer.study_ends_at) {
      const endsMs = Date.parse(localPlayer.study_ends_at);
      if (!Number.isNaN(endsMs) && network.getServerNowMs() >= endsMs) {
        return true;
      }
    }
    return false;
  }

  function updateActionButtons() {
    if (!primaryActionBtn) return;
    if (gameActionBtn) {
      gameActionBtn.classList.add("hidden");
      gameActionBtn.disabled = false;
    }

    if (graceBannerEl) {
      graceBannerEl.classList.toggle("hidden", !isInStudyGrace());
    }

    if (localPlayer.is_studying) {
      primaryActionBtn.disabled = false;
      if (isInStudyGrace()) {
        primaryActionBtn.textContent = "Mola!";
        primaryActionBtn.className = "action-btn is-break-ready";
      } else {
        primaryActionBtn.textContent = "Kalk";
        primaryActionBtn.className = "action-btn is-stand-mode";
      }
      postStandLeaveBtn.classList.add("hidden");
    } else if (localPlayer.is_eating) {
      primaryActionBtn.disabled = false;
      primaryActionBtn.textContent = "Kalk";
      primaryActionBtn.className = "action-btn is-stand-mode";
      postStandLeaveBtn.classList.add("hidden");
    } else if (localPlayer.game_id) {
      primaryActionBtn.disabled = false;
      primaryActionBtn.textContent = "Ayrıl";
      primaryActionBtn.className = "action-btn is-game-leave";
      postStandLeaveBtn.classList.add("hidden");
      if (gameActionBtn) {
        const gt = MapData.GAME_TABLES[localPlayer.game_id];
        const match = gameMatches.get(localPlayer.game_id);
        gameActionBtn.classList.remove("hidden");
        if (gt && gt.kind === "billiards") {
          const isFinishing = Boolean(match && match.phase === "finishing");
          const isMyTurn =
            !isFinishing &&
            (!match || !match.turn_client_id || match.turn_client_id === clientId);
          gameActionBtn.textContent = "Dağıt!";
          gameActionBtn.disabled = !isMyTurn;
          gameActionBtn.className = isMyTurn
            ? "action-btn game-action-btn is-pulse-cta"
            : "action-btn is-disabled";
        } else {
          const inGoalPause = Boolean(match && match.phase === "goal");
          gameActionBtn.textContent = "Çevir!";
          gameActionBtn.disabled = inGoalPause;
          gameActionBtn.className = inGoalPause
            ? "action-btn is-disabled"
            : "action-btn game-action-btn is-pulse-cta";
        }
      }
    } else if (nearCashier) {
      primaryActionBtn.disabled = false;
      primaryActionBtn.textContent = "Öde";
      primaryActionBtn.className = "action-btn is-pay-ready";
      postStandLeaveBtn.classList.toggle("hidden", !hasStoodUpThisVisit);
    } else if (nearFoodWindow) {
      primaryActionBtn.disabled = false;
      primaryActionBtn.textContent = "Sipariş Ver";
      primaryActionBtn.className = "action-btn is-order-ready";
      postStandLeaveBtn.classList.toggle("hidden", !hasStoodUpThisVisit);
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
    updateOrderPill();
    updateGameMatchPill();
  }

  function formatMMSS(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }

  function updateTimerPill() {
    if (!timerPill || !timerText) return;

    if (localPlayer.is_studying && localPlayer.study_started_at) {
      const nowMs = network.getServerNowMs();
      const endsMs = localPlayer.study_ends_at ? Date.parse(localPlayer.study_ends_at) : NaN;
      if (!Number.isNaN(endsMs)) {
        const remSec = Math.ceil((endsMs - nowMs) / 1000);
        if (remSec <= 0) {
          if (!localPlayer.in_study_grace) {
            localPlayer.in_study_grace = true;
            updateActionButtons();
          }
          if (graceNotifiedForEndIso !== localPlayer.study_ends_at) {
            graceNotifiedForEndIso = localPlayer.study_ends_at;
            triggerSwNotice(
              "SHOW_BREAK_TIME_NOTIFICATION",
              "Mola zamanı!",
              "Çalışma süren doldu. 30 dakika içinde uygulamaya girip mola başlatmazsan EKOL'den çıkarılacaksın.",
              "ekol-study"
            );
            showToast("Mola zamanı! 30 dakika içinde 'Mola!' butonuna bas.");
          }
          const graceEndsMs = localPlayer.grace_ends_at
            ? Date.parse(localPlayer.grace_ends_at)
            : endsMs + 30 * 60 * 1000;
          const graceRemSec = Math.max(0, Math.ceil((graceEndsMs - nowMs) / 1000));
          timerText.textContent = `Mola Zamanı! • ${formatMMSS(graceRemSec)}`;
          timerPill.className = "pill timer-pill is-grace";
          timerPill.classList.remove("hidden");
          return;
        }
        timerText.textContent = `Çalışıyor • ${formatHMS(remSec)}`;
        timerPill.className = "pill timer-pill";
        timerPill.classList.remove("hidden");
        return;
      }

      const startedMs = Date.parse(localPlayer.study_started_at);
      if (!Number.isNaN(startedMs)) {
        const elapsedSec = Math.max(0, (nowMs - startedMs) / 1000);
        timerText.textContent = `Çalışıyor • ${formatHMS(elapsedSec)}`;
        timerPill.className = "pill timer-pill";
        timerPill.classList.remove("hidden");
        return;
      }
    }

    if (localPlayer.on_break && localPlayer.break_ends_at) {
      const breakEndsMs = Date.parse(localPlayer.break_ends_at);
      if (!Number.isNaN(breakEndsMs)) {
        const remBreakSec = Math.max(0, Math.ceil((breakEndsMs - network.getServerNowMs()) / 1000));
        timerText.textContent = `Mola • ${formatMMSS(remBreakSec)}`;
        timerPill.className = "pill timer-pill is-break";
        timerPill.classList.remove("hidden");
        return;
      }
    }

    timerPill.className = "pill timer-pill hidden";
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

  function openStudyPickerModal(seat) {
    if (!studyPickerModal || !seat) return;
    pendingStudySeat = seat;
    markModalOpened();
    studyPickerModal.classList.remove("hidden");
    // Position scroll-snap drums after modal is visible so scrollTop applies accurately
    requestAnimationFrame(() => {
      studyHourWheel.setValue(0, false);
      studyMinWheel.setValue(25, false);
      syncStudyPickerState();
    });
  }

  function openBreakPickerModal() {
    if (!breakPickerModal) return;
    markModalOpened();
    breakPickerModal.classList.remove("hidden");
    requestAnimationFrame(() => {
      breakMinWheel.setValue(10, false);
      if (breakPickerSummary) breakPickerSummary.textContent = "10 dk";
    });
  }

  if (studyPickerCancelBtn) {
    studyPickerCancelBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      pendingStudySeat = null;
      studyPickerModal.classList.add("hidden");
    });
  }

  if (studyPickerStartBtn) {
    studyPickerStartBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      const seat = pendingStudySeat;
      pendingStudySeat = null;
      studyPickerModal.classList.add("hidden");
      if (!seat || !inRoom) return;

      const h = studyHourWheel.getValue();
      const m = studyMinWheel.getValue();
      const durationMinutes = Math.max(5, Math.min(120, h * 60 + m));

      lockActionCooldown();
      const seq = ++localActionSeq;
      inFlightAction = { seq, type: "sit", startedAt: Date.now() };
      preActionPos = { x: localPlayer.x, y: localPlayer.y, dir: localPlayer.dir };
      optimisticKind = "sit";
      const nowServerMs = network.getServerNowMs();
      localPlayer.is_studying = true;
      localPlayer.seat_id = seat.seat_id;
      localPlayer.x = seat.sit_x;
      localPlayer.y = seat.sit_y;
      localPlayer.dir = seat.sit_dir;
      localPlayer.is_moving = false;
      localPlayer.study_started_at = new Date(nowServerMs).toISOString();
      localPlayer.study_ends_at = new Date(nowServerMs + durationMinutes * 60000).toISOString();
      localPlayer.grace_ends_at = new Date(
        nowServerMs + durationMinutes * 60000 + 30 * 60000
      ).toISOString();
      localPlayer.in_study_grace = false;
      localPlayer.on_break = false;
      localPlayer.break_ends_at = null;
      graceNotifiedForEndIso = null;
      hasStoodUpThisVisit = false;
      nearestSeat = null;
      clearBreakNotification();
      updateTimerPill();
      updateActionButtons();
      triggerStudyNotification();
      showToast(
        `İyi çalışmalar! (${formatStudyWheelSummary(
          Math.floor(durationMinutes / 60),
          durationMinutes % 60
        )})`
      );
      network.sendSit(seat.seat_id, seq, durationMinutes);
    });
  }

  if (breakPickerCancelBtn) {
    breakPickerCancelBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      breakPickerModal.classList.add("hidden");
    });
  }

  if (breakPickerStartBtn) {
    breakPickerStartBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      breakPickerModal.classList.add("hidden");
      if (!inRoom || !localPlayer.is_studying) return;
      const breakMinutes = Math.max(1, Math.min(30, breakMinWheel.getValue()));

      lockActionCooldown();
      const seq = ++localActionSeq;
      const seat = MapData.SEATS[localPlayer.seat_id];
      const standX = seat ? seat.stand_x : localPlayer.x;
      const standY = seat ? seat.stand_y : localPlayer.y;
      const nowServerMs = network.getServerNowMs();

      inFlightAction = { seq, type: "start_break", startedAt: Date.now() };
      optimisticKind = "start_break";
      preActionPos = null;
      localPlayer.is_studying = false;
      localPlayer.seat_id = null;
      localPlayer.study_started_at = null;
      localPlayer.study_ends_at = null;
      localPlayer.in_study_grace = false;
      localPlayer.grace_ends_at = null;
      localPlayer.on_break = true;
      localPlayer.break_ends_at = new Date(nowServerMs + breakMinutes * 60000).toISOString();
      localPlayer.x = standX;
      localPlayer.y = standY;
      localPlayer.is_moving = false;
      graceNotifiedForEndIso = null;
      clearStudyNotification();
      updateTimerPill();
      updateActionButtons();
      showToast(`Mola başladı (${breakMinutes} dk)! Süre bitmeden masaya otur.`);
      network.sendStartBreak(breakMinutes, seq);
    });
  }

  function handlePrimaryAction() {
    if (!inRoom || isActionPending) return;
    const nowMs = performance.now();
    if (nowMs - lastActionTriggerMs < ACTION_COOLDOWN_MS) return;

    if (localPlayer.is_studying && isInStudyGrace()) {
      openBreakPickerModal();
      return;
    }

    if (localPlayer.is_studying || localPlayer.is_eating) {
      lockActionCooldown();
      const seq = ++localActionSeq;
      const seat = MapData.SEATS[localPlayer.seat_id];
      const standX = seat ? seat.stand_x : localPlayer.x;
      const standY = seat ? seat.stand_y : localPlayer.y;
      const wasEating = localPlayer.is_eating;
      const startedMs = localPlayer.study_started_at ? Date.parse(localPlayer.study_started_at) : NaN;
      const approxDuration = Number.isNaN(startedMs)
        ? 0
        : Math.max(0, Math.floor((network.getServerNowMs() - startedMs) / 1000));

      inFlightAction = { seq, type: "stand", startedAt: Date.now() };
      optimisticKind = "stand";
      preActionPos = null;
      localPlayer.is_studying = false;
      localPlayer.is_eating = false;
      localPlayer.eating_ends_at = null;
      if (wasEating) {
        localPlayer.order_item = null;
        localPlayer.order_paid = false;
      }
      localPlayer.seat_id = null;
      localPlayer.study_started_at = null;
      localPlayer.study_ends_at = null;
      localPlayer.in_study_grace = false;
      localPlayer.grace_ends_at = null;
      localPlayer.x = standX;
      localPlayer.y = standY;
      localPlayer.is_moving = false;
      graceNotifiedForEndIso = null;
      if (!wasEating) {
        lastSessionDuration = approxDuration;
        hasStoodUpThisVisit = true;
        clearStudyNotification();
        showToast(`Çalışma kaydedildi (${formatTurkishDuration(approxDuration)}).`);
      } else {
        showToast("Afiyet olsun!");
      }
      nearestSeat = null;
      updateTimerPill();
      updateActionButtons();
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

    if (nearCashier && localPlayer.order_item && !localPlayer.order_paid) {
      openCashierModal();
      return;
    }

    if (nearFoodWindow) {
      openMenuModal();
      return;
    }

    if (nearestGameTable) {
      if (hasUnpaidOrder()) {
        showToast("Önce kasada ödeme yapmalısın!");
        return;
      }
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
      if (hasUnpaidOrder()) {
        showToast("Önce kasada ödeme yapmalısın!");
        return;
      }
      if (localPlayer.order_item && localPlayer.order_paid) {
        lockActionCooldown();
        const seq = ++localActionSeq;
        const seat = nearestSeat;
        inFlightAction = { seq, type: "sit", startedAt: Date.now() };
        preActionPos = { x: localPlayer.x, y: localPlayer.y, dir: localPlayer.dir };
        optimisticKind = "sit";
        localPlayer.seat_id = seat.seat_id;
        localPlayer.x = seat.sit_x;
        localPlayer.y = seat.sit_y;
        localPlayer.dir = seat.sit_dir;
        localPlayer.is_moving = false;
        nearestSeat = null;
        localPlayer.is_eating = true;
        localPlayer.eating_ends_at = new Date(network.getServerNowMs() + 5000).toISOString();
        updateTimerPill();
        updateActionButtons();
        showToast(`Afiyet olsun! ${localPlayer.order_item} ${getConsumeVerb(localPlayer.order_item)}...`);
        network.sendSit(seat.seat_id, seq);
      } else {
        openStudyPickerModal(nearestSeat);
      }
    }
  }

  // Use click handler on UI action buttons (fixes Mobile Firefox modal ghost-dismiss on pointerdown)
  primaryActionBtn.addEventListener("click", (e) => {
    if (primaryActionBtn.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    handlePrimaryAction();
  });

  if (gameActionBtn) {
    let lastGameActionMs = 0;
    gameActionBtn.addEventListener("click", (e) => {
      if (gameActionBtn.disabled || !inRoom || !localPlayer.game_id) {
        return;
      }
      const gt = MapData.GAME_TABLES[localPlayer.game_id];
      const isBilliards = Boolean(gt && gt.kind === "billiards");
      const cooldown = isBilliards ? 350 : 110;
      const nowMs = performance.now();
      if (nowMs - lastGameActionMs < cooldown) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      lastGameActionMs = nowMs;
      if (!isBilliards && gt) {
        const slot =
          localPlayer.game_slot !== null && gt.slots[localPlayer.game_slot]
            ? gt.slots[localPlayer.game_slot]
            : null;
        renderer.triggerFoosballSpin(localPlayer.game_id, slot && slot.team ? slot.team : "A");
      }
      network.sendGameAction();
    });
  }

  // Canteen Food Menu Modal (Abla) & Cashier Modal (Abiler)
  function buildMenuItems() {
    if (!menuListEl) return;
    menuListEl.innerHTML = "";
    for (const item of MapData.MENU_ITEMS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "menu-item-btn";
      btn.innerHTML = `<span>${item}</span><span class="menu-item-price">0 TL</span>`;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (isWithinModalOpenGuard()) return;
        localPlayer.order_item = item;
        localPlayer.order_paid = false;
        menuModal.classList.add("hidden");
        updateActionButtons();
        showToast(`${item} sipariş edildi! Kasaya gidip ödeyebilirsin.`);
        network.sendOrderFood(item);
      });
      menuListEl.appendChild(btn);
    }
  }
  buildMenuItems();

  function openMenuModal() {
    if (!menuModal) return;
    markModalOpened();
    menuModal.classList.remove("hidden");
  }

  if (menuCloseBtn) {
    menuCloseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      menuModal.classList.add("hidden");
    });
  }

  if (menuModal) {
    menuModal.addEventListener("click", (e) => {
      if (e.target === menuModal && !isWithinModalOpenGuard()) {
        menuModal.classList.add("hidden");
      }
    });
  }

  function openCashierModal() {
    if (!cashierModal || !localPlayer.order_item) return;
    // STRICT: Only show the single item ordered from the abla (NEVER full menu)
    cashierItemBtn.textContent = localPlayer.order_item;
    cashierItemBtn.classList.remove("is-selected");
    cashierPayBox.classList.add("hidden");
    markModalOpened();
    cashierModal.classList.remove("hidden");
  }

  if (cashierItemBtn) {
    cashierItemBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      cashierItemBtn.classList.add("is-selected");
      cashierPayBox.classList.remove("hidden");
    });
  }

  if (cashierPayBtn) {
    cashierPayBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard() || !localPlayer.order_item) return;
      const item = localPlayer.order_item;
      localPlayer.order_paid = true;
      cashierModal.classList.add("hidden");
      updateActionButtons();
      showToast(`Ödendi! Masaya oturup afiyetle ${getConsumeCanVerb(item)}.`);
      network.sendPayFood(item);
    });
  }

  if (cashierCloseBtn) {
    cashierCloseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      cashierModal.classList.add("hidden");
    });
  }

  if (cashierModal) {
    cashierModal.addEventListener("click", (e) => {
      if (e.target === cashierModal && !isWithinModalOpenGuard()) {
        cashierModal.classList.add("hidden");
      }
    });
  }

  // Collapsible Short-Message Chat (Max 10 Words)
  function appendChatLog(nickname, text, isSystem = false) {
    if (!chatMessagesEl) return;
    const row = document.createElement("div");
    if (isSystem) {
      row.className = "chat-msg-row chat-msg-system";
      row.textContent = text;
    } else {
      const norm = normalizeNick(nickname);
      row.className = "chat-msg-row";
      if (norm) {
        row.dataset.normNick = norm;
        if (mutedNicknames.has(norm)) row.classList.add("hidden");
      }
      const nickSpan = document.createElement("span");
      nickSpan.className = "chat-msg-nick";
      nickSpan.textContent = `${nickname}:`;
      const bodyNode = document.createTextNode(` ${text}`);
      row.appendChild(nickSpan);
      row.appendChild(bodyNode);
    }
    chatMessagesEl.appendChild(row);
    while (chatMessagesEl.children.length > 40) {
      chatMessagesEl.removeChild(chatMessagesEl.firstChild);
    }
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }

  function countWords(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }

  if (chatInput && chatWordCounter) {
    chatInput.addEventListener("input", () => {
      const wc = countWords(chatInput.value);
      chatWordCounter.textContent = wc > 0 ? `${wc}/10 kelime` : "En fazla 10 kelime";
      chatWordCounter.style.color = wc > 10 ? "#ff9c97" : "";
    });
  }

  if (chatToggleBtn && chatPanel) {
    chatToggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = chatPanel.classList.contains("hidden");
      chatPanel.classList.toggle("hidden", !willOpen);
      chatToggleBtn.setAttribute("aria-expanded", String(willOpen));
      if (willOpen) {
        markModalOpened();
        if (chatUnreadDot) chatUnreadDot.classList.add("hidden");
        if (chatInput) chatInput.focus();
      }
    });
  }

  if (chatCloseBtn && chatPanel) {
    chatCloseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isWithinModalOpenGuard()) return;
      chatPanel.classList.add("hidden");
      if (chatToggleBtn) chatToggleBtn.setAttribute("aria-expanded", "false");
    });
  }

  if (chatForm && chatInput) {
    chatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const clean = chatInput.value.trim().replace(/\s+/g, " ");
      if (!clean) return;
      const wc = countWords(clean);
      if (wc > 10 || clean.length > 70) {
        showToast("Mesaj en fazla 10 kelime (70 karakter) olabilir.");
        return;
      }
      network.sendChat(clean);
      chatInput.value = "";
      if (chatWordCounter) {
        chatWordCounter.textContent = "En fazla 10 kelime";
        chatWordCounter.style.color = "";
      }
    });
  }

  function leaveEkol() {
    if (!inRoom) return;
    inRoom = false;
    hasInitializedLocalPos = false;
    cancelPanAndRecenter();
    clearStudyNotification();
    clearBreakNotification();
    radio.pauseByUser();
    network.sendLeave();

    hud.classList.add("hidden");
    profileModal.classList.add("hidden");
    menuModal.classList.add("hidden");
    cashierModal.classList.add("hidden");
    studyPickerModal.classList.add("hidden");
    breakPickerModal.classList.add("hidden");
    if (playersModal) playersModal.classList.add("hidden");
    if (graceBannerEl) graceBannerEl.classList.add("hidden");
    if (exitTitle) exitTitle.textContent = "EKOL'den çıkış yapıldı. Tekrar görüşmek üzere!";
    exitSummary.textContent =
      lastSessionDuration > 0
        ? `Son çalışma süren: ${formatTurkishDuration(lastSessionDuration)}. Verimli bir gündü!`
        : "EKOL Kafeterya her zaman seni bekliyor.";
    exitScreen.classList.remove("hidden");
  }

  topLeaveBtn.addEventListener("click", leaveEkol);
  postStandLeaveBtn.addEventListener("click", leaveEkol);

  rejoinBtn.addEventListener("click", () => {
    radio.unlockAudio();
    exitScreen.classList.add("hidden");
    if (exitTitle) exitTitle.textContent = "EKOL'den çıkış yapıldı. Tekrar görüşmek üzere!";
    hasInitializedLocalPos = false;
    hasStoodUpThisVisit = false;
    lastSessionDuration = 0;
    enterRoom({
      client_id: clientId,
      nickname: localPlayer.nickname,
      avatar_type: localPlayer.avatar_type,
      has_ribbon: Boolean(localPlayer.has_ribbon),
      has_tie: Boolean(localPlayer.has_tie),
    });
  });

  // Server WebSocket Event Handler
  function handleServerMessage(msg) {
    switch (msg.type) {
      case "room_state": {
        if (pendingJoinProfile) {
          localStorage.setItem(STORAGE_KEYS.NICKNAME, pendingJoinProfile.nickname);
          localStorage.setItem(STORAGE_KEYS.AVATAR, pendingJoinProfile.avatar_type);
          localStorage.setItem(STORAGE_KEYS.HAS_RIBBON, pendingJoinProfile.has_ribbon ? "1" : "0");
          localStorage.setItem(STORAGE_KEYS.HAS_TIE, pendingJoinProfile.has_tie ? "1" : "0");
          localStorage.setItem(
            STORAGE_KEYS.ACCESSORY,
            Sprites.normalizeAccessoryKey(pendingJoinProfile.has_ribbon, pendingJoinProfile.has_tie)
          );
          localPlayer.nickname = pendingJoinProfile.nickname;
          localPlayer.avatar_type = pendingJoinProfile.avatar_type;
          localPlayer.has_ribbon = Boolean(pendingJoinProfile.has_ribbon);
          localPlayer.has_tie = Boolean(pendingJoinProfile.has_tie);
          localPlayer.accessory = Sprites.normalizeAccessoryKey(
            localPlayer.has_ribbon,
            localPlayer.has_tie
          );
          pendingJoinProfile = null;
          inRoom = true;
          welcomeModal.classList.add("hidden");
          exitScreen.classList.add("hidden");
          hud.classList.remove("hidden");
          maybeShowIOSTip();
        }
        gameMatches.clear();
        if (msg.game_matches) {
          for (const [gid, gm] of Object.entries(msg.game_matches)) {
            gameMatches.set(gid, gm);
          }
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
            } else if (!hasInitializedLocalPos || p.is_studying || p.is_eating || p.game_id) {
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
              localPlayer.has_ribbon = Boolean(p.has_ribbon);
              localPlayer.has_tie = Boolean(p.has_tie);
              localPlayer.accessory = Sprites.normalizeAccessoryKey(
                p.has_ribbon,
                p.has_tie,
                p.accessory
              );
              localPlayer.on_break = Boolean(p.on_break);
              localPlayer.break_ends_at = p.break_ends_at || null;
              localPlayer.order_item = p.order_item ?? localPlayer.order_item;
              localPlayer.order_paid = p.order_paid ?? localPlayer.order_paid;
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
        if (playersModal && !playersModal.classList.contains("hidden")) {
          renderPlayersModalList();
        }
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
        if (playersModal && !playersModal.classList.contains("hidden")) {
          renderPlayersModalList();
        }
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
          localPlayer.study_ends_at = msg.study_ends_at || null;
          localPlayer.grace_ends_at = msg.grace_ends_at || null;
          localPlayer.in_study_grace = Boolean(msg.in_study_grace);
          localPlayer.on_break = false;
          localPlayer.break_ends_at = null;
          graceNotifiedForEndIso = null;
          hasStoodUpThisVisit = false;
          clearBreakNotification();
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
            rp.on_break = false;
            rp.seat_id = msg.seat_id;
            rp.x = msg.x;
            rp.y = msg.y;
            rp.targetX = msg.x;
            rp.targetY = msg.y;
            rp.dir = msg.dir;
            rp.is_moving = false;
            rp.study_started_at = msg.study_started_at;
            rp.study_ends_at = msg.study_ends_at || null;
          }
        }
        break;
      }

      case "study_time_up": {
        if (msg.client_id === clientId) {
          localPlayer.in_study_grace = true;
          localPlayer.study_ends_at = msg.study_ends_at || localPlayer.study_ends_at;
          localPlayer.grace_ends_at = msg.grace_ends_at || localPlayer.grace_ends_at;
          updateTimerPill();
          updateActionButtons();
        }
        break;
      }

      case "player_break_started": {
        updateRoomCounts(msg.counts);
        if (msg.client_id === clientId) {
          if (isStaleLocalEvent(msg, ["start_break"])) break;
          const alreadyOptimistic = optimisticKind === "start_break";
          optimisticKind = null;
          inFlightAction = null;
          preActionPos = null;
          localPlayer.is_studying = false;
          localPlayer.seat_id = null;
          localPlayer.study_started_at = null;
          localPlayer.study_ends_at = null;
          localPlayer.in_study_grace = false;
          localPlayer.grace_ends_at = null;
          localPlayer.on_break = true;
          localPlayer.break_ends_at = msg.break_ends_at || null;
          localPlayer.x = msg.x;
          localPlayer.y = msg.y;
          localPlayer.dir = msg.dir || localPlayer.dir;
          localPlayer.total_study_seconds =
            msg.total_study_seconds ?? localPlayer.total_study_seconds;
          lastSessionDuration = msg.duration_seconds || 0;
          graceNotifiedForEndIso = null;
          clearStudyNotification();
          updateTimerPill();
          updateActionButtons();
          if (!alreadyOptimistic) {
            showToast(`Mola başladı (${msg.break_minutes || 10} dk)! Süre bitmeden masaya otur.`);
          }
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.is_studying = false;
            rp.on_break = true;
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

      case "break_warning": {
        const warnMsg = msg.message || "Molan bitmek üzere! Masaya oturmayı unutma.";
        showToast(warnMsg);
        triggerSwNotice("SHOW_BREAK_WARNING_NOTIFICATION", "Molan bitmek üzere!", warnMsg, "ekol-break-warn");
        break;
      }

      case "banned":
      case "kicked": {
        inRoom = false;
        hasInitializedLocalPos = false;
        cancelPanAndRecenter();
        localPlayer.is_studying = false;
        localPlayer.on_break = false;
        localPlayer.in_study_grace = false;
        localPlayer.seat_id = null;
        localPlayer.study_started_at = null;
        localPlayer.study_ends_at = null;
        localPlayer.grace_ends_at = null;
        localPlayer.break_ends_at = null;
        clearStudyNotification();
        clearBreakNotification();
        radio.pauseByUser();
        network.disconnectSilently();
        hud.classList.add("hidden");
        welcomeModal.classList.add("hidden");
        profileModal.classList.add("hidden");
        menuModal.classList.add("hidden");
        cashierModal.classList.add("hidden");
        studyPickerModal.classList.add("hidden");
        breakPickerModal.classList.add("hidden");
        if (playersModal) playersModal.classList.add("hidden");
        if (graceBannerEl) graceBannerEl.classList.add("hidden");
        if (exitTitle) {
          exitTitle.textContent =
            msg.type === "banned" ? "Geçici Uzaklaştırma" : "EKOL'den Çıkarıldın";
        }
        exitSummary.textContent =
          msg.message || "Oturum süren dolduğu için EKOL'den çıkarıldın.";
        exitScreen.classList.remove("hidden");
        break;
      }

      case "player_stood": {
        updateRoomCounts(msg.counts);
        if (msg.client_id === clientId) {
          if (msg.reason !== "timeout" && msg.reason !== "kicked" && isStaleLocalEvent(msg, ["stand"])) break;
          const alreadyOptimistic = optimisticKind === "stand";
          optimisticKind = null;
          inFlightAction = null;
          preActionPos = null;
          localPlayer.is_studying = false;
          localPlayer.seat_id = null;
          localPlayer.study_started_at = null;
          localPlayer.study_ends_at = null;
          localPlayer.in_study_grace = false;
          localPlayer.grace_ends_at = null;
          localPlayer.x = msg.x;
          localPlayer.y = msg.y;
          localPlayer.dir = msg.dir || localPlayer.dir;
          localPlayer.total_study_seconds =
            msg.total_study_seconds ?? localPlayer.total_study_seconds;
          lastSessionDuration = msg.duration_seconds || 0;
          hasStoodUpThisVisit = true;
          graceNotifiedForEndIso = null;
          updateTimerPill();
          updateActionButtons();
          clearStudyNotification();
          if (msg.reason === "timeout") {
            showToast("Çalışma süresi doldu, oturum kaydedildi.");
          } else if (!alreadyOptimistic && msg.reason !== "kicked") {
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
          localPlayer.has_ribbon = Boolean(msg.has_ribbon);
          localPlayer.has_tie = Boolean(msg.has_tie);
          localPlayer.accessory = Sprites.normalizeAccessoryKey(
            msg.has_ribbon,
            msg.has_tie,
            msg.accessory
          );
          localStorage.setItem(STORAGE_KEYS.NICKNAME, msg.nickname);
          localStorage.setItem(STORAGE_KEYS.AVATAR, msg.avatar_type);
          localStorage.setItem(STORAGE_KEYS.HAS_RIBBON, localPlayer.has_ribbon ? "1" : "0");
          localStorage.setItem(STORAGE_KEYS.HAS_TIE, localPlayer.has_tie ? "1" : "0");
          localStorage.setItem(STORAGE_KEYS.ACCESSORY, localPlayer.accessory);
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
            rp.has_ribbon = Boolean(msg.has_ribbon);
            rp.has_tie = Boolean(msg.has_tie);
            rp.accessory = Sprites.normalizeAccessoryKey(
              msg.has_ribbon,
              msg.has_tie,
              msg.accessory
            );
          }
        }
        if (playersModal && !playersModal.classList.contains("hidden")) {
          renderPlayersModalList();
        }
        break;
      }

      case "chat_message": {
        const senderNick = msg.nickname || "Öğrenci";
        if (mutedNicknames.has(normalizeNick(senderNick))) {
          break;
        }
        appendChatLog(senderNick, msg.text || "");
        renderer.setSpeechBubble(msg.client_id, msg.text || "");
        if (chatPanel && chatPanel.classList.contains("hidden") && chatUnreadDot) {
          chatUnreadDot.classList.remove("hidden");
        }
        break;
      }

      case "report_ack": {
        if (msg.target_client_id) {
          reportedClientIds.add(msg.target_client_id);
        }
        if (msg.message) showToast(msg.message);
        if (playersModal && !playersModal.classList.contains("hidden")) {
          renderPlayersModalList();
        }
        break;
      }

      case "system_notice": {
        if (msg.message) {
          showToast(msg.message);
          appendChatLog("", `🛡️ ${msg.message}`, true);
        }
        if (playersModal && !playersModal.classList.contains("hidden")) {
          renderPlayersModalList();
        }
        break;
      }

      case "player_order_updated": {
        if (msg.client_id === clientId) {
          localPlayer.order_item = msg.order_item || null;
          localPlayer.order_paid = Boolean(msg.order_paid);
          updateActionButtons();
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.order_item = msg.order_item || null;
            rp.order_paid = Boolean(msg.order_paid);
          }
        }
        break;
      }

      case "player_eating_started": {
        if (msg.client_id === clientId) {
          if (isStaleLocalEvent(msg, ["sit"])) break;
          const alreadyOptimistic =
            optimisticKind === "sit" && localPlayer.seat_id === msg.seat_id && localPlayer.is_eating;
          optimisticKind = null;
          inFlightAction = null;
          preActionPos = null;
          localPlayer.is_studying = false;
          localPlayer.is_eating = true;
          localPlayer.seat_id = msg.seat_id;
          localPlayer.order_item = msg.order_item || localPlayer.order_item;
          localPlayer.order_paid = true;
          localPlayer.eating_ends_at = msg.eating_ends_at;
          localPlayer.x = msg.x;
          localPlayer.y = msg.y;
          localPlayer.dir = msg.dir;
          localPlayer.is_moving = false;
          updateTimerPill();
          updateActionButtons();
          if (!alreadyOptimistic && localPlayer.order_item) {
            showToast(`Afiyet olsun! ${localPlayer.order_item} ${getConsumeVerb(localPlayer.order_item)}...`);
          }
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.is_studying = false;
            rp.is_eating = true;
            rp.seat_id = msg.seat_id;
            rp.order_item = msg.order_item || rp.order_item;
            rp.order_paid = true;
            rp.x = msg.x;
            rp.y = msg.y;
            rp.targetX = msg.x;
            rp.targetY = msg.y;
            rp.dir = msg.dir;
            rp.is_moving = false;
          }
        }
        break;
      }

      case "player_eating_finished": {
        if (msg.client_id === clientId) {
          if (msg.action_seq !== undefined && msg.action_seq !== null && isStaleLocalEvent(msg, ["stand"])) break;
          const alreadyOptimistic = optimisticKind === "stand";
          optimisticKind = null;
          inFlightAction = null;
          preActionPos = null;
          localPlayer.is_eating = false;
          localPlayer.eating_ends_at = null;
          localPlayer.order_item = null;
          localPlayer.order_paid = false;
          localPlayer.seat_id = null;
          localPlayer.x = msg.x;
          localPlayer.y = msg.y;
          localPlayer.dir = msg.dir || localPlayer.dir;
          localPlayer.is_moving = false;
          updateActionButtons();
          if (!alreadyOptimistic) {
            showToast("Afiyet olsun! Çalışmak için tekrar oturabilirsin.");
          }
        } else {
          const rp = remotePlayers.get(msg.client_id);
          if (rp) {
            rp.is_eating = false;
            rp.eating_ends_at = null;
            rp.order_item = null;
            rp.order_paid = false;
            rp.seat_id = null;
            rp.x = msg.x;
            rp.y = msg.y;
            rp.targetX = msg.x;
            rp.targetY = msg.y;
            rp.is_moving = false;
          }
        }
        break;
      }

      case "player_left": {
        remotePlayers.delete(msg.client_id);
        updateRoomCounts(msg.counts);
        updateActionButtons();
        if (playersModal && !playersModal.classList.contains("hidden")) {
          renderPlayersModalList();
        }
        break;
      }

      case "player_played": {
        if (msg.match && msg.game_id) {
          gameMatches.set(msg.game_id, msg.match);
        }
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
        if (msg.match && msg.game_id) {
          gameMatches.set(msg.game_id, msg.match);
        }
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

      case "game_action_fx": {
        if (msg.match && msg.game_id) {
          gameMatches.set(msg.game_id, msg.match);
        }
        if (msg.game_id) {
          if (msg.kind === "billiards_shot") {
            renderer.triggerBilliardsShot(msg.game_id, msg);
          } else if (msg.kind === "foosball_spin") {
            renderer.triggerFoosballSpin(msg.game_id, msg.team);
          } else {
            renderer.triggerGameFx(msg.game_id, msg.kind);
          }
        }
        updateActionButtons();
        break;
      }

      case "foosball_goal": {
        if (msg.match && msg.game_id) {
          gameMatches.set(msg.game_id, msg.match);
        }
        if (msg.game_id) {
          renderer.triggerFoosballGoal(msg.game_id, msg.scorer_team);
        }
        if (localPlayer.game_id && localPlayer.game_id === msg.game_id) {
          const sideLabel = msg.scorer_team === "A" ? "Kırmızı" : "Mavi";
          showGoalBanner(
            `⚽ GOL! (${sideLabel}) Tur ${msg.round_num}/${msg.total_rounds} • ${msg.score_a} - ${msg.score_b}`
          );
        }
        updateActionButtons();
        break;
      }

      case "foosball_round_started": {
        if (msg.match && msg.game_id) {
          gameMatches.set(msg.game_id, msg.match);
        }
        updateActionButtons();
        break;
      }

      case "game_match_ended": {
        if (msg.match && msg.game_id) {
          gameMatches.set(msg.game_id, msg.match);
        }
        updateActionButtons();
        const label = msg.label ? `${msg.label}: ` : "";
        showWinnerBanner(`🏆 ${label}${msg.message}`);
        break;
      }

      case "sit_rejected": {
        if (isStaleLocalEvent(msg, ["sit"])) break;
        if (optimisticKind === "sit") {
          optimisticKind = null;
          inFlightAction = null;
          localPlayer.is_studying = false;
          localPlayer.is_eating = false;
          localPlayer.eating_ends_at = null;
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
    localPlayer.has_ribbon = Boolean(profile.has_ribbon);
    localPlayer.has_tie = Boolean(profile.has_tie);
    localPlayer.accessory = Sprites.normalizeAccessoryKey(
      localPlayer.has_ribbon,
      localPlayer.has_tie,
      profile.accessory
    );
    inRoom = true;
    cancelPanAndRecenter();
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
    radio.unlockAudio();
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
    const acc = welcomeAccessoryPicker.get();
    enterRoom(
      {
        client_id: clientId,
        nickname: nick,
        avatar_type: avatar,
        has_ribbon: acc.hasRibbon,
        has_tie: acc.hasTie,
      },
      true
    );
  });

  // Profile Edit Modal
  profileBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    profileNicknameInput.value = localPlayer.nickname;
    profileAvatarPicker.set(localPlayer.avatar_type);
    profileAccessoryPicker.set(Boolean(localPlayer.has_ribbon), Boolean(localPlayer.has_tie));
    refreshProfilePreviews();
    profileTotalStats.textContent = `Toplam Çalışma: ${formatTurkishDuration(
      localPlayer.total_study_seconds || 0
    )}`;
    profileNicknameInput.classList.remove("is-invalid");
    profileError.classList.add("hidden");
    markModalOpened();
    profileModal.classList.remove("hidden");
  });

  profileCancelBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (isWithinModalOpenGuard()) return;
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
    const acc = profileAccessoryPicker.get();
    pendingProfileModalUpdate = true;
    network.sendProfileUpdate(nick, avatar, acc.hasRibbon, acc.hasTie);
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
      if (!localPlayer.is_studying && !localPlayer.is_eating && !localPlayer.game_id) {
        const { vx, vy } = input.getVector();
        const moving = vx !== 0 || vy !== 0;

        if (moving) {
          if (renderer.isFreeLook || panPointerId !== null) {
            cancelPanAndRecenter();
          }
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

        // Check nearest interactive zones (cashier, food window, game table, study seat)
        const occupiedSeats = new Set();
        for (const rp of remotePlayers.values()) {
          if ((rp.is_studying || rp.is_eating) && rp.seat_id) occupiedSeats.add(rp.seat_id);
        }
        const cashierCandidate =
          Boolean(localPlayer.order_item && !localPlayer.order_paid) &&
          MapData.isNearCashier(localPlayer.x, localPlayer.y);
        const foodCandidate =
          !cashierCandidate && MapData.isNearFoodWindow(localPlayer.x, localPlayer.y);
        const gameCandidate =
          cashierCandidate || foodCandidate
            ? null
            : MapData.findNearestGameTable(localPlayer.x, localPlayer.y, 56);
        const seatCandidate =
          cashierCandidate || foodCandidate || gameCandidate
            ? null
            : MapData.findNearestAvailableSeat(localPlayer.x, localPlayer.y, occupiedSeats, 66);

        const prevGameId = nearestGameTable ? nearestGameTable.game_id : null;
        const nextGameId = gameCandidate ? gameCandidate.game_id : null;
        const prevSeatId = nearestSeat ? nearestSeat.seat_id : null;
        const nextSeatId = seatCandidate ? seatCandidate.seat_id : null;
        const zoneChanged =
          nearCashier !== cashierCandidate ||
          nearFoodWindow !== foodCandidate ||
          prevGameId !== nextGameId ||
          prevSeatId !== nextSeatId;

        nearCashier = cashierCandidate;
        nearFoodWindow = foodCandidate;
        nearestGameTable = gameCandidate;
        nearestSeat = seatCandidate;
        if (zoneChanged) {
          updateActionButtons();
        }
      } else {
        nearCashier = false;
        nearFoodWindow = false;
        nearestSeat = null;
        nearestGameTable = null;
      }

      // 2. Smooth remote player interpolation (lerp)
      const lerpAlpha = Math.min(1, dt * 12);
      for (const rp of remotePlayers.values()) {
        if (
          !rp.is_studying &&
          !rp.is_eating &&
          !rp.game_id &&
          rp.targetX !== undefined &&
          rp.targetY !== undefined
        ) {
          rp.x += (rp.targetX - rp.x) * lerpAlpha;
          rp.y += (rp.targetY - rp.y) * lerpAlpha;
        }
      }

      // 3. Refresh study/break countdown, game match pill & recenter button once every ~250ms
      if (nowMs - lastHudTick > 250) {
        lastHudTick = nowMs;
        if (localPlayer.is_studying || localPlayer.on_break) updateTimerPill();
        if (localPlayer.game_id) updateGameMatchPill();
        if (recenterCamBtn) {
          recenterCamBtn.classList.toggle("hidden", !renderer.isPannedAway(localPlayer));
        }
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
      inRoom ? getGameCounts() : null,
      inRoom ? gameMatches : null,
      network.getServerNowMs(),
      inRoom ? nearCashier : false,
      inRoom ? nearFoodWindow : false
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
      has_ribbon: savedHasRibbon,
      has_tie: savedHasTie,
    });
  } else {
    // Draw initial modal previews immediately
    refreshWelcomePreviews();
  }

  requestAnimationFrame(gameLoop);
})();
