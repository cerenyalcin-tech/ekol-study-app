/* HTML5 Canvas 2.5D Pixel-Art Renderer for EKOL Cafeteria */

(() => {
  const MapData = window.EkolMap;
  const Sprites = window.EkolSprites;

  const BILLIARDS_BREAK_POS = { x: 32, y: 27 };
  const BILLIARDS_POCKETS = [
    [10, 8], [61, 7], [112, 8],
    [10, 44], [61, 45], [112, 44],
  ];
  const BILLIARDS_OBJECT_BALLS = [
    { id: 1, col: "#e8c038", x: 74, y: 27, phase: 0.4 },
    { id: 2, col: "#d63b34", x: 83, y: 20, phase: 1.5 },
    { id: 3, col: "#2d6ad6", x: 83, y: 34, phase: 2.7 },
    { id: 4, col: "#e87835", x: 93, y: 23, phase: 3.6 },
    { id: 8, col: "#1a1b20", x: 93, y: 31, phase: 4.8 },
  ];

  class EkolRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });
      this.ctx.imageSmoothingEnabled = false;

      this.bgBuffer = this._buildStaticBackground();
      this.steamParticles = [];
      this.dustMotes = this._initDustMotes();
      this.speechBubbles = new Map();
      this.gameFx = new Map();
      this.billiardsShots = new Map();
      this.billiardsCueState = new Map();
      this.foosballFx = new Map();

      this.camX = MapData.SPAWN.x;
      this.camY = MapData.SPAWN.y;
      this.isFreeLook = false;
      this.cameraOffsetX = 0;
      this.cameraOffsetY = 0;
      this.zoom = 1.8;
      this.viewW = window.innerWidth;
      this.viewH = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this._steamAccum = 0;

      this.resize();
    }

    clampCameraCenter(x, y) {
      const worldViewW = this.viewW / this.zoom;
      const worldViewH = this.viewH / this.zoom;
      const clampedX =
        worldViewW >= MapData.MAP_WIDTH
          ? MapData.MAP_WIDTH / 2
          : Math.max(worldViewW / 2, Math.min(MapData.MAP_WIDTH - worldViewW / 2, x));
      const clampedY =
        worldViewH >= MapData.MAP_HEIGHT
          ? MapData.MAP_HEIGHT / 2
          : Math.max(worldViewH / 2, Math.min(MapData.MAP_HEIGHT - worldViewH / 2, y));
      return { x: clampedX, y: clampedY };
    }

    panByScreenDelta(dxScreen, dyScreen, anchorPlayer) {
      if (!this.isFreeLook) {
        const snapped = this.clampCameraCenter(this.camX, this.camY);
        this.camX = snapped.x;
        this.camY = snapped.y;
        this.isFreeLook = true;
      }
      const next = this.clampCameraCenter(
        this.camX - dxScreen / this.zoom,
        this.camY - dyScreen / this.zoom
      );
      this.camX = next.x;
      this.camY = next.y;
      if (anchorPlayer) {
        this.cameraOffsetX = this.camX - anchorPlayer.x;
        this.cameraOffsetY = this.camY - anchorPlayer.y;
      }
    }

    recenterCamera() {
      this.isFreeLook = false;
      this.cameraOffsetX = 0;
      this.cameraOffsetY = 0;
    }

    isPannedAway(localPlayer) {
      if (!this.isFreeLook || !localPlayer) return false;
      const target = this.clampCameraCenter(localPlayer.x, localPlayer.y);
      const dx = this.camX - target.x;
      const dy = this.camY - target.y;
      return dx * dx + dy * dy > 24 * 24;
    }

    resize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.viewW = window.innerWidth;
      this.viewH = window.innerHeight;

      this.canvas.width = Math.max(1, Math.floor(this.viewW * this.dpr));
      this.canvas.height = Math.max(1, Math.floor(this.viewH * this.dpr));
      this.canvas.style.width = `${this.viewW}px`;
      this.canvas.style.height = `${this.viewH}px`;

      // Adaptive pixel zoom for mobile portrait, landscape, and desktop
      const minDim = Math.min(this.viewW, this.viewH);
      if (minDim < 440) {
        this.zoom = 1.45;
      } else if (minDim < 760) {
        this.zoom = 1.75;
      } else {
        this.zoom = 1.95;
      }
      this.ctx.imageSmoothingEnabled = false;
    }

    _initDustMotes() {
      const motes = [];
      for (let i = 0; i < 22; i++) {
        motes.push({
          x: 680 + Math.random() * 360,
          y: 120 + Math.random() * 620,
          vx: -4 - Math.random() * 4,
          vy: 2 + Math.random() * 3,
          phase: Math.random() * Math.PI * 2,
        });
      }
      return motes;
    }

    _buildStaticBackground() {
      const off = document.createElement("canvas");
      off.width = MapData.MAP_WIDTH;
      off.height = MapData.MAP_HEIGHT;
      const ctx = off.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      const S = Sprites.SHEET;

      // 1. Glossy cream/beige ceramic tile floor
      for (let row = 0; row < MapData.ROWS; row++) {
        for (let col = 0; col < MapData.COLS; col++) {
          const hash = (row * 17 + col * 31) % 7;
          const tile = hash === 0 ? S.floorTiles[1] : hash === 3 ? S.floorTiles[2] : S.floorTiles[0];
          ctx.drawImage(tile, col * 32, row * 32);
        }
      }

      // Subtle glossy floor reflection zones under canteen & window side
      ctx.fillStyle = "rgba(255, 250, 240, 0.14)";
      ctx.fillRect(140, 120, 110, 620);

      // 2. North wall: left orange accent zone + center-right cream wall
      for (let col = 0; col < MapData.COLS; col++) {
        const isOrangeZone = col >= 4 && col <= 13;
        const isBlueZone = col < 4;
        const tile = isBlueZone
          ? S.blueWallTile
          : isOrangeZone
          ? S.orangeWallTile
          : S.creamWallTile;
        for (let row = 0; row < 3; row++) {
          ctx.drawImage(tile, col * 32, row * 32);
        }
      }

      // Baseboard trim along north wall
      ctx.fillStyle = "#c85b25";
      ctx.fillRect(128, 94, 320, 4);
      ctx.fillStyle = "#b8ab9a";
      ctx.fillRect(448, 94, MapData.MAP_WIDTH - 480, 4);

      // Framed campus artworks on orange back wall
      const artPositions = [242, 344];
      for (const ax of artPositions) {
        ctx.fillStyle = "#3a241b";
        ctx.fillRect(ax, 30, 42, 30);
        ctx.fillStyle = "#f2ebe0";
        ctx.fillRect(ax + 3, 33, 36, 24);
        ctx.fillStyle = "#4fa4d4";
        ctx.fillRect(ax + 5, 35, 32, 12);
        ctx.fillStyle = "#e4783a";
        ctx.fillRect(ax + 5, 47, 32, 8);
      }

      // Two wall-mounted TVs & Red Fire Extinguisher box on cream back wall
      ctx.drawImage(S.wallTV, 514, 24);
      ctx.drawImage(S.wallTV, 616, 24);
      ctx.drawImage(S.fireBox, 574, 56);

      // Decorative flush back wall rail, WC door & North 2nd exit
      ctx.fillStyle = "#494e59";
      ctx.fillRect(MapData.BACK_RAIL.x, MapData.BACK_RAIL.y, MapData.BACK_RAIL.w, MapData.BACK_RAIL.h);
      ctx.fillStyle = "#ede9e2";
      ctx.fillRect(MapData.BACK_RAIL.x + 2, MapData.BACK_RAIL.y + 2, MapData.BACK_RAIL.w - 4, 9);
      ctx.fillStyle = "#c7c0b6";
      ctx.fillRect(MapData.BACK_RAIL.x + 2, MapData.BACK_RAIL.y + 11, MapData.BACK_RAIL.w - 4, 3);

      // Decorative WC entrance along the north wall
      ctx.drawImage(S.wcDoor, MapData.WC_DOOR.x, MapData.WC_DOOR.y);

      // 2nd Glass Exit Door on North wall + green exit sign + floor welcome mat
      ctx.drawImage(S.glassExitNorth, MapData.NORTH_EXIT.x, MapData.NORTH_EXIT.y);
      ctx.drawImage(S.exitSign, MapData.NORTH_EXIT.x + 30, 4);
      ctx.fillStyle = "#484440";
      ctx.fillRect(MapData.NORTH_EXIT.x + 8, 98, 80, 18);
      ctx.fillStyle = "#625b54";
      ctx.fillRect(MapData.NORTH_EXIT.x + 12, 100, 72, 12);

      // 3. West canteen wall: iconic light-blue geometric patterned wall
      for (let row = 0; row < MapData.ROWS; row++) {
        ctx.drawImage(S.blueWallTile, 0, row * 32);
        if (row < 16) {
          ctx.drawImage(S.blueWallTile, 32, row * 32);
          ctx.drawImage(S.blueWallTile, 64, row * 32);
        }
      }
      // Subtle floor divider between canteen area and seating hall
      ctx.fillStyle = "rgba(44, 72, 92, 0.25)";
      ctx.fillRect(96, 96, 3, MapData.MAP_HEIGHT - 120);

      // Continuous multi-tier snack shelves filling old left-wall cashier space + Turkish flag + food order window
      for (const sh of MapData.SNACK_SHELF_UNITS) {
        const shSprite = S.snackShelves[sh.variant % S.snackShelves.length];
        ctx.drawImage(shSprite, sh.x, sh.y);
      }
      ctx.drawImage(S.turkishFlag, 44, 60);
      ctx.drawImage(S.foodWindow, MapData.FOOD_WINDOW.x, MapData.FOOD_WINDOW.y);

      // Coffee station counter backing the 2 commercial coffee machines (machines drawn dynamically for pouring animation)
      ctx.fillStyle = "#372c28";
      ctx.fillRect(
        MapData.COFFEE_STATION.x,
        MapData.COFFEE_STATION.y,
        MapData.COFFEE_STATION.w,
        MapData.COFFEE_STATION.h
      );
      ctx.fillStyle = "#c89668";
      ctx.fillRect(
        MapData.COFFEE_STATION.x + 2,
        MapData.COFFEE_STATION.y + 2,
        MapData.COFFEE_STATION.w - 4,
        MapData.COFFEE_STATION.h - 4
      );

      // Illuminated yellow & blue beverage fridges along BOTTOM wall
      for (const f of MapData.FRIDGES) {
        const sprite = f.color === "yellow" ? S.fridgeYellow : S.fridgeBlue;
        ctx.drawImage(sprite, f.x, f.y);
      }

      // 4. East glass wall, sunlit windows & double entrance door
      const rx = MapData.MAP_WIDTH - 32;
      ctx.fillStyle = "#ebe3d8";
      ctx.fillRect(rx, 0, 32, MapData.MAP_HEIGHT);
      // Window bays (top and bottom sunlit windows)
      const windowRanges = [
        [96, 440],
        [616, MapData.MAP_HEIGHT - 30],
      ];
      for (const [wy1, wy2] of windowRanges) {
        ctx.fillStyle = "#7c8894";
        ctx.fillRect(rx + 2, wy1, 24, wy2 - wy1);
        ctx.fillStyle = "#bfe6fa";
        ctx.fillRect(rx + 6, wy1 + 4, 16, wy2 - wy1 - 8);
        ctx.fillStyle = "#e8f8ff";
        ctx.fillRect(rx + 8, wy1 + 8, 6, wy2 - wy1 - 16);
        for (let barY = wy1 + 52; barY < wy2 - 20; barY += 54) {
          ctx.fillStyle = "#5c6670";
          ctx.fillRect(rx + 2, barY, 24, 5);
        }
      }

      // Double glass entrance doors (y: 450..606)
      ctx.fillStyle = "#505a64";
      ctx.fillRect(rx, 450, 28, 156);
      ctx.fillStyle = "#cbeafa";
      ctx.fillRect(rx + 4, 458, 18, 66);
      ctx.fillRect(rx + 4, 532, 18, 66);
      // Door handles & entrance welcome mat
      ctx.fillStyle = "#d9c298";
      ctx.fillRect(rx - 2, 514, 3, 28);
      ctx.fillStyle = "#484440";
      ctx.fillRect(rx - 30, 480, 26, 96);
      ctx.fillStyle = "#625b54";
      ctx.fillRect(rx - 26, 484, 18, 88);

      // 5. South wall border + 3rd Glass Exit Door opposite North Exit
      ctx.fillStyle = "#cfc3b2";
      ctx.fillRect(0, MapData.MAP_HEIGHT - 22, MapData.MAP_WIDTH, 22);
      ctx.fillStyle = "#7a6f64";
      ctx.fillRect(0, MapData.MAP_HEIGHT - 22, MapData.MAP_WIDTH, 3);
      ctx.drawImage(S.glassExitSouth, MapData.SOUTH_EXIT.x, MapData.SOUTH_EXIT.y);
      ctx.drawImage(S.exitSign, MapData.SOUTH_EXIT.x + 30, MapData.MAP_HEIGHT - 40);
      ctx.fillStyle = "#484440";
      ctx.fillRect(MapData.SOUTH_EXIT.x + 8, MapData.MAP_HEIGHT - 42, 80, 18);
      ctx.fillStyle = "#625b54";
      ctx.fillRect(MapData.SOUTH_EXIT.x + 12, MapData.MAP_HEIGHT - 38, 72, 12);

      return off;
    }

    setSpeechBubble(clientId, text) {
      if (!clientId || !text) return;
      this.speechBubbles.set(clientId, {
        text,
        expiresAtMs: performance.now() + 4200,
      });
    }

    triggerGameFx(gameId, kind) {
      if (!gameId) return;
      this.gameFx.set(gameId, {
        kind,
        startedAtMs: performance.now(),
        durationMs: 2600,
      });
    }

    _getLiveCueBallPos(gameId, nowPerf) {
      const shotAnim = this.billiardsShots.get(gameId);
      if (shotAnim && nowPerf < shotAnim.startedAtMs + shotAnim.durationMs) {
        const u = Math.max(0, Math.min(1, (nowPerf - shotAnim.startedAtMs) / shotAnim.durationMs));
        if (u < 0.24) {
          const cu = u / 0.24;
          return {
            x: shotAnim.startX + (shotAnim.impactX - shotAnim.startX) * cu,
            y: shotAnim.startY + (shotAnim.impactY - shotAnim.startY) * cu,
          };
        }
        const du = Math.min(1, (u - 0.24) / 0.66);
        const ease = 1 - Math.pow(1 - du, 3);
        return {
          x: shotAnim.impactX + (shotAnim.restX - shotAnim.impactX) * ease,
          y: shotAnim.impactY + (shotAnim.restY - shotAnim.impactY) * ease,
        };
      }
      const saved = this.billiardsCueState.get(gameId);
      return saved ? { x: saved.x, y: saved.y } : { ...BILLIARDS_BREAK_POS };
    }

    triggerBilliardsShot(gameId, shotInfo) {
      if (!gameId || !shotInfo) return;
      const now = performance.now();
      const matchId =
        shotInfo.match && shotInfo.match.match_id !== undefined ? shotInfo.match.match_id : null;
      const existing = this.billiardsCueState.get(gameId);
      const isNewMatch = matchId !== null && existing && existing.matchId !== matchId;
      const start = isNewMatch ? { ...BILLIARDS_BREAK_POS } : this._getLiveCueBallPos(gameId, now);

      const targetBall =
        BILLIARDS_OBJECT_BALLS.find((b) => b.id === shotInfo.ball_id) || BILLIARDS_OBJECT_BALLS[0];
      const pk = BILLIARDS_POCKETS[shotInfo.pocket_index] || BILLIARDS_POCKETS[0];

      const dx = targetBall.x - start.x;
      const dy = targetBall.y - start.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;

      const impactX = Math.max(18, Math.min(106, targetBall.x - ux * 4));
      const impactY = Math.max(15, Math.min(40, targetBall.y - uy * 4));

      const pdx = pk[0] + 1 - targetBall.x;
      const pdy = pk[1] + 1 - targetBall.y;
      const pdist = Math.hypot(pdx, pdy) || 1;
      let txDir = -pdy / pdist;
      let tyDir = pdx / pdist;
      if (txDir * ux + tyDir * uy < 0) {
        txDir = -txDir;
        tyDir = -tyDir;
      }
      const restX = Math.max(18, Math.min(106, impactX + txDir * 10 + ux * 4));
      const restY = Math.max(15, Math.min(40, impactY + tyDir * 8 + uy * 3));

      this.billiardsCueState.set(gameId, { x: restX, y: restY, matchId });
      this.billiardsShots.set(gameId, {
        ball_id: shotInfo.ball_id,
        pocket_index: shotInfo.pocket_index ?? 0,
        team: shotInfo.team || "A",
        startX: start.x,
        startY: start.y,
        impactX,
        impactY,
        restX,
        restY,
        startedAtMs: now,
        durationMs: 1100,
      });
    }

    triggerFoosballSpin(gameId, team) {
      if (!gameId) return;
      const now = performance.now();
      const cur = this.foosballFx.get(gameId) || {
        teamAUntilMs: 0,
        teamBUntilMs: 0,
        goalStartedAtMs: 0,
        goalUntilMs: 0,
        goalScorer: "A",
      };
      if (team === "B") {
        cur.teamBUntilMs = now + 550;
      } else {
        cur.teamAUntilMs = now + 550;
      }
      this.foosballFx.set(gameId, cur);
    }

    triggerFoosballGoal(gameId, scorerTeam) {
      if (!gameId) return;
      const now = performance.now();
      const cur = this.foosballFx.get(gameId) || {
        teamAUntilMs: 0,
        teamBUntilMs: 0,
        goalStartedAtMs: 0,
        goalUntilMs: 0,
        goalScorer: "A",
      };
      cur.goalStartedAtMs = now;
      cur.goalUntilMs = now + 1150;
      cur.goalScorer = scorerTeam || "A";
      this.foosballFx.set(gameId, cur);
    }

    _spawnSteamParticle(x, y) {
      this.steamParticles.push({
        x: x + (Math.random() - 0.5) * 4,
        y: y - 4,
        vx: (Math.random() - 0.5) * 4,
        vy: -11 - Math.random() * 6,
        age: 0,
        maxAge: 1.0 + Math.random() * 0.5,
      });
    }

    update(dt, localPlayer, remotePlayers) {
      // Smooth camera follow unless user is panning in Free-Look mode
      if (this.isFreeLook) {
        const clamped = this.clampCameraCenter(this.camX, this.camY);
        this.camX = clamped.x;
        this.camY = clamped.y;
        if (localPlayer) {
          this.cameraOffsetX = this.camX - localPlayer.x;
          this.cameraOffsetY = this.camY - localPlayer.y;
        }
      } else if (localPlayer) {
        const target = this.clampCameraCenter(localPlayer.x, localPlayer.y);
        const lerp = Math.min(1, dt * 8.5);
        this.camX += (target.x - this.camX) * lerp;
        this.camY += (target.y - this.camY) * lerp;
      }

      // Update floating sunlit dust motes
      for (const m of this.dustMotes) {
        m.phase += dt * 1.5;
        m.x += (m.vx + Math.sin(m.phase) * 2) * dt;
        m.y += m.vy * dt;
        if (m.y > 760 || m.x < 560) {
          m.x = 920 + Math.random() * 120;
          m.y = 110 + Math.random() * 320;
        }
      }

      // Spawn steam particles above every active seated coffee cup
      this._steamAccum += dt;
      if (this._steamAccum >= 0.24) {
        this._steamAccum = 0;
        const allPlayers = [];
        if (localPlayer) allPlayers.push(localPlayer);
        if (remotePlayers) {
          for (const rp of remotePlayers.values()) allPlayers.push(rp);
        }
        for (const p of allPlayers) {
          if ((p.is_studying || p.is_eating) && p.seat_id && MapData.SEATS[p.seat_id]) {
            const seat = MapData.SEATS[p.seat_id];
            this._spawnSteamParticle(seat.cup_x, seat.cup_y);
          }
        }
        // Subtle rising steam from the 2 commercial coffee machines next to food window
        for (const cm of MapData.COFFEE_MACHINES) {
          this._spawnSteamParticle(cm.steamX, cm.steamY);
        }
      }

      // Advance & cull steam particles
      for (let i = this.steamParticles.length - 1; i >= 0; i--) {
        const sp = this.steamParticles[i];
        sp.age += dt;
        if (sp.age >= sp.maxAge) {
          this.steamParticles.splice(i, 1);
          continue;
        }
        sp.x += (sp.vx + Math.sin(sp.age * 7) * 3) * dt;
        sp.y += sp.vy * dt;
      }
    }

    render(
      timeSec,
      localPlayer,
      remotePlayers,
      nearestSeat,
      nearestGameTable,
      gameCounts,
      gameMatches,
      serverNowMs,
      nearCashierPrompt,
      nearFoodPrompt
    ) {
      const ctx = this.ctx;
      const S = Sprites.SHEET;
      ctx.imageSmoothingEnabled = false;

      // Clear letterbox background in warm espresso dark
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = "#1d1715";
      ctx.fillRect(0, 0, this.viewW, this.viewH);

      // Compute clamped camera top-left in world space
      const worldViewW = this.viewW / this.zoom;
      const worldViewH = this.viewH / this.zoom;

      let camLeft = this.camX - worldViewW / 2;
      let camTop = this.camY - worldViewH / 2;

      if (worldViewW >= MapData.MAP_WIDTH) {
        camLeft = -(worldViewW - MapData.MAP_WIDTH) / 2;
      } else {
        camLeft = Math.max(0, Math.min(MapData.MAP_WIDTH - worldViewW, camLeft));
      }
      if (worldViewH >= MapData.MAP_HEIGHT) {
        camTop = -(worldViewH - MapData.MAP_HEIGHT) / 2;
      } else {
        camTop = Math.max(0, Math.min(MapData.MAP_HEIGHT - worldViewH, camTop));
      }

      ctx.save();
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-Math.round(camLeft), -Math.round(camTop));

      // 1. Cached static cafeteria floor, walls, canteen & windows
      ctx.drawImage(this.bgBuffer, 0, 0);

      // 1b. Continuously animated pouring coffee machines (visual only)
      const pourFrame = Math.floor(timeSec * 6) % 3;
      for (const cm of MapData.COFFEE_MACHINES) {
        const frames = S.coffeeMachineFrames[cm.variant % S.coffeeMachineFrames.length];
        ctx.drawImage(frames[pourFrame], cm.x, cm.y);
      }

      // 2. Highlight nearest interactive zone (chair, game table, food window, or cashier)
      if (nearestSeat && localPlayer && !localPlayer.is_studying && !localPlayer.is_eating && !localPlayer.game_id) {
        const pulse = 0.45 + 0.3 * Math.sin(timeSec * 5);
        ctx.fillStyle = `rgba(244, 180, 58, ${pulse.toFixed(2)})`;
        ctx.fillRect(nearestSeat.sit_x - 14, nearestSeat.sit_y - 10, 28, 22);
        ctx.strokeStyle = "#f7c948";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(nearestSeat.sit_x - 14, nearestSeat.sit_y - 10, 28, 22);
      } else if (nearestGameTable && localPlayer && !localPlayer.is_studying && !localPlayer.is_eating && !localPlayer.game_id) {
        const c = nearestGameTable.collider;
        const pulse = 0.45 + 0.3 * Math.sin(timeSec * 5);
        ctx.strokeStyle = `rgba(76, 224, 178, ${pulse.toFixed(2)})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 4, c.y - 4, c.w + 8, c.h + 8);
      } else if (nearFoodPrompt && localPlayer && !localPlayer.is_studying && !localPlayer.is_eating && !localPlayer.game_id) {
        const fw = MapData.FOOD_WINDOW;
        const pulse = 0.45 + 0.3 * Math.sin(timeSec * 5);
        ctx.strokeStyle = `rgba(255, 206, 92, ${pulse.toFixed(2)})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(fw.x + 2, fw.y + 2, fw.w - 4, fw.h - 4);
      } else if (nearCashierPrompt && localPlayer && !localPlayer.is_studying && !localPlayer.is_eating && !localPlayer.game_id) {
        const cc = MapData.CANTEEN_COUNTER;
        const pulse = 0.45 + 0.3 * Math.sin(timeSec * 5);
        ctx.strokeStyle = `rgba(116, 232, 152, ${pulse.toFixed(2)})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(cc.x + 2, cc.y - 4, cc.w - 4, cc.h + 6);
      }

      // Build map of occupied seats -> player studying or eating there
      const seatOccupant = new Map();
      const allPlayers = [];
      if (localPlayer) allPlayers.push(localPlayer);
      if (remotePlayers) {
        for (const rp of remotePlayers.values()) allPlayers.push(rp);
      }
      for (const p of allPlayers) {
        if ((p.is_studying || p.is_eating) && p.seat_id) {
          seatOccupant.set(p.seat_id, p);
        }
      }

      // 3. Collect all dynamic entities for Y-sorting
      const drawList = [];

      // Stationary atmospheric staff NPCs (2 abi behind bottom cashier counter, 1 black-headscarf abla at food window)
      const npcFrame = Math.floor(timeSec * 1.4) % 2;
      for (const npc of MapData.STAFF_NPCS) {
        drawList.push({
          sortY: npc.sortY || npc.y,
          draw: () => {
            const pack = S.staff[npc.kind] || S.staff.abi1;
            ctx.drawImage(pack[npcFrame], Math.round(npc.x - 12), Math.round(npc.y - 26));
            if (npc.kind === "abla") {
              // Redraw stainless pass-through sill lip in front of abla's lower apron
              ctx.fillStyle = "#cfd7e0";
              ctx.fillRect(MapData.FOOD_WINDOW.x + 4, MapData.FOOD_WINDOW.y + 42, 64, 8);
              ctx.fillStyle = "#eef4fa";
              ctx.fillRect(MapData.FOOD_WINDOW.x + 6, MapData.FOOD_WINDOW.y + 44, 60, 3);
            }
          },
        });
      }

      // Bottom-wall cashier counter (north/front of the 2 male cashiers)
      drawList.push({
        sortY: MapData.CANTEEN_COUNTER.y + MapData.CANTEEN_COUNTER.h,
        draw: () =>
          ctx.drawImage(S.canteenCounter, MapData.CANTEEN_COUNTER.x, MapData.CANTEEN_COUNTER.y),
      });

      // Game Zone: 1 Billiards Table + 3 Foosball Tables (with live match animations)
      const nowPerf = performance.now();
      for (const gt of MapData.GAME_TABLE_LIST) {
        const sprite = gt.kind === "billiards" ? S.billiardsTable : S.foosballTable;
        const match = gameMatches ? gameMatches.get(gt.game_id) : null;
        const fx = this.gameFx.get(gt.game_id);
        const fxBoost = fx && nowPerf < fx.startedAtMs + fx.durationMs ? fx : null;
        const shotAnim = this.billiardsShots.get(gt.game_id);
        const hasShotAnim = Boolean(
          shotAnim && nowPerf < shotAnim.startedAtMs + shotAnim.durationMs
        );
        const foosFx = this.foosballFx.get(gt.game_id);
        const hasFoosAnim = Boolean(
          foosFx &&
            (nowPerf < foosFx.teamAUntilMs ||
              nowPerf < foosFx.teamBUntilMs ||
              nowPerf < foosFx.goalUntilMs)
        );
        const isLive = Boolean((match && match.active) || fxBoost || hasShotAnim || hasFoosAnim);
        drawList.push({
          sortY: gt.cy + (gt.kind === "billiards" ? 26 : 18),
          draw: () => {
            const tx = Math.round(gt.cx - sprite.width / 2);
            const ty = Math.round(gt.cy - sprite.height / 2);
            ctx.drawImage(sprite, tx, ty);
            if (isLive) {
              if (gt.kind === "foosball") {
                this._drawAnimatedFoosballOverlay(ctx, tx, ty, timeSec, match, foosFx, nowPerf);
              } else {
                this._drawAnimatedBilliardsOverlay(
                  ctx,
                  gt.game_id,
                  tx,
                  ty,
                  match,
                  hasShotAnim ? shotAnim : null,
                  nowPerf
                );
              }
            } else if (gt.kind === "billiards" && (!match || !match.active)) {
              this.billiardsCueState.delete(gt.game_id);
            }
          },
        });
      }

      // Chairs (2-facing-2: top row 'n' and bottom row 's' only)
      for (const seat of MapData.SEAT_LIST) {
        const chairSprite = S.chairs[seat.chairSide];
        const sortY = seat.chairSide === "n" ? seat.sit_y - 2 : seat.sit_y + 10;
        drawList.push({
          sortY,
          draw: () => ctx.drawImage(chairSprite, Math.round(seat.sit_x - 14), Math.round(seat.sit_y - 14)),
        });
      }

      // Tables + dynamic steaming coffee cups / eating plates on top of occupied tables
      for (const table of MapData.TABLES) {
        const sides = ["tl", "tr", "bl", "br"];
        const activeSpots = [];
        for (const side of sides) {
          const seatId = `${table.id}_${side}`;
          const occupant = seatOccupant.get(seatId);
          if (occupant) {
            activeSpots.push({ seat: MapData.SEATS[seatId], occupant });
          }
        }
        drawList.push({
          sortY: table.cy + 10,
          draw: () => {
            ctx.drawImage(S.table, table.cx - 36, table.cy - 27);
            for (const { seat, occupant } of activeSpots) {
              if (occupant.is_eating) {
                if (occupant.order_item === "Çay") {
                  ctx.drawImage(S.teaGlass, Math.round(seat.cup_x - 7), Math.round(seat.cup_y - 8));
                } else if (MapData.isDrinkItem(occupant.order_item)) {
                  ctx.drawImage(S.coffeeCup, Math.round(seat.cup_x - 7), Math.round(seat.cup_y - 7));
                } else {
                  ctx.drawImage(S.foodPlate, Math.round(seat.cup_x - 7), Math.round(seat.cup_y - 5));
                }
              } else {
                // Tiny open notebook next to cup + 1 coffee cup per seated studier
                ctx.drawImage(S.notebook, Math.round(seat.cup_x - 11), Math.round(seat.cup_y - 5));
                ctx.drawImage(S.coffeeCup, Math.round(seat.cup_x - 2), Math.round(seat.cup_y - 7));
              }
            }
          },
        });
      }

      // Players
      for (const p of allPlayers) {
        const sortY = (p.is_studying || p.is_eating) && p.seat_id && MapData.SEATS[p.seat_id]
          ? MapData.SEATS[p.seat_id].sit_y + 6
          : p.y + 6;
        drawList.push({
          sortY,
          draw: () => this._drawPlayerSprite(ctx, p, timeSec),
        });
      }

      drawList.sort((a, b) => a.sortY - b.sortY);
      for (let i = 0; i < drawList.length; i++) {
        drawList[i].draw();
      }

      // 4. Steam particles above coffee cups
      for (const sp of this.steamParticles) {
        const alpha = Math.max(0, 1 - sp.age / sp.maxAge) * 0.72;
        const size = sp.age > 0.5 ? 3 : 2;
        ctx.fillStyle = `rgba(255, 248, 238, ${alpha.toFixed(2)})`;
        ctx.fillRect(Math.round(sp.x), Math.round(sp.y), size, size);
      }

      // 5. Warm diagonal sunlit window shafts + floating dust motes
      ctx.save();
      ctx.fillStyle = "rgba(255, 242, 200, 0.11)";
      ctx.beginPath();
      ctx.moveTo(1056, 110);
      ctx.lineTo(1056, 420);
      ctx.lineTo(740, 620);
      ctx.lineTo(740, 310);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(1056, 616);
      ctx.lineTo(1056, 830);
      ctx.lineTo(840, 840);
      ctx.lineTo(840, 720);
      ctx.closePath();
      ctx.fill();

      // Subtle glowing aura above bottom-wall yellow & blue beverage fridges
      ctx.fillStyle = "rgba(255, 224, 110, 0.08)";
      ctx.fillRect(426, 766, 268, 22);
      ctx.fillStyle = "rgba(95, 175, 255, 0.08)";
      ctx.fillRect(702, 766, 176, 22);

      for (const m of this.dustMotes) {
        ctx.fillStyle = "rgba(255, 248, 220, 0.45)";
        ctx.fillRect(Math.round(m.x), Math.round(m.y), 2, 2);
      }
      ctx.restore();

      // 6. Floating pixel-friendly nickname badges, speech bubbles & game table live counters
      for (const gt of MapData.GAME_TABLE_LIST) {
        const count = (gameCounts && gameCounts.get(gt.game_id)) || 0;
        const match = gameMatches ? gameMatches.get(gt.game_id) : null;
        this._drawGameTableBadge(ctx, gt, count, match, serverNowMs || Date.now());
      }

      for (const p of allPlayers) {
        this._drawNicknameTag(ctx, p, localPlayer && p.client_id === localPlayer.client_id, timeSec);
      }

      for (const p of allPlayers) {
        const bubble = this.speechBubbles.get(p.client_id);
        if (bubble) {
          if (nowPerf > bubble.expiresAtMs) {
            this.speechBubbles.delete(p.client_id);
          } else {
            this._drawSpeechBubble(ctx, p, bubble.text);
          }
        }
      }

      ctx.restore();
    }

    _drawAnimatedFoosballOverlay(ctx, tx, ty, timeSec, match, foosFx, nowPerf) {
      // Repaint green pitch & animate spinning rods/players + zipping ball & goal shot
      ctx.fillStyle = "#247d48";
      ctx.fillRect(tx + 11, ty + 11, 62, 24);
      ctx.fillStyle = "#2c9457";
      ctx.fillRect(tx + 13, ty + 13, 58, 20);
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      ctx.fillRect(tx + 41, ty + 13, 2, 20);
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.fillRect(tx + 38, ty + 19, 8, 8);
      ctx.fillStyle = "#172026";
      ctx.fillRect(tx + 10, ty + 18, 3, 10);
      ctx.fillRect(tx + 71, ty + 18, 3, 10);

      const boostA = Boolean(foosFx && nowPerf < foosFx.teamAUntilMs);
      const boostB = Boolean(foosFx && nowPerf < foosFx.teamBUntilMs);
      const inGoal = Boolean(
        (match && match.phase === "goal") || (foosFx && nowPerf < foosFx.goalUntilMs)
      );
      const rodXs = [21, 34, 50, 63];
      for (let r = 0; r < rodXs.length; r++) {
        const rx = tx + rodXs[r];
        const isRed = r % 2 === 0;
        const speed = isRed ? (boostA ? 24 : 9) : boostB ? 24 : 9;
        const slide = Math.round(Math.sin(timeSec * speed + r * 1.3) * 2);
        const spinPhase = Math.floor(timeSec * speed * 1.6 + r) % 2;

        ctx.fillStyle = "#cfd7e0";
        ctx.fillRect(rx, ty + 2, 2, 42);
        ctx.fillStyle = "#1a1d24";
        ctx.fillRect(rx - 1, ty + 1 + slide, 4, 5);
        ctx.fillRect(rx - 1, ty + 39 + slide, 4, 5);

        const playerYs = r === 0 || r === 3 ? [16, 26] : [14, 21, 28];
        for (const py of playerYs) {
          const fy = ty + py + slide;
          const kickX = spinPhase === 0 ? rx - 2 : rx + 1;
          ctx.fillStyle = isRed ? "#d93636" : "#2d6ad6";
          ctx.fillRect(rx - 1, fy, 4, 4);
          ctx.fillStyle = isRed ? "#ff6868" : "#6ea2ff";
          ctx.fillRect(kickX, fy + 1, 3, 2);
          ctx.fillStyle = "#f7dcc4";
          ctx.fillRect(rx, fy, 2, 1);
        }
      }

      if (inGoal) {
        const scorer = (match && match.last_goal_team) || (foosFx && foosFx.goalScorer) || "A";
        const gStart = foosFx && foosFx.goalStartedAtMs ? foosFx.goalStartedAtMs : nowPerf - 300;
        const gu = Math.max(0, Math.min(1, (nowPerf - gStart) / 380));
        const targetBx = scorer === "A" ? tx + 70 : tx + 11;
        const bx = Math.round(tx + 41 + (targetBx - (tx + 41)) * gu);
        const by = Math.round(ty + 22);
        ctx.fillStyle = "#133a22";
        ctx.fillRect(bx, by + 1, 3, 3);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(bx, by, 3, 3);

        // Flashing GOL! plaque above table colored by scoring team (A=Red, B=Blue)
        if (Math.floor(nowPerf / 140) % 2 === 0) {
          ctx.save();
          ctx.fillStyle = "rgba(22, 16, 10, 0.92)";
          ctx.fillRect(tx + 24, ty + 14, 36, 16);
          ctx.strokeStyle = scorer === "B" ? "#6ea2ff" : "#ff6868";
          ctx.lineWidth = 1;
          ctx.strokeRect(tx + 24.5, ty + 14.5, 35, 15);
          ctx.font = 'bold 9px "Courier New", monospace';
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = "#ffe885";
          ctx.fillText("GOL!", tx + 42, ty + 22.5);
          ctx.restore();
        }
      } else {
        const ballSpeed = boostA || boostB ? 11.2 : 5.4;
        const tapDiff = match ? Math.max(-8, Math.min(8, (match.taps_a || 0) - (match.taps_b || 0))) : 0;
        const centerOffset = tapDiff * 1.4;
        const bx =
          tx +
          16 +
          Math.max(
            0,
            Math.min(50, Math.round(((Math.sin(timeSec * ballSpeed) + 1) * 0.5) * 50 + centerOffset))
          );
        const by = ty + 15 + Math.round(((Math.cos(timeSec * ballSpeed * 1.37) + 1) * 0.5) * 14);
        ctx.fillStyle = "#133a22";
        ctx.fillRect(bx, by + 1, 3, 3);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(bx, by, 3, 3);
      }
    }

    _drawAnimatedBilliardsOverlay(ctx, gameId, tx, ty, match, shotAnim, nowPerf) {
      // Repaint green felt & animate 5 remaining balls + persistent cue ball physics
      ctx.fillStyle = "#1d6e43";
      ctx.fillRect(tx + 12, ty + 10, 104, 38);
      ctx.fillStyle = "#258753";
      ctx.fillRect(tx + 14, ty + 12, 100, 34);
      ctx.fillStyle = "#32a366";
      ctx.fillRect(tx + 16, ty + 14, 96, 2);

      for (const [pxX, pxY] of BILLIARDS_POCKETS) {
        ctx.fillStyle = "#141418";
        ctx.fillRect(tx + pxX, ty + pxY, 6, 6);
        ctx.fillStyle = "#08080a";
        ctx.fillRect(tx + pxX + 1, ty + pxY + 1, 4, 4);
      }

      // Reset cue ball to break spot ONLY when a brand-new match starts
      if (match && match.active && match.match_id !== undefined && !shotAnim) {
        const saved = this.billiardsCueState.get(gameId);
        if (!saved || saved.matchId !== match.match_id) {
          this.billiardsCueState.set(gameId, {
            x: BILLIARDS_BREAK_POS.x,
            y: BILLIARDS_BREAK_POS.y,
            matchId: match.match_id,
          });
        }
      }

      const remainingSet =
        match && match.active && Array.isArray(match.remaining_balls)
          ? new Set(match.remaining_balls)
          : new Set([1, 2, 3, 4, 8]);

      const u = shotAnim
        ? Math.max(0, Math.min(1, (nowPerf - shotAnim.startedAtMs) / shotAnim.durationMs))
        : 0;
      const targetBall =
        shotAnim && BILLIARDS_OBJECT_BALLS.find((b) => b.id === shotAnim.ball_id)
          ? BILLIARDS_OBJECT_BALLS.find((b) => b.id === shotAnim.ball_id)
          : BILLIARDS_OBJECT_BALLS[0];

      // Draw white cue ball at its persistent / smoothly rolling physics coordinates
      const cuePos = this._getLiveCueBallPos(gameId, nowPerf);
      const cueX = tx + cuePos.x;
      const cueY = ty + cuePos.y;
      ctx.fillStyle = "#1c3324";
      ctx.fillRect(Math.round(cueX), Math.round(cueY) + 1, 4, 4);
      ctx.fillStyle = "#f9f8f4";
      ctx.fillRect(Math.round(cueX), Math.round(cueY), 4, 4);

      // Brief impact spark when cue ball strikes target ball
      if (shotAnim && u >= 0.2 && u <= 0.36) {
        ctx.fillStyle = "rgba(255, 236, 150, 0.85)";
        ctx.fillRect(Math.round(tx + targetBall.x - 2), Math.round(ty + targetBall.y - 2), 6, 6);
      }

      // Render resting remaining balls
      for (const b of BILLIARDS_OBJECT_BALLS) {
        if (shotAnim && b.id === shotAnim.ball_id) {
          // Animate this 1 specific ball rolling smoothly into its pocket
          if (u >= 0.94) {
            const pk = BILLIARDS_POCKETS[shotAnim.pocket_index] || BILLIARDS_POCKETS[0];
            ctx.fillStyle = "rgba(255, 240, 170, 0.8)";
            ctx.fillRect(tx + pk[0] + 1, ty + pk[1] + 1, 4, 4);
            continue;
          }
          let bx = tx + b.x;
          let by = ty + b.y;
          let size = 4;
          if (u > 0.22) {
            const pu = Math.max(0, Math.min(1, (u - 0.22) / 0.72));
            const ease = 1 - Math.pow(1 - pu, 2);
            const pk = BILLIARDS_POCKETS[shotAnim.pocket_index] || BILLIARDS_POCKETS[0];
            const targetX = tx + pk[0] + 1;
            const targetY = ty + pk[1] + 1;
            bx = bx + (targetX - bx) * ease;
            by = by + (targetY - by) * ease;
            if (pu > 0.75) size = 2;
            else if (pu > 0.5) size = 3;
          }
          const rx = Math.round(bx);
          const ry = Math.round(by);
          ctx.fillStyle = "#164f30";
          ctx.fillRect(rx, ry + 1, size, size);
          ctx.fillStyle = b.col;
          ctx.fillRect(rx, ry, size, size);
          if (size >= 3) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(rx + 1, ry, 1, 1);
          }
          continue;
        }

        if (!remainingSet.has(b.id)) continue;

        let jostleX = 0;
        let jostleY = 0;
        if (shotAnim && u >= 0.22 && u <= 0.68) {
          const decay = 1 - (u - 0.22) / 0.46;
          jostleX = Math.sin(u * 26 + b.phase) * 3.5 * decay;
          jostleY = Math.cos(u * 22 + b.phase) * 2.5 * decay;
        }
        const rx = Math.round(tx + b.x + jostleX);
        const ry = Math.round(ty + b.y + jostleY);
        ctx.fillStyle = "#164f30";
        ctx.fillRect(rx, ry + 1, 4, 4);
        ctx.fillStyle = b.col;
        ctx.fillRect(rx, ry, 4, 4);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(rx + 1, ry, 1, 1);
      }
    }

    _drawGameTableBadge(ctx, gt, count, match, serverNowMs) {
      let text = count >= 4 ? `${gt.label} • Dolu (4/4)` : `${gt.label} • ${count}/4`;
      let remSec = 0;
      if (match && match.active && count > 0) {
        if (match.ends_at) {
          const endsMs = Date.parse(match.ends_at);
          if (!Number.isNaN(endsMs)) {
            remSec = Math.max(0, Math.ceil((endsMs - serverNowMs) / 1000));
          }
        }
        if (gt.kind === "billiards") {
          text = `Bilardo • ${count}/4 • A:${match.score_a ?? 0} B:${match.score_b ?? 0}`;
        } else if (match.phase === "goal") {
          text = `Langırt • GOL! • ${match.score_a ?? 0}-${match.score_b ?? 0}`;
        } else {
          text = `Langırt • Tur ${match.round_num || 1}/${match.total_rounds || 7} • ${match.score_a ?? 0}-${match.score_b ?? 0}`;
        }
      }
      ctx.save();
      ctx.font = 'bold 8px "Courier New", monospace';
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";

      const textW = ctx.measureText(text).width;
      const boxW = Math.ceil(textW + 10);
      const boxH = 13;
      const bx = Math.round(gt.cx - boxW / 2);
      const by = Math.round(gt.cy + (gt.kind === "billiards" ? 50 : 42));

      ctx.fillStyle =
        match && match.phase === "goal"
          ? "rgba(68, 46, 12, 0.94)"
          : count >= 4
          ? "rgba(72, 24, 24, 0.88)"
          : "rgba(21, 34, 30, 0.86)";
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle =
        match && match.phase === "goal"
          ? "#ffd15c"
          : count >= 4
          ? "#e06c64"
          : count > 0
          ? "#4ce0a8"
          : "rgba(255, 255, 255, 0.3)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

      ctx.fillStyle =
        match && match.phase === "goal" ? "#fff2ad" : count >= 4 ? "#ffd6d3" : "#dffcf0";
      ctx.fillText(text, gt.cx, by + boxH / 2 + 0.5);

      if (gt.kind === "billiards" && count > 0 && match && match.turn_nickname) {
        const turnText =
          remSec > 0 ? `Sıra: ${match.turn_nickname} (${remSec}s)` : `Sıra: ${match.turn_nickname}`;
        const tw = ctx.measureText(turnText).width;
        const tbw = Math.ceil(tw + 10);
        const tbx = Math.round(gt.cx - tbw / 2);
        const tby = by + boxH + 2;
        ctx.fillStyle = "rgba(38, 25, 16, 0.9)";
        ctx.fillRect(tbx, tby, tbw, 12);
        ctx.strokeStyle = "#f2b84b";
        ctx.strokeRect(tbx + 0.5, tby + 0.5, tbw - 1, 11);
        ctx.fillStyle = "#ffe6a8";
        ctx.fillText(turnText, gt.cx, tby + 6.5);
      }
      ctx.restore();
    }

    _drawPlayerSprite(ctx, p, timeSec) {
      const typePack = Sprites.SHEET.avatars[p.avatar_type] || Sprites.SHEET.avatars.female;
      const accKey = Sprites.normalizeAccessoryKey(p.has_ribbon, p.has_tie, p.accessory);
      const accPack = typePack[accKey] || typePack.none;
      const dirPack = accPack[p.dir] || accPack.down;
      let sprite;

      if (p.is_studying) {
        const sitIdx = Math.floor(timeSec * 1.4) % 2;
        sprite = dirPack.sit[sitIdx];
      } else if (p.is_eating) {
        const eatIdx = Math.floor(timeSec * 3.2) % 2;
        sprite = dirPack.sit[eatIdx];
      } else if (p.game_id) {
        const playIdx = Math.floor(timeSec * 2.8) % 2;
        sprite = dirPack.walk[playIdx === 0 ? 0 : 1];
      } else if (p.is_moving) {
        const walkSeq = [1, 0, 2, 0];
        const walkIdx = walkSeq[Math.floor(timeSec * 7.5) % 4];
        sprite = dirPack.walk[walkIdx];
      } else {
        sprite = dirPack.walk[0];
      }

      const drawX = Math.round(p.x - 12);
      const drawY = Math.round(p.y - 26);
      ctx.drawImage(sprite, drawX, drawY);

      // Draw pixel pool cue when playing billiards
      if (p.game_id && p.game_id.startsWith("billiards")) {
        ctx.save();
        ctx.strokeStyle = "#d4a66a";
        ctx.lineWidth = 2;
        ctx.beginPath();
        const handY = Math.round(p.y - 8);
        if (p.dir === "down") {
          ctx.moveTo(p.x + 5, handY - 4);
          ctx.lineTo(p.x + 5, handY + 14);
        } else if (p.dir === "up") {
          ctx.moveTo(p.x + 5, handY + 4);
          ctx.lineTo(p.x + 5, handY - 14);
        } else if (p.dir === "right") {
          ctx.moveTo(p.x - 2, handY);
          ctx.lineTo(p.x + 18, handY);
        } else {
          ctx.moveTo(p.x + 2, handY);
          ctx.lineTo(p.x - 18, handY);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    _drawNicknameTag(ctx, p, isSelf, timeSec) {
      const label = p.nickname || "Öğrenci";
      ctx.save();
      ctx.font = 'bold 8px "Courier New", monospace';
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";

      const textW = ctx.measureText(label).width;
      const extraLeft = p.is_studying || p.is_eating || p.on_break ? 10 : 0;
      const padX = 5;
      const boxW = Math.ceil(textW + extraLeft + padX * 2);
      const boxH = 13;
      const bx = Math.round(p.x - boxW / 2);
      const by = Math.round(p.y - 40);

      // Cozy semi-opaque badge
      ctx.fillStyle = isSelf ? "rgba(38, 25, 19, 0.88)" : "rgba(25, 22, 24, 0.80)";
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = isSelf
        ? "#f4a24c"
        : p.is_studying
        ? "#5ad17a"
        : p.is_eating
        ? "#f4c24c"
        : p.on_break
        ? "#5ecbff"
        : "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

      if (p.is_studying) {
        // Pulsing green active study dot + tiny coffee/book glint
        const pulse = 0.7 + 0.3 * Math.sin(timeSec * 4);
        ctx.fillStyle = `rgba(76, 224, 122, ${pulse.toFixed(2)})`;
        ctx.fillRect(bx + 4, by + 4, 4, 4);
        ctx.fillStyle = "#f7d494";
        ctx.fillRect(bx + 9, by + 5, 2, 3);
      } else if (p.is_eating) {
        const pulse = 0.7 + 0.3 * Math.sin(timeSec * 5);
        ctx.fillStyle = `rgba(247, 198, 74, ${pulse.toFixed(2)})`;
        ctx.fillRect(bx + 4, by + 4, 5, 4);
      } else if (p.on_break) {
        const pulse = 0.7 + 0.3 * Math.sin(timeSec * 3.5);
        ctx.fillStyle = `rgba(94, 203, 255, ${pulse.toFixed(2)})`;
        ctx.fillRect(bx + 4, by + 4, 4, 4);
      }

      ctx.fillStyle = isSelf ? "#ffe8c2" : "#f5f2ed";
      ctx.fillText(label, bx + padX + extraLeft, by + boxH / 2 + 0.5);
      ctx.restore();
    }

    _drawSpeechBubble(ctx, p, text) {
      ctx.save();
      ctx.font = 'bold 8px "Courier New", monospace';
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";

      // Wrap into at most 2 concise lines
      const words = String(text || "").split(" ");
      const lines = [];
      let cur = "";
      for (const w of words) {
        const test = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(test).width > 120 && cur) {
          lines.push(cur);
          cur = w;
        } else {
          cur = test;
        }
      }
      if (cur) lines.push(cur);
      const shown = lines.slice(0, 2);

      let maxW = 0;
      for (const line of shown) {
        maxW = Math.max(maxW, ctx.measureText(line).width);
      }
      const boxW = Math.ceil(maxW + 12);
      const lineH = 10;
      const boxH = shown.length * lineH + 6;
      const bx = Math.round(p.x - boxW / 2);
      const by = Math.round(p.y - 46 - boxH);

      // Pixel-art speech bubble box + tail
      ctx.fillStyle = "#fff9ef";
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = "#2d221e";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

      const tailX = Math.round(p.x);
      ctx.fillStyle = "#2d221e";
      ctx.fillRect(tailX - 3, by + boxH, 6, 3);
      ctx.fillStyle = "#fff9ef";
      ctx.fillRect(tailX - 2, by + boxH - 1, 4, 3);

      ctx.fillStyle = "#261b16";
      for (let i = 0; i < shown.length; i++) {
        ctx.fillText(shown[i], p.x, by + 8 + i * lineH);
      }
      ctx.restore();
    }
  }

  window.EkolRenderer = EkolRenderer;
})();
