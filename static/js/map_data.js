/* EKOL Engineering Cafeteria Map Geometry, 2v2 Seats, Game Zone, NPCs, and Collision Helpers */

(() => {
  const MAP_WIDTH = 1088;
  const MAP_HEIGHT = 864;
  const TILE_SIZE = 32;
  const COLS = 34;
  const ROWS = 27;

  const SPAWN = {
    x: 956,
    y: 552,
    dir: "left",
  };

  // Player feet bounding box half-extents for crisp sliding collision
  const PLAYER_HALF_W = 10;
  const PLAYER_HALF_H = 7;

  // Freestanding center orange pillars removed
  const PILLARS = [];

  // 23 dense white square cafeteria tables (92 seats) matching server game_state.py
  const TABLES = [];
  {
    const cols = [264, 400, 536, 672, 808, 944];
    const rows = [308, 430, 552, 674];
    let idx = 1;
    for (const cy of rows) {
      for (const cx of cols) {
        if (cx === 944 && cy === 552) continue; // Keep East entrance foyer open
        TABLES.push({ id: `t${String(idx).padStart(2, "0")}`, cx, cy });
        idx += 1;
      }
    }
  }

  // 2-facing-2 chair layout: 2 on TOP facing down, 2 on BOTTOM facing up (no side chairs)
  const SEAT_OFFSETS = [
    { side: "tl", chairSide: "n", sx: -18, sy: -33, dir: "down", stx: -18, sty: -48, cupX: -18, cupY: -12 },
    { side: "tr", chairSide: "n", sx: 18, sy: -33, dir: "down", stx: 18, sty: -48, cupX: 18, cupY: -12 },
    { side: "bl", chairSide: "s", sx: -18, sy: 35, dir: "up", stx: -18, sty: 50, cupX: -18, cupY: 12 },
    { side: "br", chairSide: "s", sx: 18, sy: 35, dir: "up", stx: 18, sty: 50, cupX: 18, cupY: 12 },
  ];

  const SEATS = {};
  const SEAT_LIST = [];
  for (const t of TABLES) {
    for (const o of SEAT_OFFSETS) {
      const seat = {
        seat_id: `${t.id}_${o.side}`,
        table_id: t.id,
        side: o.side,
        chairSide: o.chairSide,
        sit_x: t.cx + o.sx,
        sit_y: t.cy + o.sy,
        sit_dir: o.dir,
        stand_x: t.cx + o.stx,
        stand_y: t.cy + o.sty,
        cup_x: t.cx + o.cupX,
        cup_y: t.cy + o.cupY,
        table_cx: t.cx,
        table_cy: t.cy,
      };
      SEATS[seat.seat_id] = seat;
      SEAT_LIST.push(seat);
    }
  }

  // Game Zone: 1 Billiards Table + 3 Foosball Tables (max 4 players each)
  const GAME_TABLE_LIST = [
    {
      game_id: "billiards_1",
      kind: "billiards",
      label: "Bilardo",
      cx: 310,
      cy: 178,
      w: 128,
      h: 72,
      collider: { x: 250, y: 146, w: 120, h: 64 },
      slots: [
        { slot_index: 0, play_x: 282, play_y: 132, play_dir: "down", stand_x: 282, stand_y: 118, team: "A" },
        { slot_index: 1, play_x: 282, play_y: 224, play_dir: "up", stand_x: 282, stand_y: 240, team: "B" },
        { slot_index: 2, play_x: 338, play_y: 132, play_dir: "down", stand_x: 338, stand_y: 118, team: "A" },
        { slot_index: 3, play_x: 338, play_y: 224, play_dir: "up", stand_x: 338, stand_y: 240, team: "B" },
      ],
    },
    ...[518, 656, 794].map((cx, i) => ({
      game_id: `foosball_${i + 1}`,
      kind: "foosball",
      label: "Langırt",
      cx,
      cy: 178,
      w: 84,
      h: 54,
      collider: { x: cx - 40, y: 152, w: 80, h: 52 },
      slots: [
        { slot_index: 0, play_x: cx - 18, play_y: 142, play_dir: "down", stand_x: cx - 18, stand_y: 130, team: "A" },
        { slot_index: 1, play_x: cx - 18, play_y: 216, play_dir: "up", stand_x: cx - 18, stand_y: 228, team: "B" },
        { slot_index: 2, play_x: cx + 18, play_y: 142, play_dir: "down", stand_x: cx + 18, stand_y: 130, team: "A" },
        { slot_index: 3, play_x: cx + 18, play_y: 216, play_dir: "up", stand_x: cx + 18, stand_y: 228, team: "B" },
      ],
    })),
  ];

  const GAME_TABLES = {};
  for (const gt of GAME_TABLE_LIST) {
    GAME_TABLES[gt.game_id] = gt;
  }

  // Relocated 5 Illuminated beverage fridges (3 yellow + 2 blue) along the BOTTOM wall up to South Exit
  const FRIDGES = [
    { id: "f1", x: 426, y: 786, w: 84, h: 54, color: "yellow" },
    { id: "f2", x: 518, y: 786, w: 84, h: 54, color: "yellow" },
    { id: "f3", x: 610, y: 786, w: 84, h: 54, color: "yellow" },
    { id: "f4", x: 702, y: 786, w: 84, h: 54, color: "blue" },
    { id: "f5", x: 794, y: 786, w: 84, h: 54, color: "blue" },
  ];

  // Relocated horizontal Cashier Counter shifted upward ~1 tile so 2 male staff stand behind (below) it
  const CANTEEN_COUNTER = {
    x: 112,
    y: 768,
    w: 300,
    h: 40,
  };

  // Food order pass-through window (KEPT IN EXACT POSITION)
  const FOOD_WINDOW = {
    x: 24,
    y: 450,
    w: 72,
    h: 56,
  };

  // 2 Steaming commercial coffee machines along the left blue wall right below the food order window
  const COFFEE_STATION = {
    x: 28,
    y: 522,
    w: 68,
    h: 120,
  };

  const COFFEE_MACHINES = [
    { id: "cm1", x: 32, y: 526, w: 60, h: 54, steamX: 62, steamY: 538, variant: 0 },
    { id: "cm2", x: 32, y: 584, w: 60, h: 54, steamX: 62, steamY: 596, variant: 1 },
  ];

  // Continuous multi-tier snack shelves filling the entire old left-wall cashier space
  const SNACK_SHELF_UNITS = [
    { id: "sh1", x: 28, y: 104, w: 74, h: 110, variant: 0 },
    { id: "sh2", x: 28, y: 216, w: 74, h: 110, variant: 1 },
    { id: "sh3", x: 28, y: 328, w: 74, h: 110, variant: 2 },
  ];

  // Stationary atmospheric staff NPCs: 2 male workers behind (below) bottom counter facing UP + black-headscarf abla at food window
  const STAFF_NPCS = [
    { id: "npc_abi_1", kind: "abi1", x: 196, y: 832, dir: "up", sortY: 832 },
    { id: "npc_abi_2", kind: "abi2", x: 328, y: 832, dir: "up", sortY: 832 },
    { id: "npc_abla", kind: "abla", x: 60, y: 482, dir: "right", sortY: 482 },
  ];

  // Decorative flush back wall rail, WC door, and north/south exits
  const BACK_RAIL = {
    x: 462,
    y: 88,
    w: 236,
    h: 16,
  };

  const WC_DOOR = {
    x: 776,
    y: 26,
    w: 48,
    h: 70,
  };

  const NORTH_EXIT = {
    x: 892,
    y: 18,
    w: 96,
    h: 78,
  };

  const SOUTH_EXIT = {
    x: 892,
    y: 838,
    w: 96,
    h: 26,
  };

  // Static collision boxes
  const COLLIDERS = [
    // Perimeter walls
    { x: 0, y: 0, w: MAP_WIDTH, h: 98 },                 // North wall
    { x: 0, y: MAP_HEIGHT - 22, w: MAP_WIDTH, h: 22 },   // South wall
    { x: 0, y: 0, w: 32, h: MAP_HEIGHT },                // West wall
    { x: MAP_WIDTH - 32, y: 0, w: 32, h: MAP_HEIGHT },   // East glass wall & entrance

    // Left wall continuous snack shelves, food window & coffee machines
    { x: 28, y: 104, w: 74, h: 334 },
    { x: 32, y: FOOD_WINDOW.y, w: 66, h: FOOD_WINDOW.h },
    { x: COFFEE_STATION.x, y: COFFEE_STATION.y, w: COFFEE_STATION.w, h: COFFEE_STATION.h },

    // Bottom wall horizontal cashier counter (+ staff space) + beverage fridges bank
    { x: CANTEEN_COUNTER.x, y: CANTEEN_COUNTER.y, w: CANTEEN_COUNTER.w, h: 74 },
    { x: 424, y: 786, w: 456, h: 56 },

    // 23 White study tables (widened 64x40 footprint for 2-facing-2 seating)
    ...TABLES.map((t) => ({ x: t.cx - 32, y: t.cy - 20, w: 64, h: 40 })),

    // 4 Game tables (1 billiards + 3 foosball)
    ...GAME_TABLE_LIST.map((gt) => gt.collider),
  ];

  function overlapsAny(px, py) {
    const left = px - PLAYER_HALF_W;
    const right = px + PLAYER_HALF_W;
    const top = py - PLAYER_HALF_H;
    const bottom = py + PLAYER_HALF_H;

    for (let i = 0; i < COLLIDERS.length; i++) {
      const c = COLLIDERS[i];
      if (right > c.x && left < c.x + c.w && bottom > c.y && top < c.y + c.h) {
        return true;
      }
    }
    return false;
  }

  function resolveMovement(x, y, dx, dy) {
    let nx = x;
    let ny = y;

    if (dx !== 0) {
      const tryX = Math.max(42, Math.min(MAP_WIDTH - 42, nx + dx));
      if (!overlapsAny(tryX, ny)) {
        nx = tryX;
      }
    }
    if (dy !== 0) {
      const tryY = Math.max(96, Math.min(MAP_HEIGHT - 30, ny + dy));
      if (!overlapsAny(nx, tryY)) {
        ny = tryY;
      }
    }
    return { x: nx, y: ny };
  }

  function findNearestAvailableSeat(x, y, occupiedSeatIds, maxDist = 66) {
    let bestSeat = null;
    let bestDistSq = maxDist * maxDist;

    for (let i = 0; i < SEAT_LIST.length; i++) {
      const seat = SEAT_LIST[i];
      if (occupiedSeatIds && occupiedSeatIds.has(seat.seat_id)) {
        continue;
      }
      const dx = x - seat.sit_x;
      const dy = y - seat.sit_y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        bestSeat = seat;
      }
    }
    return bestSeat;
  }

  function findNearestGameTable(x, y, maxDist = 56) {
    let bestTable = null;
    let bestDistSq = maxDist * maxDist;

    for (let i = 0; i < GAME_TABLE_LIST.length; i++) {
      const gt = GAME_TABLE_LIST[i];
      const c = gt.collider;
      const clampedX = Math.max(c.x, Math.min(c.x + c.w, x));
      const clampedY = Math.max(c.y, Math.min(c.y + c.h, y));
      const dx = x - clampedX;
      const dy = y - clampedY;
      const distSq = dx * dx + dy * dy;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        bestTable = gt;
      }
    }
    return bestTable;
  }

  const MENU_ITEMS = [
    "Simit",
    "Poğaça",
    "Börek",
    "Tost",
    "Full Karışık Bazlama Tost",
    "Köfte",
    "Döner",
    "Adana",
    "Sucuk Ekmek",
    "Sosis + Patates",
    "Kumru",
    "Soğuk Sandviç",
    "Ton Balığı",
    "Ekmek Arası Patates",
    "Nugget",
    "Pizza Tost",
    "Çabuk Çorba",
    "Türk Kahvesi",
    "Çay",
  ];

  const DRINK_ITEMS = new Set([
    "Türk Kahvesi",
    "Çabuk Çorba",
    "Çay",
    "Kahve",
    "Su",
    "Ayran",
    "Kola",
    "Gazoz",
    "Soda",
    "Limonata",
    "Meyve Suyu",
    "Soğuk Çay",
  ]);

  function isDrinkItem(item) {
    if (!item) return false;
    const clean = String(item).trim();
    if (DRINK_ITEMS.has(clean)) return true;
    const lower = clean.replace(/İ/g, "i").replace(/I/g, "ı").toLowerCase();
    return /(kahve|çay|çorba|ayran|kola|soda|gazoz|suyu|limonata|içecek)/.test(lower);
  }

  function isNearFoodWindow(x, y) {
    return x >= 90 && x <= 166 && y >= 428 && y <= 532;
  }

  function isNearCashier(x, y) {
    return x >= 100 && x <= 426 && y >= 710 && y <= 786;
  }

  window.EkolMap = {
    MAP_WIDTH,
    MAP_HEIGHT,
    TILE_SIZE,
    COLS,
    ROWS,
    SPAWN,
    PILLARS,
    TABLES,
    SEATS,
    SEAT_LIST,
    GAME_TABLES,
    GAME_TABLE_LIST,
    MENU_ITEMS,
    DRINK_ITEMS,
    isDrinkItem,
    FRIDGES,
    FOOD_WINDOW,
    COFFEE_STATION,
    COFFEE_MACHINES,
    CANTEEN_COUNTER,
    SNACK_SHELF_UNITS,
    STAFF_NPCS,
    BACK_RAIL,
    WC_DOOR,
    NORTH_EXIT,
    SOUTH_EXIT,
    resolveMovement,
    findNearestAvailableSeat,
    findNearestGameTable,
    isNearFoodWindow,
    isNearCashier,
  };
})();
