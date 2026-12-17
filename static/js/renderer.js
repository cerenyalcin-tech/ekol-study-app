/* HTML5 Canvas 2.5D Pixel-Art Renderer for EKOL Cafeteria */

(() => {
  const MapData = window.EkolMap;
  const Sprites = window.EkolSprites;

  class EkolRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });
      this.ctx.imageSmoothingEnabled = false;

      this.bgBuffer = this._buildStaticBackground();
      this.steamParticles = [];
      this.dustMotes = this._initDustMotes();

      this.camX = MapData.SPAWN.x;
      this.camY = MapData.SPAWN.y;
      this.zoom = 1.8;
      this.viewW = window.innerWidth;
      this.viewH = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this._steamAccum = 0;

      this.resize();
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

      // Decorative WC entrance next to water dispenser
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

      // Coffee station counter backing the 2 commercial coffee machines below the food window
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
      for (const cm of MapData.COFFEE_MACHINES) {
        ctx.drawImage(S.coffeeMachines[cm.variant % S.coffeeMachines.length], cm.x, cm.y);
      }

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
      // Smooth camera follow
      if (localPlayer) {
        const lerp = Math.min(1, dt * 8.5);
        this.camX += (localPlayer.x - this.camX) * lerp;
        this.camY += (localPlayer.y - this.camY) * lerp;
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
          if (p.is_studying && p.seat_id && MapData.SEATS[p.seat_id]) {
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

    render(timeSec, localPlayer, remotePlayers, nearestSeat, nearestGameTable, gameCounts) {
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

      // 2. Highlight nearest available chair or game table
      if (nearestSeat && localPlayer && !localPlayer.is_studying && !localPlayer.game_id) {
        const pulse = 0.45 + 0.3 * Math.sin(timeSec * 5);
        ctx.fillStyle = `rgba(244, 180, 58, ${pulse.toFixed(2)})`;
        ctx.fillRect(nearestSeat.sit_x - 14, nearestSeat.sit_y - 10, 28, 22);
        ctx.strokeStyle = "#f7c948";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(nearestSeat.sit_x - 14, nearestSeat.sit_y - 10, 28, 22);
      } else if (nearestGameTable && localPlayer && !localPlayer.is_studying && !localPlayer.game_id) {
        const c = nearestGameTable.collider;
        const pulse = 0.45 + 0.3 * Math.sin(timeSec * 5);
        ctx.strokeStyle = `rgba(76, 224, 178, ${pulse.toFixed(2)})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 4, c.y - 4, c.w + 8, c.h + 8);
      }

      // Build map of occupied seats -> player studying there
      const seatOccupant = new Map();
      const allPlayers = [];
      if (localPlayer) allPlayers.push(localPlayer);
      if (remotePlayers) {
        for (const rp of remotePlayers.values()) allPlayers.push(rp);
      }
      for (const p of allPlayers) {
        if (p.is_studying && p.seat_id) {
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

      // Game Zone: 1 Billiards Table + 3 Foosball Tables
      for (const gt of MapData.GAME_TABLE_LIST) {
        const sprite = gt.kind === "billiards" ? S.billiardsTable : S.foosballTable;
        drawList.push({
          sortY: gt.cy + (gt.kind === "billiards" ? 26 : 18),
          draw: () => {
            ctx.drawImage(
              sprite,
              Math.round(gt.cx - sprite.width / 2),
              Math.round(gt.cy - sprite.height / 2)
            );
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

      // Tables + dynamic steaming coffee cups on top of occupied tables
      for (const table of MapData.TABLES) {
        const sides = ["tl", "tr", "bl", "br"];
        const activeCups = [];
        for (const side of sides) {
          const seatId = `${table.id}_${side}`;
          if (seatOccupant.has(seatId)) {
            activeCups.push(MapData.SEATS[seatId]);
          }
        }
        drawList.push({
          sortY: table.cy + 10,
          draw: () => {
            ctx.drawImage(S.table, table.cx - 36, table.cy - 27);
            for (const seat of activeCups) {
              // Tiny open notebook next to cup + 1 coffee cup per seated studier
              ctx.drawImage(S.notebook, Math.round(seat.cup_x - 11), Math.round(seat.cup_y - 5));
              ctx.drawImage(S.coffeeCup, Math.round(seat.cup_x - 2), Math.round(seat.cup_y - 7));
            }
          },
        });
      }

      // Players
      for (const p of allPlayers) {
        const sortY = p.is_studying && p.seat_id && MapData.SEATS[p.seat_id]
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

      // 6. Floating pixel-friendly nickname badges & game table live counters
      for (const gt of MapData.GAME_TABLE_LIST) {
        const count = (gameCounts && gameCounts.get(gt.game_id)) || 0;
        this._drawGameTableBadge(ctx, gt, count);
      }

      for (const p of allPlayers) {
        this._drawNicknameTag(ctx, p, localPlayer && p.client_id === localPlayer.client_id, timeSec);
      }

      ctx.restore();
    }

    _drawGameTableBadge(ctx, gt, count) {
      const text = count >= 4 ? `${gt.label} • Dolu (4/4)` : `${gt.label} • ${count}/4`;
      ctx.save();
      ctx.font = 'bold 8px "Courier New", monospace';
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";

      const textW = ctx.measureText(text).width;
      const boxW = Math.ceil(textW + 10);
      const boxH = 13;
      const bx = Math.round(gt.cx - boxW / 2);
      const by = Math.round(gt.cy + (gt.kind === "billiards" ? 50 : 42));

      ctx.fillStyle = count >= 4 ? "rgba(72, 24, 24, 0.88)" : "rgba(21, 34, 30, 0.86)";
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = count >= 4 ? "#e06c64" : count > 0 ? "#4ce0a8" : "rgba(255, 255, 255, 0.3)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

      ctx.fillStyle = count >= 4 ? "#ffd6d3" : "#dffcf0";
      ctx.fillText(text, gt.cx, by + boxH / 2 + 0.5);
      ctx.restore();
    }

    _drawPlayerSprite(ctx, p, timeSec) {
      const pack = Sprites.SHEET.avatars[p.avatar_type] || Sprites.SHEET.avatars.female;
      const dirPack = pack[p.dir] || pack.down;
      let sprite;

      if (p.is_studying) {
        const sitIdx = Math.floor(timeSec * 1.4) % 2;
        sprite = dirPack.sit[sitIdx];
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
      const extraLeft = p.is_studying ? 10 : 0;
      const padX = 5;
      const boxW = Math.ceil(textW + extraLeft + padX * 2);
      const boxH = 13;
      const bx = Math.round(p.x - boxW / 2);
      const by = Math.round(p.y - 40);

      // Cozy semi-opaque badge
      ctx.fillStyle = isSelf ? "rgba(38, 25, 19, 0.88)" : "rgba(25, 22, 24, 0.80)";
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = isSelf ? "#f4a24c" : p.is_studying ? "#5ad17a" : "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

      if (p.is_studying) {
        // Pulsing green active study dot + tiny coffee/book glint
        const pulse = 0.7 + 0.3 * Math.sin(timeSec * 4);
        ctx.fillStyle = `rgba(76, 224, 122, ${pulse.toFixed(2)})`;
        ctx.fillRect(bx + 4, by + 4, 4, 4);
        ctx.fillStyle = "#f7d494";
        ctx.fillRect(bx + 9, by + 5, 2, 3);
      }

      ctx.fillStyle = isSelf ? "#ffe8c2" : "#f5f2ed";
      ctx.fillText(label, bx + padX + extraLeft, by + boxH / 2 + 0.5);
      ctx.restore();
    }
  }

  window.EkolRenderer = EkolRenderer;
})();
