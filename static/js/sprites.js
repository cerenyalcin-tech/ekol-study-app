/* Procedural 16-bit SNES/Stardew-inspired Pixel-Art Sprite Sheet Factory */

(() => {
  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    return { canvas: c, ctx };
  }

  function px(ctx, x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  // Character palettes (warm dark-brown/navy outlines, rich shading, no harsh neon)
  const AVATAR_STYLES = {
    female: {
      outline: "#2c1e24",
      skin: "#f3c6a5",
      skinShade: "#dc9f7a",
      hairDark: "#6a2e22",
      hair: "#8f422e",
      hairLight: "#b86244",
      hairClip: "#f2b84b",
      topDark: "#cfc2b2",
      top: "#efe6d8",
      topLight: "#fcf8f2",
      collar: "#8b3343",
      bottomDark: "#5e1f2d",
      bottom: "#863042",
      shoes: "#3a2824",
      blush: "#e58c82",
      bagDark: "#273750",
      bag: "#3c5478",
      bagLight: "#5876a3",
      bagStrap: "#d8a448",
    },
    male: {
      outline: "#1f242c",
      skin: "#eec09c",
      skinShade: "#d4986f",
      hairDark: "#2b201c",
      hair: "#45332b",
      hairLight: "#654d40",
      hairClip: "#45332b",
      topDark: "#214b3e",
      top: "#2f6b57",
      topLight: "#458a72",
      collar: "#dfcfb5",
      bottomDark: "#263042",
      bottom: "#35445c",
      shoes: "#282220",
      blush: "#df8a7c",
      bagDark: "#2d323b",
      bag: "#494f5c",
      bagLight: "#697182",
      bagStrap: "#c88642",
    },
    nonbinary: {
      outline: "#241f30",
      skin: "#f0c7ab",
      skinShade: "#d69e7d",
      hairDark: "#4b4166",
      hair: "#6d608e",
      hairLight: "#988ab8",
      hairClip: "#6d608e",
      topDark: "#9c6b21",
      top: "#d49635",
      topLight: "#edc05c",
      collar: "#b87a24",
      bottomDark: "#22343c",
      bottom: "#334d59",
      shoes: "#33262c",
      blush: "#df8f8d",
      bagDark: "#1d4945",
      bag: "#2f6e68",
      bagLight: "#49948c",
      bagStrap: "#df9d46",
    },
  };

  function normalizeAccessoryKey(hasRibbon, hasTie, legacyAccessory = "none") {
    let ribbon = Boolean(hasRibbon);
    let tie = Boolean(hasTie);
    if (!ribbon && !tie && legacyAccessory) {
      const s = String(legacyAccessory).toLowerCase();
      if (s.includes("ribbon") || s.includes("kurdele")) ribbon = true;
      if (s.includes("tie") || s.includes("kravat")) tie = true;
      if (s === "both") {
        ribbon = true;
        tie = true;
      }
    }
    if (ribbon && tie) return "ribbon,tie";
    if (ribbon) return "ribbon";
    if (tie) return "tie";
    return "none";
  }

  function drawAccessory(ctx, accessory, dir, yOff) {
    const acc = String(accessory || "none").toLowerCase();
    const showRibbon = acc.includes("ribbon") || acc.includes("kurdele") || acc === "both";
    const showTie = acc.includes("tie") || acc.includes("kravat") || acc === "both";

    if (showRibbon) {
      // Cute pixel bow/ribbon on the head (available for all 3 characters)
      if (dir === "down") {
        px(ctx, 13, 1 + yOff, 6, 3, "#781d34");
        px(ctx, 13, 2 + yOff, 2, 2, "#e84c70");
        px(ctx, 17, 2 + yOff, 2, 2, "#e84c70");
        px(ctx, 15, 2 + yOff, 2, 2, "#ff8aa5");
      } else if (dir === "up") {
        px(ctx, 9, 1 + yOff, 6, 3, "#781d34");
        px(ctx, 9, 2 + yOff, 2, 2, "#e84c70");
        px(ctx, 13, 2 + yOff, 2, 2, "#e84c70");
        px(ctx, 11, 2 + yOff, 2, 2, "#ff8aa5");
      } else if (dir === "left") {
        px(ctx, 11, 1 + yOff, 5, 3, "#781d34");
        px(ctx, 11, 2 + yOff, 2, 2, "#e84c70");
        px(ctx, 14, 2 + yOff, 2, 2, "#ff8aa5");
      } else {
        px(ctx, 8, 1 + yOff, 5, 3, "#781d34");
        px(ctx, 11, 2 + yOff, 2, 2, "#e84c70");
        px(ctx, 8, 2 + yOff, 2, 2, "#ff8aa5");
      }
    }
    if (showTie) {
      // Crisp pixel tie on chest (available for all 3 characters, combinable with ribbon)
      if (dir === "down") {
        px(ctx, 9, 14 + yOff, 6, 2, "#f4efe6");
        px(ctx, 11, 15 + yOff, 2, 5, "#9c2230");
        px(ctx, 11, 15 + yOff, 2, 2, "#e04656");
        px(ctx, 11, 17 + yOff, 2, 3, "#c43040");
        px(ctx, 11, 20 + yOff, 2, 1, "#781622");
      } else if (dir === "left") {
        px(ctx, 7, 15 + yOff, 2, 2, "#f4efe6");
        px(ctx, 7, 16 + yOff, 2, 4, "#c43040");
      } else if (dir === "right") {
        px(ctx, 15, 15 + yOff, 2, 2, "#f4efe6");
        px(ctx, 15, 16 + yOff, 2, 4, "#c43040");
      } else {
        px(ctx, 9, 14 + yOff, 6, 1, "#f4efe6");
      }
    }
  }

  function drawCharacterFrame(avatarType, dir, mode, frameIdx, accessory = "none") {
    const { canvas, ctx } = makeCanvas(24, 32);
    const p = AVATAR_STYLES[avatarType] || AVATAR_STYLES.female;
    const isSit = mode === "sit";
    const step = mode === "walk" ? frameIdx : 0; // 0=idle, 1=left, 2=right
    const bobY = mode === "walk" && step !== 0 ? -1 : isSit && frameIdx === 1 ? 1 : 0;
    const yOff = (isSit ? 3 : 0) + bobY;

    // Soft ground shadow for standing characters
    if (!isSit) {
      px(ctx, 6, 29, 12, 2, "rgba(28, 20, 18, 0.28)");
      px(ctx, 7, 28, 10, 1, "rgba(28, 20, 18, 0.16)");
    }

    // Legs & Shoes
    if (isSit) {
      // Seated tucked legs
      if (dir === "down" || dir === "up") {
        px(ctx, 7, 22 + bobY, 10, 5, p.outline);
        px(ctx, 8, 23 + bobY, 4, 3, p.bottom);
        px(ctx, 12, 23 + bobY, 4, 3, p.bottomDark);
        px(ctx, 8, 26 + bobY, 3, 2, p.shoes);
        px(ctx, 13, 26 + bobY, 3, 2, p.shoes);
      } else if (dir === "left") {
        px(ctx, 6, 23 + bobY, 9, 4, p.outline);
        px(ctx, 7, 24 + bobY, 7, 2, p.bottom);
        px(ctx, 6, 26 + bobY, 4, 2, p.shoes);
      } else {
        px(ctx, 9, 23 + bobY, 9, 4, p.outline);
        px(ctx, 10, 24 + bobY, 7, 2, p.bottom);
        px(ctx, 14, 26 + bobY, 4, 2, p.shoes);
      }
    } else {
      const lShift = step === 1 ? -1 : step === 2 ? 1 : 0;
      const rShift = step === 2 ? -1 : step === 1 ? 1 : 0;

      if (dir === "down" || dir === "up") {
        // Left leg
        px(ctx, 7, 22, 4, 6 + (step === 1 ? -1 : 0), p.outline);
        px(ctx, 8, 22, 2, 4, p.bottom);
        px(ctx, 8, 26 + (step === 1 ? -1 : 0), 2, 2, p.shoes);
        // Right leg
        px(ctx, 13, 22, 4, 6 + (step === 2 ? -1 : 0), p.outline);
        px(ctx, 14, 22, 2, 4, p.bottomDark);
        px(ctx, 14, 26 + (step === 2 ? -1 : 0), 2, 2, p.shoes);
      } else {
        // Side stride
        const lx = 9 + lShift * 2;
        const rx = 11 + rShift * 2;
        px(ctx, lx, 22, 4, 6, p.outline);
        px(ctx, lx + 1, 22, 2, 4, p.bottomDark);
        px(ctx, lx + 1, 26, 2, 2, p.shoes);

        px(ctx, rx, 22, 4, 6, p.outline);
        px(ctx, rx + 1, 22, 2, 4, p.bottom);
        px(ctx, rx + 1, 26, 2, 2, p.shoes);
      }
    }

    // Torso / Outfit + Engineering Backpack
    if (dir === "down" || dir === "up") {
      // Backpack edges slightly peeking behind shoulders in front view
      if (dir === "down") {
        px(ctx, 5, 14 + yOff, 2, 6, p.bagDark);
        px(ctx, 17, 14 + yOff, 2, 6, p.bagDark);
      }

      px(ctx, 6, 14 + yOff, 12, 9, p.outline);
      px(ctx, 7, 15 + yOff, 10, 7, p.top);
      px(ctx, 8, 15 + yOff, 8, 2, p.topLight);
      px(ctx, 7, 20 + yOff, 10, 2, p.topDark);

      if (avatarType === "female") {
        // Skirt / pleated hem
        px(ctx, 6, 20 + yOff, 12, 3, p.outline);
        px(ctx, 7, 20 + yOff, 10, 2, p.bottom);
        px(ctx, 9, 20 + yOff, 2, 2, p.bottomDark);
        px(ctx, 13, 20 + yOff, 2, 2, p.bottomDark);
      } else if (avatarType === "nonbinary") {
        // Clean gender-neutral crewneck sweater trim (no default tie)
        px(ctx, 9, 15 + yOff, 6, 1, p.collar);
        px(ctx, 7, 19 + yOff, 10, 1, p.topDark);
      } else {
        // Hoodie pocket + drawstrings
        px(ctx, 9, 18 + yOff, 6, 3, p.topDark);
        px(ctx, 10, 15 + yOff, 1, 3, p.collar);
        px(ctx, 13, 15 + yOff, 1, 3, p.collar);
      }

      if (dir === "down") {
        // Backpack shoulder straps on front torso
        px(ctx, 7, 15 + yOff, 1, 5, p.bag);
        px(ctx, 16, 15 + yOff, 1, 5, p.bag);
        px(ctx, 7, 18 + yOff, 1, 1, p.bagStrap);
        px(ctx, 16, 18 + yOff, 1, 1, p.bagStrap);
      } else {
        // Full pixel-art backpack visible on back
        px(ctx, 7, 14 + yOff, 10, 8, p.outline);
        px(ctx, 8, 15 + yOff, 8, 6, p.bag);
        px(ctx, 9, 15 + yOff, 6, 2, p.bagLight);
        px(ctx, 8, 19 + yOff, 8, 2, p.bagDark);
        px(ctx, 11, 17 + yOff, 2, 1, p.bagStrap);
      }

      // Arms
      const armL = step === 1 ? 1 : step === 2 ? -1 : 0;
      const armR = step === 2 ? 1 : step === 1 ? -1 : 0;
      const sitArm = isSit ? -1 : 0;
      px(ctx, 4, 15 + yOff + armL + sitArm, 2, 6, p.outline);
      px(ctx, 5, 16 + yOff + armL + sitArm, 1, 4, p.topDark);
      px(ctx, 5, 20 + yOff + armL + sitArm, 1, 2, p.skin);

      px(ctx, 18, 15 + yOff + armR + sitArm, 2, 6, p.outline);
      px(ctx, 18, 16 + yOff + armR + sitArm, 1, 4, p.topDark);
      px(ctx, 18, 20 + yOff + armR + sitArm, 1, 2, p.skin);
    } else {
      // Side torso
      px(ctx, 7, 14 + yOff, 10, 9, p.outline);
      px(ctx, 8, 15 + yOff, 8, 7, p.top);
      px(ctx, 9, 15 + yOff, 6, 2, p.topLight);
      if (avatarType === "female") {
        px(ctx, 7, 20 + yOff, 10, 3, p.outline);
        px(ctx, 8, 20 + yOff, 8, 2, p.bottom);
      }
      // Side backpack protruding cleanly on back
      if (dir === "left") {
        px(ctx, 16, 14 + yOff, 4, 8, p.outline);
        px(ctx, 16, 15 + yOff, 3, 6, p.bag);
        px(ctx, 16, 15 + yOff, 2, 2, p.bagLight);
        px(ctx, 17, 18 + yOff, 1, 1, p.bagStrap);
        px(ctx, 12, 15 + yOff, 2, 4, p.bagDark);
      } else {
        px(ctx, 4, 14 + yOff, 4, 8, p.outline);
        px(ctx, 5, 15 + yOff, 3, 6, p.bag);
        px(ctx, 6, 15 + yOff, 2, 2, p.bagLight);
        px(ctx, 6, 18 + yOff, 1, 1, p.bagStrap);
        px(ctx, 10, 15 + yOff, 2, 4, p.bagDark);
      }
      // Side arm (pointing slightly forward when seated)
      const swing = isSit ? (dir === "right" ? 2 : -2) : step === 1 ? -1 : step === 2 ? 1 : 0;
      const armX = 10 + swing;
      px(ctx, armX, 16 + yOff, 3, 5, p.outline);
      px(ctx, armX + 1, 16 + yOff, 2, 3, p.topLight);
      px(ctx, armX + 1, 19 + yOff, 2, 2, p.skin);
    }

    // Head base
    px(ctx, 5, 3 + yOff, 14, 12, p.outline);
    px(ctx, 6, 4 + yOff, 12, 10, p.skin);
    px(ctx, 6, 12 + yOff, 12, 2, p.skinShade);

    // Hair & Face per direction
    if (dir === "down") {
      // Eyes & blush
      px(ctx, 8, 9 + yOff, 2, 3, p.outline);
      px(ctx, 14, 9 + yOff, 2, 3, p.outline);
      px(ctx, 8, 9 + yOff, 1, 1, "#ffffff");
      px(ctx, 14, 9 + yOff, 1, 1, "#ffffff");
      px(ctx, 7, 11 + yOff, 2, 1, p.blush);
      px(ctx, 15, 11 + yOff, 2, 1, p.blush);

      // Top hair crown
      px(ctx, 5, 2 + yOff, 14, 5, p.outline);
      px(ctx, 6, 3 + yOff, 12, 4, p.hair);
      px(ctx, 7, 3 + yOff, 9, 2, p.hairLight);

      if (avatarType === "female") {
        // Longer, fuller framing auburn hair reaching chest/shoulders
        px(ctx, 4, 5 + yOff, 3, 13, p.hairDark);
        px(ctx, 17, 5 + yOff, 3, 13, p.hairDark);
        px(ctx, 5, 6 + yOff, 2, 12, p.hair);
        px(ctx, 17, 6 + yOff, 2, 12, p.hair);
        px(ctx, 6, 6 + yOff, 2, 4, p.hairLight);
        px(ctx, 16, 6 + yOff, 2, 4, p.hairLight);
      } else if (avatarType === "male") {
        // Tousled bangs
        px(ctx, 8, 6 + yOff, 3, 2, p.hair);
        px(ctx, 12, 6 + yOff, 3, 2, p.hairDark);
        px(ctx, 6, 6 + yOff, 1, 3, p.hairDark);
        px(ctx, 17, 6 + yOff, 1, 3, p.hairDark);
      } else {
        // Clean gender-neutral textured medium-short hair
        px(ctx, 5, 6 + yOff, 2, 5, p.hair);
        px(ctx, 17, 6 + yOff, 2, 5, p.hairDark);
        px(ctx, 7, 6 + yOff, 4, 2, p.hairLight);
        px(ctx, 13, 6 + yOff, 3, 2, p.hair);
      }
    } else if (dir === "up") {
      // Back of head covered in shaded hair
      px(ctx, 5, 2 + yOff, 14, 12, p.outline);
      px(ctx, 6, 3 + yOff, 12, 10, p.hair);
      px(ctx, 7, 4 + yOff, 9, 3, p.hairLight);
      px(ctx, 6, 10 + yOff, 12, 3, p.hairDark);
      if (avatarType === "female") {
        // Long full flowing hair framing upper back & shoulders
        px(ctx, 5, 11 + yOff, 14, 7, p.hairDark);
        px(ctx, 6, 12 + yOff, 12, 5, p.hair);
        px(ctx, 8, 13 + yOff, 8, 3, p.hairLight);
        px(ctx, 7, 17 + yOff, 3, 2, p.hairDark);
        px(ctx, 14, 17 + yOff, 3, 2, p.hairDark);
      }
    } else if (dir === "left") {
      // Facing left
      px(ctx, 7, 9 + yOff, 2, 3, p.outline);
      px(ctx, 7, 9 + yOff, 1, 1, "#ffffff");
      px(ctx, 7, 11 + yOff, 2, 1, p.blush);

      px(ctx, 5, 2 + yOff, 14, 5, p.outline);
      px(ctx, 6, 3 + yOff, 12, 4, p.hair);
      px(ctx, 7, 3 + yOff, 7, 2, p.hairLight);
      px(ctx, 13, 6 + yOff, 5, 7, p.hairDark);
      if (avatarType === "female") {
        // Long fuller hair cascading down back/shoulder
        px(ctx, 13, 6 + yOff, 6, 12, p.hairDark);
        px(ctx, 14, 6 + yOff, 4, 11, p.hair);
        px(ctx, 15, 7 + yOff, 2, 7, p.hairLight);
      } else if (avatarType === "nonbinary") {
        px(ctx, 12, 6 + yOff, 6, 6, p.hair);
      }
    } else {
      // Facing right
      px(ctx, 15, 9 + yOff, 2, 3, p.outline);
      px(ctx, 16, 9 + yOff, 1, 1, "#ffffff");
      px(ctx, 15, 11 + yOff, 2, 1, p.blush);

      px(ctx, 5, 2 + yOff, 14, 5, p.outline);
      px(ctx, 6, 3 + yOff, 12, 4, p.hair);
      px(ctx, 10, 3 + yOff, 7, 2, p.hairLight);
      px(ctx, 6, 6 + yOff, 5, 7, p.hairDark);
      if (avatarType === "female") {
        // Long fuller hair cascading down back/shoulder
        px(ctx, 5, 6 + yOff, 6, 12, p.hairDark);
        px(ctx, 6, 6 + yOff, 4, 11, p.hair);
        px(ctx, 7, 7 + yOff, 2, 7, p.hairLight);
      } else if (avatarType === "nonbinary") {
        px(ctx, 6, 6 + yOff, 6, 6, p.hair);
      }
    }

    drawAccessory(ctx, accessory, dir, yOff);

    return canvas;
  }

  function buildFloorTile(variant = 0) {
    const { canvas, ctx } = makeCanvas(32, 32);
    // Warm cream/beige glossy ceramic grid tiles
    px(ctx, 0, 0, 32, 32, "#e8ddd0");
    px(ctx, 0, 0, 32, 1, "#cfc0ae");
    px(ctx, 0, 0, 1, 32, "#cfc0ae");
    px(ctx, 1, 1, 31, 1, "#f4ece2");
    px(ctx, 1, 1, 1, 31, "#f4ece2");
    if (variant === 1) {
      // Subtle glossy highlight streak
      px(ctx, 6, 6, 10, 2, "rgba(255, 252, 245, 0.45)");
      px(ctx, 8, 8, 6, 2, "rgba(255, 252, 245, 0.3)");
    } else if (variant === 2) {
      px(ctx, 18, 18, 8, 2, "rgba(220, 205, 188, 0.35)");
    }
    return canvas;
  }

  function buildBlueCanteenWallTile() {
    const { canvas, ctx } = makeCanvas(32, 32);
    // Distinctive light-blue geometric patterned wall behind EKOL canteen
    px(ctx, 0, 0, 32, 32, "#4aa4d6");
    px(ctx, 0, 0, 32, 2, "#6ec0eb");
    // Geometric diamond/lattice motif
    for (let ox = 0; ox < 32; ox += 16) {
      for (let oy = 0; oy < 32; oy += 16) {
        px(ctx, ox + 7, oy + 1, 2, 2, "#8cd2f5");
        px(ctx, ox + 5, oy + 3, 2, 2, "#8cd2f5");
        px(ctx, ox + 9, oy + 3, 2, 2, "#8cd2f5");
        px(ctx, ox + 3, oy + 5, 2, 2, "#7ec6ec");
        px(ctx, ox + 11, oy + 5, 2, 2, "#7ec6ec");
        px(ctx, ox + 1, oy + 7, 2, 2, "#7ec6ec");
        px(ctx, ox + 13, oy + 7, 2, 2, "#7ec6ec");
        px(ctx, ox + 3, oy + 9, 2, 2, "#3587b8");
        px(ctx, ox + 11, oy + 9, 2, 2, "#3587b8");
        px(ctx, ox + 5, oy + 11, 2, 2, "#3587b8");
        px(ctx, ox + 9, oy + 11, 2, 2, "#3587b8");
        px(ctx, ox + 7, oy + 13, 2, 2, "#3587b8");
        px(ctx, ox + 7, oy + 7, 2, 2, "#bce7fc");
      }
    }
    return canvas;
  }

  function buildOrangeWallTile() {
    const { canvas, ctx } = makeCanvas(32, 32);
    px(ctx, 0, 0, 32, 32, "#e4783a");
    px(ctx, 0, 0, 32, 2, "#f09459");
    px(ctx, 0, 30, 32, 2, "#c65c26");
    px(ctx, 31, 0, 1, 32, "rgba(150, 62, 22, 0.2)");
    return canvas;
  }

  function buildCreamWallTile() {
    const { canvas, ctx } = makeCanvas(32, 32);
    px(ctx, 0, 0, 32, 32, "#f1ebe2");
    px(ctx, 0, 0, 32, 2, "#faf6f0");
    px(ctx, 0, 29, 32, 3, "#d6cab9");
    return canvas;
  }

  function buildPillar(hasExtras = false) {
    // Tall 2.5D pillar: 64px wide x 104px tall (bottom 64x64 aligns with pillar base)
    const { canvas, ctx } = makeCanvas(64, 104);
    // Floor contact shadow
    px(ctx, 2, 98, 60, 6, "rgba(35, 22, 16, 0.22)");
    // Main column shaft
    px(ctx, 4, 2, 56, 98, "#8c3b19"); // outline
    px(ctx, 6, 4, 44, 94, "#eb7d3c"); // bright front face
    px(ctx, 6, 4, 8, 94, "#f69d5e");  // left sunlit highlight
    px(ctx, 50, 4, 8, 94, "#c85b25"); // right 2.5D shadow face
    // Base molding
    px(ctx, 4, 94, 56, 6, "#5e3322");
    px(ctx, 6, 95, 52, 3, "#8a5239");

    if (hasExtras) {
      // Price menu board mounted on front-left pillar (visible in EKOL photo)
      px(ctx, 18, 22, 28, 34, "#40312a");
      px(ctx, 20, 24, 24, 30, "#f5efe6");
      px(ctx, 22, 26, 20, 4, "#e4783a");
      for (let r = 0; r < 5; r++) {
        px(ctx, 22, 33 + r * 4, 13, 2, "#766960");
        px(ctx, 38, 33 + r * 4, 4, 2, "#c85b25");
      }
      // Small black wire snack rack leaning on lower front-left pillar
      px(ctx, 8, 62, 48, 32, "#242226");
      px(ctx, 10, 64, 44, 28, "#35333a");
      // Colorful snack bags on rack
      const bagColors = ["#e34f44", "#f0b63a", "#4fa568", "#488ad1", "#d96aa2"];
      for (let row = 0; row < 3; row++) {
        px(ctx, 10, 72 + row * 9, 44, 1, "#625e68");
        for (let col = 0; col < 5; col++) {
          px(ctx, 12 + col * 8, 65 + row * 9, 6, 6, bagColors[(row + col) % bagColors.length]);
          px(ctx, 13 + col * 8, 66 + row * 9, 2, 2, "rgba(255,255,255,0.45)");
        }
      }
    }
    return canvas;
  }

  function buildTable() {
    // Widened white cafeteria table (72x64) for crisp 2-facing-2 seating
    const { canvas, ctx } = makeCanvas(72, 64);
    // Floor shadow
    px(ctx, 5, 50, 62, 12, "rgba(35, 25, 20, 0.2)");
    // Central dark metal pedestal base
    px(ctx, 25, 50, 22, 6, "#2c313b");
    px(ctx, 32, 41, 8, 11, "#3f4654");
    px(ctx, 34, 41, 2, 11, "#626d80");

    // Table top outline & beveled edge
    px(ctx, 2, 4, 68, 42, "#4b4a4f");
    px(ctx, 3, 39, 66, 6, "#cbc5bc"); // front thickness bevel
    px(ctx, 3, 5, 66, 34, "#f7f4ef");  // crisp white surface
    px(ctx, 5, 7, 62, 3, "#ffffff");   // top highlight
    px(ctx, 5, 36, 62, 2, "#e8e2d9");  // subtle front shading
    return canvas;
  }

  function buildChair(side) {
    // Dark navy/black metal-framed cafeteria chair (28x30)
    const { canvas, ctx } = makeCanvas(28, 30);
    const chrome = "#b4bec9";
    const chromeDark = "#6d7785";
    const navy = "#2a3548";
    const navyLight = "#3d4d66";
    const outline = "#1a1f28";

    px(ctx, 4, 22, 20, 6, "rgba(25, 20, 18, 0.18)");

    if (side === "n") {
      // North chair (facing down toward table): tall backrest at back
      px(ctx, 6, 18, 2, 8, chromeDark);
      px(ctx, 20, 18, 2, 8, chromeDark);
      px(ctx, 5, 13, 18, 9, outline);
      px(ctx, 6, 14, 16, 7, navy);
      px(ctx, 7, 14, 14, 2, navyLight);
      // Backrest on top
      px(ctx, 5, 2, 18, 10, outline);
      px(ctx, 6, 3, 16, 8, navy);
      px(ctx, 7, 4, 14, 2, navyLight);
      px(ctx, 6, 10, 2, 4, chrome);
      px(ctx, 20, 10, 2, 4, chrome);
    } else if (side === "s") {
      // South chair (facing up toward table): backrest closer to camera
      px(ctx, 6, 19, 2, 8, chromeDark);
      px(ctx, 20, 19, 2, 8, chromeDark);
      px(ctx, 5, 6, 18, 10, outline);
      px(ctx, 6, 7, 16, 8, navy);
      // Backrest facing player
      px(ctx, 5, 13, 18, 9, outline);
      px(ctx, 6, 14, 16, 7, navy);
      px(ctx, 7, 14, 14, 2, navyLight);
      px(ctx, 6, 20, 2, 6, chrome);
      px(ctx, 20, 20, 2, 6, chrome);
    } else if (side === "w") {
      // West chair (facing right)
      px(ctx, 7, 20, 2, 7, chromeDark);
      px(ctx, 19, 20, 2, 7, chromeDark);
      px(ctx, 7, 13, 15, 8, outline);
      px(ctx, 8, 14, 13, 6, navy);
      px(ctx, 9, 14, 10, 2, navyLight);
      // Backrest on left
      px(ctx, 4, 4, 6, 16, outline);
      px(ctx, 5, 5, 4, 14, navyLight);
      px(ctx, 6, 18, 2, 7, chrome);
    } else {
      // East chair (facing left)
      px(ctx, 7, 20, 2, 7, chromeDark);
      px(ctx, 19, 20, 2, 7, chromeDark);
      px(ctx, 6, 13, 15, 8, outline);
      px(ctx, 7, 14, 13, 6, navy);
      px(ctx, 8, 14, 10, 2, navyLight);
      // Backrest on right
      px(ctx, 18, 4, 6, 16, outline);
      px(ctx, 19, 5, 4, 14, navyLight);
      px(ctx, 20, 18, 2, 7, chrome);
    }
    return canvas;
  }

  function buildCoffeeCup() {
    // 14x14 crisp pixel-art coffee cup on saucer
    const { canvas, ctx } = makeCanvas(14, 14);
    px(ctx, 1, 9, 12, 4, "rgba(40, 28, 22, 0.25)");
    px(ctx, 1, 8, 12, 4, "#3b2c26"); // saucer outline
    px(ctx, 2, 9, 10, 2, "#ece5da"); // saucer
    px(ctx, 3, 2, 8, 8, "#3b2c26");  // cup outline
    px(ctx, 11, 4, 2, 4, "#3b2c26"); // handle
    px(ctx, 11, 5, 1, 2, "#fbf7f0");
    px(ctx, 4, 3, 6, 6, "#fbf7f0");  // cup body
    px(ctx, 4, 7, 6, 2, "#d8cec0");  // cup shade
    px(ctx, 4, 3, 6, 2, "#512c1b");  // rich espresso
    px(ctx, 5, 3, 2, 1, "#8d583a");  // crema glint
    return canvas;
  }

  function buildNotebook() {
    const { canvas, ctx } = makeCanvas(12, 10);
    px(ctx, 0, 1, 11, 8, "#3c3430");
    px(ctx, 1, 2, 4, 6, "#faf6ee");
    px(ctx, 6, 2, 4, 6, "#f0e8da");
    px(ctx, 5, 2, 1, 6, "#b7aa98");
    px(ctx, 2, 3, 2, 1, "#7b8ca3");
    px(ctx, 2, 5, 2, 1, "#7b8ca3");
    px(ctx, 7, 4, 2, 1, "#c76c44");
    return canvas;
  }

  function buildFreezer() {
    // Bright red Algida-style ice-cream chest freezer (76x54)
    const { canvas, ctx } = makeCanvas(76, 54);
    px(ctx, 2, 48, 72, 6, "rgba(25, 15, 12, 0.25)");
    px(ctx, 2, 4, 72, 44, "#38181a");
    // Top white sliding glass lid
    px(ctx, 4, 6, 68, 18, "#f2f5f8");
    px(ctx, 6, 8, 30, 13, "#d3e6f2");
    px(ctx, 39, 8, 31, 13, "#c4dcea");
    px(ctx, 8, 10, 12, 2, "#ffffff");
    px(ctx, 41, 10, 12, 2, "#ffffff");
    // Bright red cabinet body
    px(ctx, 4, 24, 68, 22, "#d81f2a");
    px(ctx, 4, 24, 68, 3, "#f24852");
    px(ctx, 4, 42, 68, 4, "#a1141c");
    // Algida-style white heart badge
    px(ctx, 32, 28, 12, 9, "#ffffff");
    px(ctx, 33, 29, 4, 3, "#d81f2a");
    px(ctx, 39, 29, 4, 3, "#d81f2a");
    px(ctx, 34, 32, 8, 2, "#d81f2a");
    px(ctx, 36, 34, 4, 2, "#d81f2a");
    // Decorative yellow/cream cone stripe
    px(ctx, 12, 31, 12, 6, "#f7c443");
    px(ctx, 52, 31, 12, 6, "#f7c443");
    // Wheels
    px(ctx, 8, 47, 5, 3, "#242224");
    px(ctx, 63, 47, 5, 3, "#242224");
    return canvas;
  }

  function buildFridge(variant) {
    // Horizontal illuminated yellow or blue beverage fridge along bottom wall (84x54)
    const { canvas, ctx } = makeCanvas(84, 54);
    const isYellow = variant === "yellow";
    const frameDark = isYellow ? "#996810" : "#12346b";
    const frame = isYellow ? "#e8ae25" : "#1f59b5";
    const frameLight = isYellow ? "#fad14b" : "#4082e0";

    px(ctx, 2, 0, 80, 5, "rgba(20, 20, 26, 0.16)");
    px(ctx, 2, 4, 80, 48, "#1c222e");
    px(ctx, 4, 6, 76, 44, frame);
    px(ctx, 4, 6, 76, 4, frameLight);
    px(ctx, 4, 46, 76, 4, frameDark);

    // Double glowing glass doors stocked with pixel soda/juice bottles
    const doors = [9, 44];
    const bottleColors = ["#e23e3e", "#f4a62a", "#3fa35b", "#2a7de0", "#8e4ec6", "#f26b38"];
    for (let d = 0; d < doors.length; d++) {
      const dx = doors[d];
      px(ctx, dx, 11, 31, 33, "#dcf4ff");
      px(ctx, dx + 2, 13, 27, 29, "#b5e0f5");
      for (let row = 0; row < 3; row++) {
        const sy = 20 + row * 9;
        px(ctx, dx + 2, sy, 27, 1, "#527894");
        for (let b = 0; b < 5; b++) {
          const col = bottleColors[(row * 3 + b + d * 2) % bottleColors.length];
          px(ctx, dx + 4 + b * 5, sy - 6, 3, 6, col);
          px(ctx, dx + 4 + b * 5, sy - 6, 1, 2, "#ffffff");
        }
      }
      px(ctx, dx + 3, 13, 4, 27, "rgba(255, 255, 255, 0.35)");
    }
    return canvas;
  }

  function buildSnackShelves(variant = 0) {
    // Stocked multi-tier snack shelves (kek, kraker, cips, bisküvi) (74x110)
    const { canvas, ctx } = makeCanvas(74, 110);
    px(ctx, 0, 1, 72, 108, "#4b382e");
    px(ctx, 2, 3, 68, 104, "#e9dfd1");
    const palettes = [
      ["#d84338", "#f0b237", "#48985d", "#3c7dc9", "#d6689b", "#e87838"],
      ["#3c7dc9", "#e87838", "#f0b237", "#9b59b6", "#d84338", "#48985d"],
      ["#48985d", "#d6689b", "#3c7dc9", "#e87838", "#f0b237", "#d84338"],
    ];
    const colors = palettes[variant % palettes.length];
    for (let shelf = 0; shelf < 4; shelf++) {
      const y = 24 + shelf * 25;
      px(ctx, 2, y, 68, 4, "#b8a794");
      for (let item = 0; item < 6; item++) {
        const c = colors[(shelf * 2 + item) % colors.length];
        px(ctx, 5 + item * 10, y - 16, 8, 15, "#322622");
        px(ctx, 6 + item * 10, y - 15, 6, 13, c);
        px(ctx, 7 + item * 10, y - 13, 3, 3, "rgba(255,255,255,0.55)");
        px(ctx, 7 + item * 10, y - 7, 4, 2, "rgba(32,20,16,0.35)");
      }
    }
    return canvas;
  }

  function buildCanteenCounter() {
    // Horizontal bottom-wall cashier counter (300x38) facing North into the hall
    const { canvas, ctx } = makeCanvas(300, 38);
    px(ctx, 0, 0, 300, 38, "#372c28");
    // Front wooden face + clean stainless counter surface
    px(ctx, 2, 2, 296, 12, "#a8764a");
    px(ctx, 2, 10, 296, 26, "#e8e3dc");
    px(ctx, 4, 12, 292, 3, "#ffffff");

    // Glass pastry display (simit, börek, poğaça trays) on left half
    px(ctx, 12, 4, 114, 28, "#2d404e");
    px(ctx, 15, 6, 108, 24, "#cce7f5");
    px(ctx, 18, 9, 48, 18, "#d9cfc2");
    px(ctx, 72, 9, 48, 18, "#d9cfc2");
    for (let i = 0; i < 4; i++) {
      px(ctx, 21 + i * 11, 13, 7, 7, "#c97a2c");
      px(ctx, 23 + i * 11, 15, 3, 3, "#d9cfc2");
      px(ctx, 75 + i * 11, 12, 8, 10, "#dca048");
      px(ctx, 77 + i * 11, 14, 4, 4, "#f2c872");
    }
    px(ctx, 20, 6, 12, 24, "rgba(255,255,255,0.4)");

    // Stainless tea urn (çay kazanı) in middle
    px(ctx, 142, 6, 36, 26, "#495360");
    px(ctx, 144, 8, 32, 22, "#aeb8c4");
    px(ctx, 147, 10, 14, 18, "#d6dfe8");
    px(ctx, 164, 12, 9, 12, "#87929e");

    // Two POS / cash registers on right half (1 for each male cashier)
    for (const rx of [196, 250]) {
      px(ctx, rx, 8, 34, 22, "#2c313b");
      px(ctx, rx + 4, 11, 26, 12, "#4e9cd1");
      px(ctx, rx + 6, 13, 22, 8, "#87cefa");
    }
    return canvas;
  }

  function buildTurkishFlag() {
    const { canvas, ctx } = makeCanvas(28, 20);
    px(ctx, 0, 0, 28, 20, "#5c1414");
    px(ctx, 1, 1, 26, 18, "#e01b24");
    // Crescent
    px(ctx, 7, 5, 6, 10, "#ffffff");
    px(ctx, 9, 6, 5, 8, "#e01b24");
    // Star
    px(ctx, 16, 8, 4, 4, "#ffffff");
    px(ctx, 17, 7, 2, 6, "#ffffff");
    px(ctx, 15, 9, 6, 2, "#ffffff");
    return canvas;
  }

  function buildWallTV() {
    const { canvas, ctx } = makeCanvas(44, 30);
    px(ctx, 0, 0, 44, 28, "#1c1f26");
    px(ctx, 2, 2, 40, 22, "#2a4663");
    px(ctx, 4, 4, 36, 18, "#416c96");
    // Subtle campus news ticker bar
    px(ctx, 4, 18, 36, 4, "#e4783a");
    px(ctx, 6, 6, 14, 6, "#6ea1cf");
    px(ctx, 18, 28, 8, 2, "#2b2e36");
    return canvas;
  }

  function buildFireBox() {
    const { canvas, ctx } = makeCanvas(26, 30);
    px(ctx, 0, 0, 26, 30, "#5e1518");
    px(ctx, 2, 2, 22, 26, "#cf232a");
    px(ctx, 4, 4, 18, 20, "#ef4148");
    px(ctx, 7, 7, 12, 14, "#381214");
    px(ctx, 8, 8, 10, 12, "#f2c6b8");
    px(ctx, 10, 10, 6, 9, "#cf232a");
    return canvas;
  }

  function buildExitSign() {
    const { canvas, ctx } = makeCanvas(36, 16);
    px(ctx, 0, 0, 36, 16, "#164026");
    px(ctx, 2, 2, 32, 12, "#289c54");
    // Pixel running figure + door arrow
    px(ctx, 5, 4, 8, 8, "#ffffff");
    px(ctx, 16, 5, 3, 2, "#ffffff");
    px(ctx, 15, 7, 6, 3, "#ffffff");
    px(ctx, 17, 10, 2, 3, "#ffffff");
    px(ctx, 21, 10, 2, 3, "#ffffff");
    px(ctx, 26, 6, 5, 4, "#ffffff");
    px(ctx, 29, 5, 2, 6, "#ffffff");
    return canvas;
  }

  function buildWaterCooler() {
    const { canvas, ctx } = makeCanvas(34, 48);
    px(ctx, 4, 42, 26, 5, "rgba(25,20,18,0.2)");
    // Blue 19L damacana jug
    px(ctx, 9, 2, 16, 16, "#2c5f8a");
    px(ctx, 11, 4, 12, 13, "#6ebae8");
    px(ctx, 13, 5, 3, 9, "#bde6fc");
    // White dispenser body
    px(ctx, 6, 17, 22, 26, "#4d525c");
    px(ctx, 8, 19, 18, 22, "#f4f1ea");
    px(ctx, 10, 22, 14, 7, "#cfd7de");
    px(ctx, 12, 24, 3, 3, "#3b82d6");
    px(ctx, 19, 24, 3, 3, "#d94338");
    return canvas;
  }

  function buildWCDoor() {
    // 48x70 decorative WC door with crisp pixel 'WC' sign plaque
    const { canvas, ctx } = makeCanvas(48, 70);
    // WC sign plaque above door
    px(ctx, 11, 2, 26, 14, "#2b323d");
    px(ctx, 13, 4, 22, 10, "#f5efe4");
    // Pixel 'W'
    px(ctx, 15, 6, 1, 6, "#243447");
    px(ctx, 17, 9, 1, 3, "#243447");
    px(ctx, 19, 6, 1, 6, "#243447");
    px(ctx, 16, 11, 3, 1, "#243447");
    // Pixel 'C'
    px(ctx, 23, 6, 4, 1, "#243447");
    px(ctx, 23, 7, 1, 4, "#243447");
    px(ctx, 23, 11, 4, 1, "#243447");
    // Small gender-neutral person icons
    px(ctx, 30, 6, 2, 2, "#243447");
    px(ctx, 29, 9, 4, 3, "#243447");

    // Door frame & wooden door leaf
    px(ctx, 4, 18, 40, 52, "#4a433e");
    px(ctx, 7, 21, 34, 49, "#d4c8b8");
    px(ctx, 10, 24, 28, 18, "#c2b4a2");
    px(ctx, 10, 45, 28, 20, "#c2b4a2");
    // Frosted transom strip & metal handle
    px(ctx, 12, 26, 24, 6, "#d9edf7");
    px(ctx, 33, 42, 4, 6, "#8c96a3");
    return canvas;
  }

  function buildGlassExitNorth() {
    // 96x78 North double glass exit door
    const { canvas, ctx } = makeCanvas(96, 78);
    px(ctx, 2, 16, 92, 62, "#47525c");
    // Left glass door leaf
    px(ctx, 6, 20, 40, 56, "#bae6fa");
    px(ctx, 9, 23, 12, 50, "#e2f6ff");
    px(ctx, 6, 48, 40, 4, "#606c78");
    px(ctx, 36, 43, 4, 14, "#d8c39b");
    // Right glass door leaf
    px(ctx, 50, 20, 40, 56, "#bae6fa");
    px(ctx, 53, 23, 12, 50, "#e2f6ff");
    px(ctx, 50, 48, 40, 4, "#606c78");
    px(ctx, 56, 43, 4, 14, "#d8c39b");
    return canvas;
  }

  function buildGlassExitSouth() {
    // 96x26 South opposite wall double glass exit door
    const { canvas, ctx } = makeCanvas(96, 26);
    px(ctx, 0, 0, 96, 26, "#47525c");
    px(ctx, 4, 3, 42, 18, "#bae6fa");
    px(ctx, 8, 5, 16, 12, "#e5f8ff");
    px(ctx, 50, 3, 42, 18, "#bae6fa");
    px(ctx, 54, 5, 16, 12, "#e5f8ff");
    px(ctx, 38, 2, 5, 6, "#d8c39b");
    px(ctx, 53, 2, 5, 6, "#d8c39b");
    return canvas;
  }

  function buildFoodWindow() {
    // 72x56 warm lit kitchen order pass-through window behind red freezer
    const { canvas, ctx } = makeCanvas(72, 56);
    px(ctx, 2, 2, 68, 52, "#352c28");
    // Warm lit kitchen interior
    px(ctx, 6, 6, 60, 40, "#f5d7a1");
    px(ctx, 6, 6, 60, 12, "#e8be76");
    // Kitchen hanging menu/utensils backdrop
    px(ctx, 12, 10, 16, 10, "#4e392d");
    px(ctx, 14, 12, 12, 6, "#f7efe2");
    px(ctx, 46, 10, 14, 14, "#c89668");
    // Stainless steel pass-through sill & serving tray
    px(ctx, 4, 42, 64, 10, "#cfd7e0");
    px(ctx, 6, 44, 60, 4, "#eef4fa");
    px(ctx, 36, 41, 16, 4, "#4b5563");
    px(ctx, 39, 39, 4, 3, "#e89838");
    px(ctx, 45, 39, 4, 3, "#d95b43");
    return canvas;
  }

  function buildStaffNPC(kind, frameIdx) {
    // 24x32 stationary 16-bit canteen worker (abla with black headscarf, 2 abi behind counter)
    const { canvas, ctx } = makeCanvas(24, 32);
    const bob = frameIdx === 1 ? 1 : 0;

    if (kind === "abla") {
      // Stationary canteen worker wearing black headscarf (siyah başörtü)
      px(ctx, 6, 14 + bob, 12, 11, "#261b1d");
      px(ctx, 7, 15 + bob, 10, 9, "#7d2838"); // maroon tunic/apron
      px(ctx, 9, 17 + bob, 6, 6, "#f2ede4"); // clean apron bib
      // Arms holding tray / resting at sill
      px(ctx, 17, 16 + bob, 3, 5, "#261b1d");
      px(ctx, 18, 17 + bob, 2, 3, "#7d2838");
      px(ctx, 18, 20 + bob, 2, 2, "#eec09c");
      // Head + black headscarf (siyah başörtü)
      px(ctx, 5, 2 + bob, 14, 14, "#141418"); // black headscarf outline & wrap
      px(ctx, 6, 3 + bob, 12, 12, "#22232b"); // dark charcoal highlight on headscarf
      px(ctx, 7, 11 + bob, 10, 4, "#181920"); // draped scarf over shoulders
      // Face facing right/front
      px(ctx, 9, 5 + bob, 9, 8, "#eec09c");
      px(ctx, 14, 8 + bob, 2, 2, "#221a17");
      px(ctx, 12, 10 + bob, 2, 1, "#df8a7c");
      return canvas;
    }

    // Male canteen workers (abi1 / abi2) behind bottom counter facing UP toward customers
    const shirt = kind === "abi1" ? "#365f8d" : "#2f6b57";
    const shirtLight = kind === "abi1" ? "#4e7db0" : "#448a72";
    const hairDark = kind === "abi1" ? "#261c18" : "#44413f";
    const hair = kind === "abi1" ? "#3d2e27" : "#676360";
    const hairLight = kind === "abi1" ? "#574339" : "#88837f";

    px(ctx, 6, 28, 12, 3, "rgba(25, 20, 18, 0.25)");
    px(ctx, 7, 22, 10, 7, "#242933");
    px(ctx, 8, 22, 4, 5, "#323b4a");
    px(ctx, 12, 22, 4, 5, "#28303d");

    // Torso (back of shirt + white apron shoulder straps/waist tie)
    px(ctx, 6, 14 + bob, 12, 10, "#1f242c");
    px(ctx, 7, 15 + bob, 10, 8, shirt);
    px(ctx, 8, 15 + bob, 8, 2, shirtLight);
    px(ctx, 8, 15 + bob, 2, 5, "#f5f1ea");
    px(ctx, 14, 15 + bob, 2, 5, "#f5f1ea");
    px(ctx, 7, 19 + bob, 10, 2, "#e8e2d8"); // apron back tie

    // Arms reaching forward toward the cashier counter
    px(ctx, 4, 14 + bob, 2, 6, "#1f242c");
    px(ctx, 5, 14 + bob, 1, 4, shirt);
    px(ctx, 18, 14 + bob, 2, 6, "#1f242c");
    px(ctx, 18, 14 + bob, 1, 4, shirt);

    // Back of head facing UP (covered in shaded hair + ear glints)
    px(ctx, 5, 3 + bob, 14, 12, "#1f242c");
    px(ctx, 6, 4 + bob, 12, 10, hair);
    px(ctx, 7, 4 + bob, 9, 3, hairLight);
    px(ctx, 6, 10 + bob, 12, 4, hairDark);
    px(ctx, 5, 7 + bob, 1, 3, "#eec09c");
    px(ctx, 18, 7 + bob, 1, 3, "#eec09c");
    return canvas;
  }

  function buildCoffeeMachine(variant = 0, pourFrame = 0) {
    // 60x54 detailed 16-bit commercial espresso / coffee machine with continuous pouring stream
    const { canvas, ctx } = makeCanvas(60, 54);
    const body = variant === 0 ? "#38414d" : "#4a332d";
    const bodyLight = variant === 0 ? "#556170" : "#6b4c43";
    const accent = variant === 0 ? "#c96234" : "#3a849c";

    // Counter shadow & stainless chassis
    px(ctx, 3, 47, 54, 6, "rgba(25, 18, 15, 0.25)");
    px(ctx, 3, 4, 54, 45, "#23252b");
    px(ctx, 5, 6, 50, 41, "#b8c2cc");
    px(ctx, 7, 8, 46, 37, body);
    px(ctx, 7, 8, 46, 4, bodyLight);

    // Top cup-warmer rail & stacked ceramic cups
    px(ctx, 9, 2, 42, 4, "#9aa5b1");
    px(ctx, 13, 2, 6, 5, "#faf5ec");
    px(ctx, 21, 2, 6, 5, "#faf5ec");
    px(ctx, 29, 2, 6, 5, "#e6ddd0");

    // Front gauge, accent trim & animated amber brew glow
    px(ctx, 10, 14, 40, 8, accent);
    px(ctx, 14, 16, 6, 5, "#f5efe4"); // pressure dial
    px(ctx, 16, 17, 2, 2, "#2a2d34");
    px(ctx, 41, 16, 5, 4, pourFrame % 2 === 0 ? "#ffbe44" : "#ffe187");

    // Twin group heads & animated dark-brown pouring streams into cup/carafe
    px(ctx, 10, 23, 40, 16, "#1a1e24");
    px(ctx, 15, 24, 10, 5, "#cfd7e0");
    px(ctx, 35, 24, 10, 5, "#cfd7e0");

    // Continuous pouring coffee streams (3 animated droplet phases)
    const dropOffset = pourFrame % 3;
    px(ctx, 19, 29, 2, 5, "#4e2817");
    px(ctx, 19, 29 + dropOffset, 1, 2, "#874a2b");
    px(ctx, 39, 29, 2, 5, "#4e2817");
    px(ctx, 40, 29 + ((dropOffset + 1) % 3), 1, 2, "#874a2b");

    // Ceramic cup & dark carafe with subtle brew foam/ripple
    px(ctx, 16, 33, 8, 6, "#faf6ee");
    px(ctx, 17, 33, 6, 1, pourFrame === 1 ? "#c88a55" : "#61341f");
    px(ctx, 34, 32, 12, 7, "#2c2220");
    px(ctx, 36, 33, 8, 5, "#512c1b");
    px(ctx, 37, 33, 6, 1, pourFrame === 2 ? "#c88a55" : "#784227");

    // Stainless drip tray
    px(ctx, 8, 39, 44, 5, "#cfd7e0");
    px(ctx, 10, 41, 40, 2, "#8f9aa6");
    return canvas;
  }

  function buildFoodPlate() {
    // 14x10 pixel-art canteen meal plate for eating animation
    const { canvas, ctx } = makeCanvas(14, 10);
    px(ctx, 1, 2, 12, 7, "#4d433d");
    px(ctx, 2, 3, 10, 5, "#f7f3eb");
    px(ctx, 3, 4, 8, 3, "#e4dcd0");
    // Warm golden toasted sandwich / meal + garnish
    px(ctx, 4, 3, 6, 4, "#c97a38");
    px(ctx, 5, 3, 4, 3, "#f0b05c");
    px(ctx, 6, 5, 3, 1, "#d94f3d");
    px(ctx, 9, 4, 2, 2, "#54a852");
    return canvas;
  }

  function buildBilliardsTable() {
    // 128x76 16-bit green-felt pool/billiards table with 6 pockets, balls & cue
    const { canvas, ctx } = makeCanvas(128, 76);
    // Ground shadow & sturdy mahogany legs
    px(ctx, 4, 64, 120, 10, "rgba(28, 20, 16, 0.25)");
    px(ctx, 10, 56, 10, 14, "#3b2116");
    px(ctx, 108, 56, 10, 14, "#3b2116");
    px(ctx, 12, 56, 3, 12, "#633824");
    px(ctx, 110, 56, 3, 12, "#633824");

    // Outer wood frame & 2.5D front apron
    px(ctx, 2, 2, 124, 60, "#2f1910");
    px(ctx, 4, 4, 120, 56, "#6e3a22");
    px(ctx, 4, 52, 120, 8, "#522917");
    px(ctx, 6, 5, 116, 46, "#8c4d2f");

    // Inner lush green baize/felt
    px(ctx, 12, 10, 104, 38, "#1d6e43");
    px(ctx, 14, 12, 100, 34, "#258753");
    px(ctx, 16, 14, 96, 2, "#32a366"); // subtle light cushion rim

    // 6 dark pockets (corners + side middles)
    const pockets = [
      [10, 8], [61, 7], [112, 8],
      [10, 44], [61, 45], [112, 44],
    ];
    for (const [pxX, pxY] of pockets) {
      px(ctx, pxX, pxY, 6, 6, "#141418");
      px(ctx, pxX + 1, pxY + 1, 4, 4, "#08080a");
    }

    // White cue ball + colorful billiard balls
    px(ctx, 32, 28, 4, 4, "#1c3324");
    px(ctx, 32, 27, 4, 4, "#f9f8f4");
    const balls = [
      [78, 26, "#e8c038"],
      [83, 23, "#d63b34"],
      [83, 29, "#2d6ad6"],
      [88, 20, "#6d42a8"],
      [88, 26, "#1e1f24"],
      [88, 32, "#e87835"],
    ];
    for (const [bx, by, col] of balls) {
      px(ctx, bx, by + 1, 4, 4, "#164f30");
      px(ctx, bx, by, 4, 4, col);
      px(ctx, bx + 1, by, 1, 1, "#ffffff");
    }

    // Cue stick resting neatly along bottom rail + blue chalk
    px(ctx, 22, 50, 52, 2, "#d4a66a");
    px(ctx, 62, 50, 12, 2, "#40261a");
    px(ctx, 96, 48, 4, 4, "#3b82d6");
    return canvas;
  }

  function buildFoosballTable() {
    // 84x58 16-bit foosball (langırt) table with 4 rods & red/blue players
    const { canvas, ctx } = makeCanvas(84, 58);
    // Floor shadow & legs
    px(ctx, 4, 48, 76, 8, "rgba(28, 20, 16, 0.24)");
    px(ctx, 8, 40, 7, 13, "#252930");
    px(ctx, 69, 40, 7, 13, "#252930");

    // Wooden cabinet
    px(ctx, 4, 6, 76, 38, "#33221a");
    px(ctx, 6, 8, 72, 34, "#b87a42");
    px(ctx, 6, 35, 72, 7, "#8a5629");

    // Green pitch interior + white pitch lines
    px(ctx, 11, 11, 62, 24, "#247d48");
    px(ctx, 13, 13, 58, 20, "#2c9457");
    px(ctx, 41, 13, 2, 20, "rgba(255,255,255,0.65)");
    px(ctx, 38, 19, 8, 8, "rgba(255,255,255,0.22)");
    // Goal mouths
    px(ctx, 10, 18, 3, 10, "#172026");
    px(ctx, 71, 18, 3, 10, "#172026");

    // 4 Chrome steel rods sticking slightly beyond top/bottom rails with black handles
    const rodXs = [21, 34, 50, 63];
    for (let r = 0; r < rodXs.length; r++) {
      const rx = rodXs[r];
      const isRed = r % 2 === 0;
      px(ctx, rx, 2, 2, 42, "#cfd7e0");
      // Black rubber handles on top/bottom
      px(ctx, rx - 1, 1, 4, 5, "#1a1d24");
      px(ctx, rx - 1, 39, 4, 5, "#1a1d24");
      // Tiny red & blue pixel foosball players
      const playerYs = r === 0 || r === 3 ? [16, 26] : [14, 21, 28];
      for (const py of playerYs) {
        px(ctx, rx - 1, py, 4, 4, isRed ? "#d93636" : "#2d6ad6");
        px(ctx, rx, py, 2, 1, "#f7dcc4");
      }
    }
    return canvas;
  }

  function createSpriteSheet() {
    const avatars = {};
    const avatarTypes = ["female", "male", "nonbinary"];
    const accessories = ["none", "ribbon", "tie", "ribbon,tie"];
    const dirs = ["down", "up", "left", "right"];

    for (const type of avatarTypes) {
      avatars[type] = {};
      for (const acc of accessories) {
        avatars[type][acc] = {};
        for (const dir of dirs) {
          avatars[type][acc][dir] = {
            walk: [
              drawCharacterFrame(type, dir, "walk", 0, acc),
              drawCharacterFrame(type, dir, "walk", 1, acc),
              drawCharacterFrame(type, dir, "walk", 2, acc),
            ],
            sit: [
              drawCharacterFrame(type, dir, "sit", 0, acc),
              drawCharacterFrame(type, dir, "sit", 1, acc),
            ],
          };
        }
      }
    }

    return {
      avatars,
      floorTiles: [buildFloorTile(0), buildFloorTile(1), buildFloorTile(2)],
      blueWallTile: buildBlueCanteenWallTile(),
      orangeWallTile: buildOrangeWallTile(),
      creamWallTile: buildCreamWallTile(),
      pillarPlain: buildPillar(false),
      pillarExtras: buildPillar(true),
      table: buildTable(),
      chairs: {
        n: buildChair("n"),
        s: buildChair("s"),
        w: buildChair("w"),
        e: buildChair("e"),
      },
      coffeeCup: buildCoffeeCup(),
      foodPlate: buildFoodPlate(),
      coffeeMachineFrames: [
        [buildCoffeeMachine(0, 0), buildCoffeeMachine(0, 1), buildCoffeeMachine(0, 2)],
        [buildCoffeeMachine(1, 0), buildCoffeeMachine(1, 1), buildCoffeeMachine(1, 2)],
      ],
      notebook: buildNotebook(),
      fridgeYellow: buildFridge("yellow"),
      fridgeBlue: buildFridge("blue"),
      snackShelves: [buildSnackShelves(0), buildSnackShelves(1), buildSnackShelves(2)],
      canteenCounter: buildCanteenCounter(),
      turkishFlag: buildTurkishFlag(),
      wallTV: buildWallTV(),
      fireBox: buildFireBox(),
      exitSign: buildExitSign(),
      waterCooler: buildWaterCooler(),
      wcDoor: buildWCDoor(),
      glassExitNorth: buildGlassExitNorth(),
      glassExitSouth: buildGlassExitSouth(),
      foodWindow: buildFoodWindow(),
      billiardsTable: buildBilliardsTable(),
      foosballTable: buildFoosballTable(),
      staff: {
        abla: [buildStaffNPC("abla", 0), buildStaffNPC("abla", 1)],
        abi1: [buildStaffNPC("abi1", 0), buildStaffNPC("abi1", 1)],
        abi2: [buildStaffNPC("abi2", 0), buildStaffNPC("abi2", 1)],
      },
    };
  }

  const SHEET = createSpriteSheet();

  function drawAvatarPreview(targetCanvas, avatarType, frame = 0, accessory = "none") {
    if (!targetCanvas) return;
    const ctx = targetCanvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    const key = normalizeAccessoryKey(false, false, accessory);
    const typePack = SHEET.avatars[avatarType] || SHEET.avatars.female;
    const pack = typePack[key] || typePack.none;
    const sprite = pack.down.walk[frame % 3];
    ctx.drawImage(sprite, 0, 0, targetCanvas.width, targetCanvas.height);
  }

  window.EkolSprites = {
    SHEET,
    drawAvatarPreview,
    normalizeAccessoryKey,
  };
})();
