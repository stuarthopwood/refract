(() => {
  // geometry.ts
  var f = (v) => String(Math.round(v * 100) / 100 + 0);
  function geometry(spec) {
    const { width: w, height: h } = spec.head;
    const cx = 50;
    const cy = 44;
    const eyeY = cy - h * 0.06;
    return {
      cx,
      cy,
      w,
      h,
      top: cy - h / 2,
      bot: cy + h / 2,
      left: cx - w / 2,
      right: cx + w / 2,
      eyeY,
      eyeDx: spec.eyes.spacing,
      eyeR: spec.eyes.size,
      browY: eyeY - spec.eyes.size * 1.6 - spec.brows.gap - 2,
      mouthY: cy + h * 0.24,
      mouthW: Math.min(spec.mouth.width, w * 0.22)
    };
  }

  // accessory.ts
  function renderAccessory(kind, g) {
    switch (kind) {
      case "antenna":
        return `<g class="acc-sway"><path class="av-accent-stroke" stroke-width="2" d="M${f(g.cx)} ${f(g.top + 1)}V${f(g.top - 8)}"/>` + `<circle class="av-accent" cx="${f(g.cx)}" cy="${f(g.top - 10)}" r="3.2"/></g>`;
      case "ears": {
        const ear = (side) => {
          const x = g.cx + side * g.w * 0.3;
          const d = `M${f(x - 6)} ${f(g.top + 5)}L${f(x - 2 * side)} ${f(g.top - 8)}L${f(x + 6)} ${f(g.top + 3)}Z`;
          return `<path class="av-accent av-round-fill" d="${d}"/>`;
        };
        return ear(-1) + ear(1);
      }
      case "halo":
        return `<ellipse class="av-accent-stroke" stroke-width="2.4" cx="${f(g.cx)}" cy="${f(g.top - 5)}" rx="11" ry="3.4"/>`;
      case "cap": {
        const l = g.cx - g.w * 0.38;
        const r = g.cx + g.w * 0.38;
        const d = `M${f(l)} ${f(g.top + 8)}Q${f(l)} ${f(g.top - 6)} ${f(g.cx)} ${f(g.top - 6)}Q${f(r)} ${f(g.top - 6)} ${f(r)} ${f(g.top + 8)}Z`;
        return `<path class="av-accent" d="${d}"/><circle class="av-accent" cx="${f(g.cx)}" cy="${f(g.top - 7)}" r="3"/>` + `<rect class="av-accent-dark" x="${f(g.cx - g.w * 0.4)}" y="${f(g.top + 5)}" width="${f(g.w * 0.8)}" height="4" rx="2"/>`;
      }
      case "glasses": {
        const r = g.eyeR * 1.5 + 2.6;
        const ring = (side) => `<circle class="av-accent-stroke" stroke-width="1.8" cx="${f(g.cx + side * g.eyeDx)}" cy="${f(g.eyeY)}" r="${f(r)}"/>`;
        const bridge = `<path class="av-accent-stroke" stroke-width="1.8" d="M${f(g.cx - g.eyeDx + r)} ${f(g.eyeY)}H${f(g.cx + g.eyeDx - r)}"/>`;
        return ring(-1) + ring(1) + bridge;
      }
      case "bow": {
        const x = g.cx + g.w * 0.25;
        const y = g.top + 3;
        return `<g transform="translate(${f(x)} ${f(y)})"><path class="av-accent av-round-fill" d="M0 0L-7 -4.5V4.5Z"/>` + `<path class="av-accent av-round-fill" d="M0 0L7 -4.5V4.5Z"/><circle class="av-accent-dark" r="2"/></g>`;
      }
      case "sprout":
        return `<g class="acc-sway"><path class="av-accent-stroke" stroke-width="2" d="M${f(g.cx)} ${f(g.top + 1)}Q${f(g.cx + 1)} ${f(g.top - 5)} ${f(g.cx)} ${f(g.top - 8)}"/>` + `<ellipse class="av-accent" transform="translate(${f(g.cx - 4)} ${f(g.top - 9)}) rotate(-35)" rx="4.2" ry="2.2"/>` + `<ellipse class="av-accent" transform="translate(${f(g.cx + 4)} ${f(g.top - 9)}) rotate(35)" rx="4.2" ry="2.2"/></g>`;
      default:
        return "";
    }
  }

  // fx.ts
  var STAR = "M0 -4.2Q.7 -.7 4.2 0Q.7 .7 0 4.2Q-.7 .7 -4.2 0Q-.7 -.7 0 -4.2Z";
  var DROP = "M0 -5Q3.6 0 3.6 2.6A3.6 3.6 0 0 1 -3.6 2.6Q-3.6 0 0 -5Z";
  var Z = "M-3 -3.5H3L-3 3.5H3";
  var FACE_FX = { sweat: true, blush: true, ticks: true, glint: true, tear: true };
  var isFaceFx = (kind) => FACE_FX[kind] === true;
  var at = (x, y, inner, extra = "") => `<g class="fx-i" transform="translate(${f(x)} ${f(y)})${extra}">${inner}</g>`;
  function renderFx(kind, g) {
    const ax = Math.min(g.right + 5, 88);
    const ay = g.top + 8;
    switch (kind) {
      case "waves":
        return `<path class="fx-i av-fx-stroke" d="M${f(ax)} ${f(g.cy - 6)}Q${f(ax + 5)} ${f(g.cy)} ${f(ax)} ${f(g.cy + 6)}"/>` + `<path class="fx-i av-fx-stroke" d="M${f(ax + 4)} ${f(g.cy - 10)}Q${f(ax + 11)} ${f(g.cy)} ${f(ax + 4)} ${f(g.cy + 10)}"/>`;
      case "bubbles":
        return `<circle class="fx-i av-fx-fill" cx="${f(ax - 3)}" cy="${f(g.top + 14)}" r="1.6"/>` + `<circle class="fx-i av-fx-fill" cx="${f(ax + 2)}" cy="${f(g.top + 8)}" r="2.4"/>` + `<circle class="fx-i av-fx-fill" cx="${f(ax + 7)}" cy="${f(g.top + 1)}" r="3.4"/>`;
      case "gear":
        return at(ax + 2, ay, `<g class="fx-spin"><circle class="av-fx-stroke" r="5.2" stroke-width="3" stroke-dasharray="2.1 2.1"/><circle class="av-fx-fill" r="3.6"/></g>`);
      case "clock":
        return at(ax + 2, ay, `<circle class="av-fx-stroke" r="6.2" stroke-width="1.8"/><path class="fx-hand av-fx-stroke" stroke-width="1.8" d="M0 0V-3.8"/><path class="av-fx-stroke" stroke-width="1.8" d="M0 0L2.8 0"/>`);
      case "sweat":
        return at(g.right - 4, g.cy - 10, `<path class="av-fx-fill" d="${DROP}"/>`);
      case "zzz":
        return at(ax - 3, g.top + 16, `<path class="av-fx-stroke" stroke-width="1.8" d="${Z}"/>`, " scale(0.75)") + at(ax + 3, g.top + 7, `<path class="av-fx-stroke" stroke-width="2" d="${Z}"/>`, " scale(1.1)");
      case "blush": {
        const cheek = (side) => `<ellipse class="fx-i av-fx-fill av-fx-soft" cx="${f(g.cx + side * (g.eyeDx + 6))}" cy="${f(g.eyeY + 9)}" rx="4.6" ry="2.6"/>`;
        return cheek(-1) + cheek(1);
      }
      case "sparkles":
        return at(g.left + 1, g.top + 6, `<path class="av-fx-fill" d="${STAR}"/>`, " scale(1.1)") + at(ax + 1, g.top + 4, `<path class="av-fx-fill" d="${STAR}"/>`, " scale(0.8)") + at(ax - 1, g.top + 18, `<path class="av-fx-fill" d="${STAR}"/>`, " scale(0.55)");
      case "ticks": {
        const side = (s) => {
          const x = g.cx + s * (g.mouthW + 7);
          const y = g.mouthY - 2;
          return [-1, 0, 1].map((i) => `<path class="fx-i av-fx-stroke" stroke-width="1.6" d="M${f(x + s * 1)} ${f(y + i * 3)}L${f(x + s * 4)} ${f(y + i * 5)}"/>`).join("");
        };
        return side(-1) + side(1);
      }
      case "glint":
        return at(g.right - 7, g.top + 7, `<path class="av-glint" d="${STAR}"/>`, " scale(0.95)");
      case "question":
        return at(ax + 1, ay + 3, `<path class="av-fx-stroke" stroke-width="2.2" d="M-3.5 -3Q-3.5 -7 0 -7Q3.5 -7 3.5 -3.8Q3.5 -1 0 0.5V2.6"/><circle class="av-fx-fill" cy="6" r="1.3"/>`);
      case "tear":
        return at(g.cx - g.eyeDx, g.eyeY + g.eyeR * 1.6 + 4, `<path class="av-fx-fill" d="${DROP}"/>`, " scale(0.8)");
      case "alert":
        return at(ax + 1, ay + 3, `<path class="av-fx-stroke" stroke-width="2.8" d="M0 -6V1.5"/><circle class="av-fx-fill" cy="5.6" r="1.7"/>`);
      default:
        return "";
    }
  }

  // parts.ts
  function renderHead(spec, g) {
    const { shape } = spec.head;
    if (shape === "round" || shape === "oval") {
      return `<ellipse class="av-fill" cx="${f(g.cx)}" cy="${f(g.cy)}" rx="${f(g.w / 2)}" ry="${f(g.h / 2)}"/>`;
    }
    if (shape === "shield") {
      const r = 10;
      const shoulder = g.cy + g.h * 0.1;
      const d = `M${f(g.left)} ${f(g.top + r)}Q${f(g.left)} ${f(g.top)} ${f(g.left + r)} ${f(g.top)}H${f(g.right - r)}` + `Q${f(g.right)} ${f(g.top)} ${f(g.right)} ${f(g.top + r)}V${f(shoulder)}` + `Q${f(g.right)} ${f(g.bot)} ${f(g.cx)} ${f(g.bot)}Q${f(g.left)} ${f(g.bot)} ${f(g.left)} ${f(shoulder)}Z`;
      return `<path class="av-fill" d="${d}"/>`;
    }
    const rx = shape === "wide" ? g.h / 2 : Math.min(g.w, g.h) * 0.32;
    return `<rect class="av-fill" x="${f(g.left)}" y="${f(g.top)}" width="${f(g.w)}" height="${f(g.h)}" rx="${f(rx)}"/>`;
  }
  function renderBody(spec) {
    const { shape, width: w } = spec.body;
    const l = 50 - w / 2;
    const r = 50 + w / 2;
    if (shape === "bean")
      return `<rect class="av-body" x="${f(l)}" y="68" width="${f(w)}" height="30" rx="15"/>`;
    if (shape === "block")
      return `<rect class="av-body" x="${f(l)}" y="70" width="${f(w)}" height="28" rx="6"/>`;
    if (shape === "bell") {
      const d2 = `M${f(l)} 98Q${f(l)} 78 ${f(50 - w * 0.3)} 68H${f(50 + w * 0.3)}Q${f(r)} 78 ${f(r)} 98Z`;
      return `<path class="av-body" d="${d2}"/>`;
    }
    const d = `M${f(50 - w * 0.3)} 70H${f(50 + w * 0.3)}L${f(r)} 98H${f(l)}Z`;
    return `<path class="av-body av-round-fill" d="${d}"/>`;
  }
  function eyeGlyph(spec, pose) {
    const r = spec.eyes.size;
    const { mode, look } = pose.eyes;
    if (mode === "arc") {
      return `<path class="av-stroke" stroke-width="2.4" d="M${f(-r * 1.3)} 1Q0 ${f(-r * 1.8)} ${f(r * 1.3)} 1"/>`;
    }
    if (mode === "closed") {
      return `<path class="av-stroke" stroke-width="2.4" d="M${f(-r * 1.3)} -0.5Q0 ${f(r * 1.2)} ${f(r * 1.3)} -0.5"/>`;
    }
    const lid = (inner) => `<g class="lid">${inner}</g>`;
    switch (spec.eyes.style) {
      case "tall":
        return lid(`<ellipse class="av-ink" rx="${f(r * 0.8)}" ry="${f(r * 1.5)}"/>`);
      case "wide":
        return lid(`<ellipse class="av-ink" rx="${f(r * 1.35)}" ry="${f(r * 0.95)}"/>`);
      case "ring": {
        const limit = r * 0.7;
        const px = Math.max(-limit, Math.min(limit, look[0] * 0.9));
        const py = Math.max(-limit, Math.min(limit, look[1] * 0.9));
        return lid(`<circle class="av-sclera" r="${f(r * 1.55)}"/><circle class="av-ink" cx="${f(px)}" cy="${f(py)}" r="${f(r * 0.85)}"/>`);
      }
      default:
        return lid(`<ellipse class="av-ink" rx="${f(r)}" ry="${f(r * 1.2)}"/>`);
    }
  }
  function renderEyes(spec, g, pose) {
    const { mode, open, look } = pose.eyes;
    const glyph = eyeGlyph(spec, pose);
    const shift = mode === "open" && spec.eyes.style !== "ring" ? look : [0, 0];
    const widen = mode === "open" ? 1 + (open - 1) * 0.3 : 1;
    const scale = mode === "open" ? `scale(${f(widen)} ${f(open)})` : "";
    return [-1, 1].map((side) => {
      const x = g.cx + side * g.eyeDx + shift[0];
      return `<g transform="translate(${f(x)} ${f(g.eyeY + shift[1])})${scale ? ` ${scale}` : ""}">${glyph}</g>`;
    }).join("");
  }
  var BROWS = {
    flat: { weight: 2.4, scale: 1, d: (l) => `M${f(-l)} 0L${f(l)} 0` },
    arched: { weight: 2.2, scale: 1, d: (l) => `M${f(-l)} 1.6Q0 -2.4 ${f(l)} 1.6` },
    bushy: { weight: 4.2, scale: 0.8, d: (l) => `M${f(-l)} 0.5Q0 -1.2 ${f(l)} 0.5` },
    thin: { weight: 1.6, scale: 1.1, d: (l) => `M${f(-l)} 1.6Q0 -2 ${f(l)} 1.6` }
  };
  function renderBrows(spec, g, pose) {
    const style = BROWS[spec.brows.style];
    const half = spec.brows.length / 2 * style.scale;
    const one = (side, b) => {
      const x = g.cx + side * g.eyeDx;
      const rot = side === -1 ? b.tilt : -b.tilt;
      return `<g transform="translate(${f(x)} ${f(g.browY + b.dy)}) rotate(${f(rot)})">` + `<path class="av-stroke" stroke-width="${style.weight}" d="${style.d(half)}"/></g>`;
    };
    return one(-1, pose.brows.l) + one(1, pose.brows.r);
  }
  function renderMouth(spec, g, pose) {
    const m = pose.mouth;
    const wt = spec.mouth.weight;
    const base = g.mouthW;
    const half = base * ("w" in m && m.w !== undefined ? m.w : 1);
    const dx = m.kind === "curve" ? m.dx ?? 0 : 0;
    const at2 = `translate(${f(g.cx + dx)} ${f(g.mouthY)})`;
    const stroke = (d) => `<path class="av-stroke" stroke-width="${wt}" d="${d}"/>`;
    let shape;
    switch (m.kind) {
      case "curve":
        shape = stroke(`M${f(-half)} ${f(-m.c * half * 0.25)}Q0 ${f(m.c * half * 0.75)} ${f(half)} ${f(-m.c * half * 0.25)}`);
        break;
      case "open": {
        const depth = Math.min(half * m.depth, g.bot - g.mouthY - 3);
        shape = `<path class="av-ink av-round-fill" d="M${f(-half)} -1Q0 ${f(depth * 2)} ${f(half)} -1Z"/>`;
        break;
      }
      case "o":
        shape = `<ellipse class="av-ink" rx="${f(base * m.rx)}" ry="${f(base * m.ry)}"/>`;
        break;
      case "smirk":
        shape = stroke(`M${f(-half)} 1.5Q${f(-half * 0.2)} 3 ${f(half * 0.35)} 1.5Q${f(half * 0.75)} 0.8 ${f(half)} -2.8`);
        break;
      default:
        shape = stroke(`M${f(-half)} 0q${f(half / 2)} -3 ${f(half / 2)} 0t${f(half / 2)} 0t${f(half / 2)} 0t${f(half / 2)} 0`);
    }
    return `<g transform="${at2}">${shape}</g>`;
  }

  // poses.ts
  var REST_EMOTIONS = ["idle", "listening", "thinking", "working", "waiting", "concerned", "sleepy"];
  var REACTION_EMOTIONS = ["happy", "excited", "amused", "smug", "confused", "sad", "surprised"];
  var same = (dy, tilt) => ({ l: { dy, tilt }, r: { dy, tilt } });
  var rest = { dy: 0, rot: 0 };
  var flat = { sx: 1, sy: 1 };
  var POSES = [
    { id: "idle", kind: "rest", eyes: { mode: "open", open: 1, look: [0, 0] }, brows: same(0, 0), mouth: { kind: "curve", c: 0.3 }, head: rest, body: flat, fx: "none" },
    { id: "listening", kind: "rest", eyes: { mode: "open", open: 1.1, look: [1.2, 0] }, brows: same(-1.5, -3), mouth: { kind: "curve", c: 0.15, w: 0.8 }, head: { dy: 0, rot: -6 }, body: flat, fx: "waves" },
    { id: "thinking", kind: "rest", eyes: { mode: "open", open: 0.9, look: [1.8, -1.8] }, brows: { l: { dy: 0, tilt: 0 }, r: { dy: -2.5, tilt: -4 } }, mouth: { kind: "curve", c: 0, w: 0.6, dx: 2.5 }, head: { dy: 0, rot: 5 }, body: flat, fx: "bubbles" },
    { id: "working", kind: "rest", eyes: { mode: "open", open: 0.75, look: [0, 1.5] }, brows: same(1, 8), mouth: { kind: "curve", c: 0, w: 0.7 }, head: { dy: 1.5, rot: 0 }, body: { sx: 1, sy: 0.98 }, fx: "gear" },
    { id: "waiting", kind: "rest", eyes: { mode: "open", open: 1, look: [-1.5, 0] }, brows: same(0, -2), mouth: { kind: "curve", c: 0, w: 0.7 }, head: rest, body: flat, fx: "clock" },
    { id: "concerned", kind: "rest", eyes: { mode: "open", open: 1.1, look: [0, 0] }, brows: same(-1, -14), mouth: { kind: "curve", c: -0.4, w: 0.8 }, head: { dy: 1, rot: -4 }, body: { sx: 0.98, sy: 1 }, fx: "sweat" },
    { id: "sleepy", kind: "rest", eyes: { mode: "closed", open: 1, look: [0, 0] }, brows: same(2, -4), mouth: { kind: "o", rx: 0.25, ry: 0.22 }, head: { dy: 3, rot: 9 }, body: { sx: 1, sy: 0.97 }, fx: "zzz" },
    { id: "happy", kind: "reaction", eyes: { mode: "open", open: 1, look: [0, -0.5] }, brows: same(-2, -3), mouth: { kind: "curve", c: 0.95 }, head: { dy: -1, rot: 0 }, body: flat, fx: "blush" },
    { id: "excited", kind: "reaction", eyes: { mode: "open", open: 1.35, look: [0, 0] }, brows: same(-4, -4), mouth: { kind: "open", depth: 0.9 }, head: { dy: -3, rot: 0 }, body: { sx: 0.98, sy: 1.03 }, fx: "sparkles" },
    { id: "amused", kind: "reaction", eyes: { mode: "arc", open: 1, look: [0, 0] }, brows: same(-1.5, -2), mouth: { kind: "open", depth: 0.45, w: 1.1 }, head: { dy: 0, rot: 4 }, body: flat, fx: "ticks" },
    { id: "smug", kind: "reaction", eyes: { mode: "open", open: 0.55, look: [1.5, 0.5] }, brows: { l: { dy: 1, tilt: 6 }, r: { dy: -3.5, tilt: -3 } }, mouth: { kind: "smirk" }, head: { dy: -0.5, rot: 7 }, body: flat, fx: "glint" },
    { id: "confused", kind: "reaction", eyes: { mode: "open", open: 1.05, look: [-1.5, -1] }, brows: { l: { dy: -3, tilt: -6 }, r: { dy: 1.5, tilt: 8 } }, mouth: { kind: "wave" }, head: { dy: 0, rot: -9 }, body: flat, fx: "question" },
    { id: "sad", kind: "reaction", eyes: { mode: "open", open: 0.8, look: [0, 2] }, brows: same(0.5, -16), mouth: { kind: "curve", c: -0.75 }, head: { dy: 3, rot: -2 }, body: { sx: 1.02, sy: 0.94 }, fx: "tear" },
    { id: "surprised", kind: "reaction", eyes: { mode: "open", open: 1.45, look: [0, 0] }, brows: same(-5, 0), mouth: { kind: "o", rx: 0.38, ry: 0.62 }, head: { dy: -2, rot: 0 }, body: { sx: 1, sy: 1.04 }, fx: "alert" }
  ];
  var POSE_BY_ID = Object.fromEntries(POSES.map((p) => [p.id, p]));

  // rng.ts
  function makeRng(seed) {
    if (!Number.isFinite(seed))
      throw new RangeError(`seed must be a finite number, got ${seed}`);
    let state = Math.imul(Math.trunc(seed) | 0, 2654435761) >>> 0;
    const next = () => {
      state = state + 1831565813 >>> 0;
      let t = state;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    for (let i = 0;i < 4; i++)
      next();
    return {
      next,
      range: (min, max) => min + Math.floor(next() * (max - min + 1)),
      pick: (items) => items[Math.floor(next() * items.length)]
    };
  }

  // spec.ts
  var HEAD_SHAPES = ["round", "squircle", "oval", "wide", "shield"];
  var EYE_STYLES = ["dot", "tall", "wide", "ring"];
  var BROW_STYLES = ["flat", "arched", "bushy", "thin"];
  var MOUTH_STYLES = ["slim", "regular", "bold", "wide"];
  var BODY_SHAPES = ["bean", "bell", "block", "tapered"];
  var ACCESSORIES = ["none", "antenna", "ears", "halo", "cap", "glasses", "bow", "sprout"];
  var PALETTE_NAMES = ["coral", "amber", "mint", "sky", "lilac", "rose", "lime", "sand"];
  var MOUTH_TRAITS = {
    slim: { width: 6, weight: 1.8 },
    regular: { width: 8, weight: 2.4 },
    bold: { width: 8, weight: 3.4 },
    wide: { width: 11, weight: 2.4 }
  };
  var HEAD_RANGES = {
    round: { w: [54, 60], h: [0, 0] },
    squircle: { w: [52, 60], h: [48, 56] },
    oval: { w: [50, 58], h: [0, 0] },
    wide: { w: [60, 66], h: [44, 48] },
    shield: { w: [52, 60], h: [50, 58] }
  };
  function generateSpec(seed) {
    const rng = makeRng(seed);
    const shape = rng.pick(HEAD_SHAPES);
    const ranges = HEAD_RANGES[shape];
    const width = rng.range(...ranges.w);
    const height = shape === "round" ? width : shape === "oval" ? Math.round(width * 0.9) : rng.range(...ranges.h);
    const mouthStyle = rng.pick(MOUTH_STYLES);
    const paletteIndex = rng.range(0, PALETTE_NAMES.length - 1);
    return {
      seed,
      head: { shape, width, height },
      eyes: {
        style: rng.pick(EYE_STYLES),
        spacing: Math.min(rng.range(10, 15), Math.floor(width * 0.28)),
        size: rng.range(28, 46) / 10
      },
      brows: { style: rng.pick(BROW_STYLES), length: rng.range(8, 13), gap: rng.range(2, 5) },
      mouth: { style: mouthStyle, ...MOUTH_TRAITS[mouthStyle] },
      body: { shape: rng.pick(BODY_SHAPES), width: rng.range(38, 58) },
      palette: { index: paletteIndex, name: PALETTE_NAMES[paletteIndex] },
      accessory: { kind: rng.pick(ACCESSORIES) },
      phase: rng.range(0, 99) / 100
    };
  }
  // avatar.ts
  var escapeAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  var part = (name, inner, attrs = "") => `<g data-part="${name}"${attrs}><g class="m">${inner}</g></g>`;
  function renderAvatar(spec, emotion, options = {}) {
    const pose = POSE_BY_ID[emotion];
    const g = geometry(spec);
    const a11y = options.label ? `role="img" aria-label="${escapeAttr(options.label)}"` : 'aria-hidden="true"';
    const style = `--av-fill:var(--avatar-fill-${spec.palette.index});--av-accent:var(--avatar-accent-${spec.palette.index});--av-phase:${f(spec.phase)}`;
    const bodyT = `translate(50 98) scale(${f(pose.body.sx)} ${f(pose.body.sy)}) translate(-50 -98)`;
    const headT = `translate(0 ${f(pose.head.dy)}) rotate(${f(pose.head.rot)} 50 70)`;
    const fx = part("fx", renderFx(pose.fx, g), ` data-fx="${pose.fx}"`);
    const face = isFaceFx(pose.fx);
    const rig = `<g data-part="rig" transform="${headT}"><g class="m">` + part("head", renderHead(spec, g), ` data-shape="${spec.head.shape}"`) + part("accessory", renderAccessory(spec.accessory.kind, g), ` data-kind="${spec.accessory.kind}"`) + part("eyes", renderEyes(spec, g, pose), ` data-style="${spec.eyes.style}"`) + part("brows", renderBrows(spec, g, pose)) + part("mouth", renderMouth(spec, g, pose)) + (face ? fx : "") + "</g></g>";
    return `<svg xmlns="http://www.w3.org/2000/svg" class="av" viewBox="0 0 100 100" focusable="false" ` + `data-seed="${spec.seed}" data-pose="${emotion}" data-eyes="${pose.eyes.mode}" ${a11y} style="${style}">` + part("body", renderBody(spec), ` transform="${bodyT}"`) + rig + (face ? "" : fx) + "</svg>";
  }

  // page.ts
  var SEED_COUNT = 100;
  var el = (id) => document.getElementById(id);
  var app = el("app");
  var grid = el("grid");
  var animate = el("animate");
  var theme = el("theme");
  var motionNote = el("motion-note");
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var animateOn = true;
  var openSeed = null;
  function applyMotion() {
    const reduced = reduceMotion.matches;
    app.dataset.animate = String(animateOn && !reduced);
    animate.setAttribute("aria-checked", String(animateOn && !reduced));
    animate.setAttribute("aria-disabled", String(reduced));
    motionNote.textContent = reduced ? "Reduced motion is on: poses stay static." : "";
  }
  animate.addEventListener("click", () => {
    if (reduceMotion.matches)
      return;
    animateOn = !animateOn;
    applyMotion();
  });
  reduceMotion.addEventListener("change", applyMotion);
  theme.addEventListener("change", () => {
    document.documentElement.dataset.theme = theme.value;
  });
  var traitSummary = (seed) => {
    const s = generateSpec(seed);
    return `${s.head.shape} head, ${s.eyes.style} eyes, ${s.brows.style} brows, ${s.mouth.style} mouth, ${s.body.shape} body, ${s.palette.name}, accessory ${s.accessory.kind}`;
  };
  function poseList(seed, ids) {
    const spec = generateSpec(seed);
    const items = ids.map((id) => `<li class="pose"><div class="pose-art">${renderAvatar(spec, id, { label: `Seed ${seed}, ${id}` })}</div><span class="pose-name">${id}</span></li>`);
    return `<ul class="poses">${items.join("")}</ul>`;
  }
  function renderDetail(seed) {
    const detail = document.createElement("section");
    detail.className = "detail";
    detail.id = "detail";
    detail.setAttribute("aria-label", `Seed ${seed}, all 14 emotions`);
    detail.innerHTML = `<header><div><h2 id="detail-heading" tabindex="-1">Seed ${seed}</h2><p class="traits">${traitSummary(seed)}</p></div>` + `<button type="button" class="close">Close</button></header>` + `<h3>Rest poses</h3>${poseList(seed, REST_EMOTIONS)}` + `<h3>Reactions</h3>${poseList(seed, REACTION_EMOTIONS)}`;
    detail.querySelector(".close")?.addEventListener("click", () => close(true));
    return detail;
  }
  function close(restoreFocus) {
    document.getElementById("detail")?.remove();
    const prev = openSeed === null ? null : grid.querySelector(`[data-seed="${openSeed}"]`);
    prev?.setAttribute("aria-expanded", "false");
    openSeed = null;
    if (restoreFocus)
      prev?.focus();
  }
  function open(cell) {
    const seed = Number(cell.dataset.seed);
    const wasOpen = seed === openSeed;
    close(false);
    if (wasOpen)
      return;
    const cols = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
    const cells = Array.from(grid.querySelectorAll(".cell"));
    const lastInRow = cells[Math.min(cells.length - 1, (Math.floor(cells.indexOf(cell) / cols) + 1) * cols - 1)];
    lastInRow.after(renderDetail(seed));
    cell.setAttribute("aria-expanded", "true");
    cell.setAttribute("aria-controls", "detail");
    document.getElementById("detail-heading")?.focus();
    openSeed = seed;
  }
  for (let seed = 1;seed <= SEED_COUNT; seed++) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "cell";
    cell.dataset.seed = String(seed);
    cell.setAttribute("aria-expanded", "false");
    cell.setAttribute("aria-label", `Seed ${seed}: ${traitSummary(seed)}`);
    cell.innerHTML = `<span class="cell-art">${renderAvatar(generateSpec(seed), "idle")}</span><span class="cell-label" aria-hidden="true">seed ${seed}</span>`;
    cell.addEventListener("click", () => open(cell));
    grid.append(cell);
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openSeed !== null)
      close(true);
  });
  applyMotion();
})();
