// The particle stage: one WebGL layer behind every slide, drawn with Three.js.
//
// The talk's thesis: the dentist always gets paid last, and the fix is to let the payment
// happen on its own. The stage tells that in pictures. It draws a scene only on the slides
// that ask for one with `data-stage` on their <section>, and is a dim drift everywhere else:
//
//   cover    a tooth (fuchsia: the clinic) dissolves into a coin (cyan: the money arriving).
//            The coin keeps turning slowly, lit by a moving highlight.
//   debts    "$800", "¿pagó?", "luego": the notebook's debts, scattered and blinking red.
//   ledger   a spreadsheet grid; a few cells blink red. The real competitor is Excel.
//   streams  two flows of money left to right: Billing (orchid → blue, slow, regular) and
//            Connect (cyan, faster). Same Stripe, two flows that never mix.
//   read     a cyan beam sweeps the metadata: the payment knows what it belongs to.
//   pulse    rings arriving from the right: the webhook always arrives.
//   swarm    everything awake, dimmed, for the lessons.
//   link     a chain link (fuchsia + cyan) with a ring around it, on the close.
//
// Particles live in slide space (1280×720) and are mapped onto Reveal's scaled slide box, so
// they line up with the DOM at any window size. Under reduced motion and in the PDF export
// every scene is drawn once, settled: the finished picture, no animation.
(() => {
  'use strict';
  if (!window.THREE || !window.Reveal) return;

  const still =
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.body.classList.contains('exporting');

  const W = 1280, H = 720, N = 3600;
  const C = {
    fuchsia: [0.933, 0.067, 0.6],
    orchid:  [0.6, 0.196, 0.8],
    blue:    [0.235, 0.412, 0.906],
    cyan:    [0.0, 0.8, 1.0],
    ok:      [0.29, 0.87, 0.5],
    bad:     [0.79, 0.376, 0.431],
    fg:      [0.91, 0.918, 0.94],
  };
  const DRIFT = [C.orchid, C.blue, C.fuchsia, C.cyan];
  const mix = (a, b, m) => [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, a[2] + (b[2] - a[2]) * m];

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: still });
  } catch (e) {
    return; // no WebGL: the CSS background stays, nothing else changes
  }
  const canvas = renderer.domElement;
  canvas.id = 'stage';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.insertBefore(canvas, document.body.firstChild);
  renderer.setClearColor(0x000000, 0);

  // ---------- particle state ----------
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const size = new Float32Array(N), alpha = new Float32Array(N);
  const tx = new Float32Array(N), ty = new Float32Array(N), tc = new Float32Array(N * 3);
  const ts = new Float32Array(N), ta = new Float32Array(N);
  const wander = new Float32Array(N), delay = new Float32Array(N);
  const seedA = new Float32Array(N), seedB = new Float32Array(N);
  const homeX = new Float32Array(N), homeY = new Float32Array(N);
  const baseX = new Float32Array(N), baseY = new Float32Array(N); // a scene's own shape, for tick()
  const rnd = (a, b) => a + Math.random() * (b - a);

  for (let i = 0; i < N; i++) {
    seedA[i] = Math.random();
    seedB[i] = Math.random();
    homeX[i] = rnd(-40, W + 40);
    homeY[i] = rnd(-40, H + 40);
    pos[i * 3] = homeX[i];
    pos[i * 3 + 1] = homeY[i];
    size[i] = 2;
  }

  const geo = new THREE.BufferGeometry();
  const attr = (name, arr, n) => {
    const a = new THREE.BufferAttribute(arr, n);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  };
  const aPos = attr('position', pos, 3), aCol = attr('aColor', col, 3);
  const aSize = attr('aSize', size, 1), aAlpha = attr('aAlpha', alpha, 1);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uRect: { value: new THREE.Vector3(0, 0, 1) },
      uView: { value: new THREE.Vector2(1, 1) },
      uDpr: { value: 1 },
    },
    vertexShader: `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAlpha;
      uniform vec3 uRect;   // slide box: left, top (CSS px), scale
      uniform vec2 uView;   // viewport, CSS px
      uniform float uDpr;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 s = uRect.xy + position.xy * uRect.z;
        gl_Position = vec4(s.x / uView.x * 2.0 - 1.0, 1.0 - s.y / uView.y * 2.0, 0.0, 1.0);
        gl_PointSize = aSize * uRect.z * uDpr;
        vColor = aColor;
        vAlpha = aAlpha;
      }`,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.05, d) * vAlpha;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vColor, a);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(points);
  const camera = new THREE.Camera(); // the vertex shader does its own projection

  // ---------- shapes ----------
  const shuffle = (arr) => {
    for (let k = arr.length - 1; k > 0; k--) {
      const j = (Math.random() * (k + 1)) | 0;
      [arr[k], arr[j]] = [arr[j], arr[k]];
    }
    return arr;
  };

  // Draw on a 2D canvas and sample its lit pixels: any shape the canvas API can draw.
  const sampleDraw = (draw, n, step = 2) => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.strokeStyle = '#fff';
    draw(g);
    const data = g.getImageData(0, 0, W, H).data, hits = [];
    for (let py = 0; py < H; py += step) {
      for (let px = 0; px < W; px += step) if (data[(py * W + px) * 4 + 3] > 140) hits.push([px, py]);
    }
    shuffle(hits);
    return Array.from({ length: n }, (_, k) => {
      const p = hits[k % Math.max(1, hits.length)] || [W / 2, H / 2];
      return k < hits.length ? p : [p[0] + rnd(-1, 1), p[1] + rnd(-1, 1)];
    });
  };
  const sampleText = (text, font, x, y, n) => sampleDraw((g) => {
    g.font = font;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    g.fillText(text, x, y);
  }, n);

  // A molar: crown with two cusps, two roots. Unit box, scaled into place.
  const toothPath = (g, x, y, w, h) => {
    const p = (u, v) => [x + u * w, y + v * h];
    g.beginPath();
    g.moveTo(...p(0.5, 0.12));
    g.bezierCurveTo(...p(0.38, -0.02), ...p(0.06, -0.02), ...p(0.04, 0.22));
    g.bezierCurveTo(...p(0.02, 0.42), ...p(0.12, 0.55), ...p(0.16, 0.66));
    g.bezierCurveTo(...p(0.21, 0.82), ...p(0.21, 1.0), ...p(0.31, 1.0));
    g.bezierCurveTo(...p(0.41, 1.0), ...p(0.4, 0.72), ...p(0.5, 0.72));
    g.bezierCurveTo(...p(0.6, 0.72), ...p(0.59, 1.0), ...p(0.69, 1.0));
    g.bezierCurveTo(...p(0.79, 1.0), ...p(0.79, 0.82), ...p(0.84, 0.66));
    g.bezierCurveTo(...p(0.88, 0.55), ...p(0.98, 0.42), ...p(0.96, 0.22));
    g.bezierCurveTo(...p(0.94, -0.02), ...p(0.62, -0.02), ...p(0.5, 0.12));
    g.closePath();
  };

  const TOOTH = { x: 830, y: 170, w: 320, h: 380 };
  const COIN = { cx: 990, cy: 360, r: 170 };
  const LINK = { cx: 990, cy: 360 };

  const cache = {};
  const once = (key, make) => cache[key] || (cache[key] = make());

  const toothGroups = () => once('tooth', () => [
    { pts: sampleDraw((g) => { toothPath(g, TOOTH.x, TOOTH.y, TOOTH.w, TOOTH.h); g.lineWidth = 5; g.stroke(); }, 1300), c: C.fuchsia, a: 1, s: 2.4 },
    { pts: sampleDraw((g) => { toothPath(g, TOOTH.x, TOOTH.y, TOOTH.w, TOOTH.h); g.fill(); }, 1400, 4), c: C.orchid, a: 0.42, s: 2.2 },
    // the shine on the crown
    { pts: sampleDraw((g) => {
      g.lineWidth = 8; g.lineCap = 'round';
      g.beginPath(); g.arc(TOOTH.x + 0.3 * TOOTH.w, TOOTH.y + 0.3 * TOOTH.h, 52, Math.PI * 1.1, Math.PI * 1.45); g.stroke();
    }, 220), c: C.fg, a: 0.9, s: 2.2 },
  ]);

  const coinGroups = () => once('coin', () => [
    { pts: sampleDraw((g) => { g.lineWidth = 6; g.beginPath(); g.arc(COIN.cx, COIN.cy, COIN.r, 0, Math.PI * 2); g.stroke(); }, 1100), c: C.cyan, a: 1, s: 2.5 },
    { pts: sampleDraw((g) => { g.lineWidth = 2; g.setLineDash([6, 8]); g.beginPath(); g.arc(COIN.cx, COIN.cy, COIN.r - 24, 0, Math.PI * 2); g.stroke(); }, 500), c: C.blue, a: 0.8, s: 2 },
    { pts: sampleDraw((g) => { g.font = '700 220px "Space Grotesk", "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', COIN.cx, COIN.cy + 8); }, 1300), c: C.cyan, a: 0.95, s: 2.4 },
    { pts: sampleDraw((g) => { g.beginPath(); g.arc(COIN.cx, COIN.cy, COIN.r - 30, 0, Math.PI * 2); g.fill(); }, 500, 6), c: C.blue, a: 0.25, s: 2 },
  ]);

  const linkGroups = () => once('link', () => {
    const ring = (g, dx) => {
      g.save();
      g.translate(LINK.cx, LINK.cy);
      g.rotate(-Math.PI / 4);
      g.lineWidth = 22;
      g.beginPath();
      g.roundRect(dx - 120, -62, 240, 124, 62);
      g.stroke();
      g.restore();
    };
    return [
      { pts: sampleDraw((g) => ring(g, -78), 1250), c: C.fuchsia, a: 1, s: 2.4 },
      { pts: sampleDraw((g) => ring(g, 78), 1250), c: C.cyan, a: 1, s: 2.4 },
    ];
  });

  const debtWords = () => once('debts', () => {
    const font = '700 58px "Space Grotesk", "Segoe UI", sans-serif';
    return [
      ['$800', 150, 640], ['¿pagó?', 1110, 96], ['luego', 1060, 640],
      ['$500', 120, 96], ['debe', 640, 668], ['¿CLABE?', 1150, 380], ['$1,200', 110, 380],
    ].map(([w, x, y]) => sampleText(w, font, x, y, 340));
  });

  // ---------- assigning targets ----------
  const set = (i, x, y, c, a, s, w = 0) => {
    tx[i] = x; ty[i] = y;
    tc[i * 3] = c[0]; tc[i * 3 + 1] = c[1]; tc[i * 3 + 2] = c[2];
    ta[i] = a; ts[i] = s; wander[i] = w;
  };
  const drift = (i, a = 0.16) => set(i, homeX[i], homeY[i], DRIFT[i % 4], a, 1.6 + seedA[i] * 1.6, 1);
  const assign = (groups, from = 0, keep = true) => {
    let i = from;
    for (const g of groups) {
      for (const [x, y] of g.pts) {
        if (i >= N) break;
        baseX[i] = x; baseY[i] = y;
        set(i++, x, y, g.c, g.a, g.s);
      }
    }
    const used = i;
    if (keep) for (; i < N; i++) drift(i, 0.1);
    return used;
  };
  const stagger = (max) => { for (let i = 0; i < N; i++) delay[i] = still ? 0 : Math.random() * max; };

  // ---------- scenes ----------
  let current = null, sceneStart = 0, rate = 2.4, wanderAmp = 26, wanderSpeed = 0.12;
  let tick = null;
  let owned = 0; // particles [0, owned) whose colour tick() sets itself
  const timers = [];
  const later = (ms, fn) => timers.push(setTimeout(fn, ms));

  // A DOM element's box in slide space.
  const boxOf = (el) => {
    const s = slidesBox(), r = el.getBoundingClientRect();
    return { x: (r.left - s.left) / s.scale, y: (r.top - s.top) / s.scale, w: r.width / s.scale, h: r.height / s.scale };
  };

  const scenes = {
    drift() {
      rate = 1.2; wanderAmp = 26; wanderSpeed = 0.12;
      for (let i = 0; i < N; i++) drift(i);
      stagger(0.8);
    },

    cover() {
      rate = 2.2; wanderAmp = 14; wanderSpeed = 0.1;
      const toCoin = () => {
        rate = 2.6;
        const used = assign(coinGroups());
        owned = used;
        // the coin turns: a slow swing about its vertical axis, a highlight sweeping across
        tick = (t) => {
          const ang = still ? 0.35 : Math.sin((t - sceneStart) * 0.7) * 0.95;
          const cs = Math.cos(ang), sn = Math.sin(ang);
          for (let i = 0; i < used; i++) {
            const u = (baseX[i] - COIN.cx) / COIN.r;
            const lit = Math.max(0, 1 - Math.abs(u + sn * 1.2) * 1.6);
            tx[i] = COIN.cx + (baseX[i] - COIN.cx) * cs;
            ty[i] = baseY[i];
            // ease towards the lit colour, so the tooth's fuchsia fades into the coin's cyan
            const ease = still ? 1 : 0.05;
            for (let ch = 0; ch < 3; ch++) {
              const c = tc[i * 3 + ch], goal = c + (1 - c) * lit * 0.55;
              col[i * 3 + ch] += (goal - col[i * 3 + ch]) * ease;
            }
          }
        };
        stagger(1.1);
        sceneStart = now();
      };
      if (still) return toCoin();
      assign(toothGroups());
      stagger(0.7);
      later(4200, toCoin);
    },

    debts() {
      rate = 2; wanderAmp = 6; wanderSpeed = 0.2;
      const words = debtWords();
      let i = 0;
      const ranges = [];
      words.forEach((pts, w) => {
        const from = i;
        for (const [x, y] of pts) set(i++, x, y, C.bad, 0.45, 2.3, 1);
        ranges.push([from, i, w]);
      });
      for (; i < N; i++) drift(i, 0.08);
      // each debt flickers on its own clock, like a note you keep re-reading
      tick = (t) => {
        for (const [a, b, w] of ranges) {
          const f = still ? 0.5 : 0.28 + 0.34 * (0.5 + 0.5 * Math.sin(t * 0.9 + w * 1.7));
          for (let k = a; k < b; k++) ta[k] = f;
        }
      };
      stagger(1.2);
    },

    ledger() {
      rate = 2; wanderAmp = 0; wanderSpeed = 0.1;
      const x0 = 40, x1 = 1240, y0 = 56, y1 = 676, cw = 120, rh = 44;
      let i = 0;
      for (let x = x0; x <= x1 && i < N; x += cw) for (let y = y0; y <= y1 && i < N; y += 7) set(i++, x, y, C.fg, 0.13, 1.7);
      for (let y = y0; y <= y1 && i < N; y += rh) for (let x = x0; x <= x1 && i < N; x += 7) set(i++, x, y, C.fg, 0.13, 1.7);
      // the cells nobody reconciled
      const cells = [[1, 1], [8, 2], [3, 11], [9, 12], [0, 7], [6, 13], [9, 6]];
      const ranges = [];
      cells.forEach(([cx, cy], k) => {
        const from = i;
        for (let n = 0; n < 70 && i < N; n++) set(i++, x0 + cx * cw + rnd(8, cw - 8), y0 + cy * rh + rnd(8, rh - 8), C.bad, 0.4, 2.2);
        ranges.push([from, i, k]);
      });
      for (; i < N; i++) drift(i, 0.05);
      tick = (t) => {
        for (const [a, b, k] of ranges) {
          const f = still ? 0.35 : 0.08 + 0.4 * Math.max(0, Math.sin(t * 1.1 + k * 2.1));
          for (let n = a; n < b; n++) ta[n] = f;
        }
      };
      stagger(1);
    },

    streams(slide, dim) {
      rate = 9; wanderAmp = 0; wanderSpeed = 0.1;
      const A = 1100, B = 1400, k = dim ? 0.55 : 1;
      for (let i = A + B; i < N; i++) drift(i, 0.06);
      tick = (t) => {
        const tt = still ? 0 : t;
        for (let i = 0; i < A + B; i++) {
          const top = i < A;
          const speed = top ? 55 : 150;
          const span = W + 120;
          const x = ((seedA[i] * span + tt * speed * (0.7 + seedB[i] * 0.6)) % span) - 60;
          const cy = top ? 205 : 545, spread = top ? 70 : 90;
          const y = cy + (seedB[i] - 0.5) * spread + Math.sin(x * 0.008 + seedA[i] * 6) * 10;
          const m = Math.min(1, Math.max(0, x / W));
          const c = top ? mix(C.orchid, C.blue, m) : (seedB[i] > 0.94 ? C.fuchsia : C.cyan);
          const edge = Math.min(1, Math.min(x + 60, W + 60 - x) / 160); // fade in and out at the edges
          set(i, x, y, c, (top ? 0.3 : 0.38) * k * edge * (0.5 + seedA[i] * 0.5), top ? 1.8 + seedB[i] : 2 + seedB[i] * 1.4);
        }
      };
      stagger(0.6);
    },

    read(slide) {
      rate = 7; wanderAmp = 26; wanderSpeed = 0.12;
      const target = slide.querySelector('.terminal pre, .terminal');
      const BEAM = 900;
      for (let i = BEAM; i < N; i++) drift(i, 0.1);
      tick = (t) => {
        if (!target) return;
        const b = boxOf(target);
        if (still) {
          for (let i = 0; i < BEAM; i++) set(i, b.x + seedA[i] * b.w, b.y + b.h + 3 + seedB[i] * 4, C.cyan, 0.7, 2);
          return;
        }
        const y = b.y + Math.min(1, ((t - sceneStart) * 0.3) % 1.4) * b.h;
        for (let i = 0; i < BEAM; i++) {
          const tail = seedA[i] * seedA[i];
          set(i, b.x - 12 + ((seedB[i] * 7.3) % 1) * (b.w + 24), y - tail * 60 + (seedB[i] - 0.5) * 5, C.cyan, 0.9 - tail * 0.8, 2.6 - tail);
        }
      };
      stagger(0.4);
    },

    pulse() {
      rate = 10; wanderAmp = 0; wanderSpeed = 0.1;
      const RING = 1500, ox = W + 80, oy = H * 0.55;
      for (let i = RING; i < N; i++) drift(i, 0.07);
      tick = (t) => {
        for (let i = 0; i < RING; i++) {
          const k = i % 3;
          const ph = still ? (k + 1) / 4 : ((t * 0.18 + k / 3) % 1);
          const r = 60 + ph * 1100;
          const ang = Math.PI * (0.62 + seedA[i] * 0.76);
          const jitter = (seedB[i] - 0.5) * 10;
          set(i, ox + Math.cos(ang) * (r + jitter), oy + Math.sin(ang) * (r + jitter) * 0.9,
            k === 0 ? C.cyan : k === 1 ? C.blue : C.orchid, 0.3 * (1 - ph) * (0.6 + seedB[i] * 0.4), 2);
        }
      };
      stagger(0.4);
    },

    swarm() {
      rate = 1.6; wanderAmp = 60; wanderSpeed = 0.3;
      for (let i = 0; i < N; i++) {
        const c = [C.cyan, C.fuchsia, C.orchid, C.blue][i % 4];
        set(i, homeX[i], homeY[i], c, 0.12 + seedB[i] * 0.22, 1.6 + seedA[i] * 2.2, 1);
      }
      stagger(1.2);
    },

    link() {
      rate = 3; wanderAmp = 3; wanderSpeed = 0.4;
      const used = assign(linkGroups(), 0, false);
      const RING = 800;
      for (let i = used + RING; i < N; i++) drift(i, 0.1);
      for (let i = 0; i < used; i++) wander[i] = 1;
      tick = (t) => {
        const tt = still ? 0 : t;
        const breathe = 1 + Math.sin(tt * 1.2) * 0.012;
        for (let i = 0; i < used; i++) {
          tx[i] = LINK.cx + (baseX[i] - LINK.cx) * breathe;
          ty[i] = LINK.cy + (baseY[i] - LINK.cy) * breathe;
        }
        for (let n = 0; n < RING; n++) {
          const i = used + n;
          const ang = seedA[i] * Math.PI * 2 + tt * 0.2;
          const rr = 250 + (seedB[i] - 0.5) * 30;
          const m = (Math.sin(ang) + 1) / 2;
          set(i, LINK.cx + Math.cos(ang) * rr, LINK.cy + Math.sin(ang) * rr, mix(C.fuchsia, C.cyan, m),
            0.25 + (1 - Math.abs(seedB[i] - 0.5) * 2) * 0.45, 1.9);
        }
      };
      stagger(1);
    },
  };

  const enter = (slide) => {
    if (!slide) return;
    timers.splice(0).forEach(clearTimeout);
    tick = null;
    owned = 0;
    const name = slide.dataset.stage || 'drift';
    current = name;
    sceneStart = now();
    if (name === 'streams-dim') scenes.streams(slide, true);
    else (scenes[name] || scenes.drift)(slide);
    if (still) settle();
  };

  // ---------- frame ----------
  const now = () => performance.now() / 1000;
  const slidesEl = document.querySelector('.reveal .slides');
  const slidesBox = () => {
    const r = slidesEl.getBoundingClientRect();
    return { left: r.left, top: r.top, scale: r.width / W || 1 };
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    mat.uniforms.uView.value.set(window.innerWidth, window.innerHeight);
    mat.uniforms.uDpr.value = dpr;
  };

  const target = (i, t) => {
    if (!wander[i]) return [tx[i], ty[i]];
    const amp = wanderAmp * wander[i], sp = wanderSpeed;
    return [
      tx[i] + Math.sin(t * sp * (0.7 + seedA[i]) + seedB[i] * 40) * amp,
      ty[i] + Math.cos(t * sp * (0.6 + seedB[i]) + seedA[i] * 23) * amp * 0.8,
    ];
  };

  const upload = () => {
    const s = slidesBox();
    mat.uniforms.uRect.value.set(s.left, s.top, s.scale);
    aPos.needsUpdate = aCol.needsUpdate = aSize.needsUpdate = aAlpha.needsUpdate = true;
    renderer.render(scene, camera);
  };

  // Settled frame, for the PDF and reduced motion.
  const settle = () => {
    for (let i = 0; i < N; i++) {
      col[i * 3] = tc[i * 3]; col[i * 3 + 1] = tc[i * 3 + 1]; col[i * 3 + 2] = tc[i * 3 + 2];
    }
    if (tick) tick(0);
    for (let i = 0; i < N; i++) {
      const [gx, gy] = target(i, 0);
      pos[i * 3] = gx; pos[i * 3 + 1] = gy;
      alpha[i] = ta[i]; size[i] = ts[i];
    }
    upload();
  };

  let last = now();
  const frame = () => {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    const t = now(), dt = Math.min(0.1, t - last); // a slow machine catches up instead of crawling
    last = t;
    if (tick) tick(t);
    const k = 1 - Math.exp(-rate * dt), kc = 1 - Math.exp(-2.4 * dt);
    const since = t - sceneStart;
    for (let i = 0; i < N; i++) {
      if (since < delay[i]) continue;
      const [gx, gy] = target(i, t);
      const dx = gx - pos[i * 3];
      // a particle that wrapped round a stream jumps instead of flying back across the slide
      if (Math.abs(dx) > 500 && (current === 'streams' || current === 'streams-dim')) {
        pos[i * 3] = gx; pos[i * 3 + 1] = gy; alpha[i] = 0;
      } else {
        pos[i * 3] += dx * k;
        pos[i * 3 + 1] += (gy - pos[i * 3 + 1]) * k;
      }
      if (i >= owned) {
        col[i * 3] += (tc[i * 3] - col[i * 3]) * kc;
        col[i * 3 + 1] += (tc[i * 3 + 1] - col[i * 3 + 1]) * kc;
        col[i * 3 + 2] += (tc[i * 3 + 2] - col[i * 3 + 2]) * kc;
      }
      alpha[i] += (ta[i] - alpha[i]) * kc;
      size[i] += (ts[i] - size[i]) * kc;
    }
    upload();
  };

  // ---------- go ----------
  resize();
  window.addEventListener('resize', () => { resize(); if (still) settle(); });
  Reveal.on('slidechanged', (e) => enter(e.currentSlide));
  Reveal.on('resize', () => { if (still) settle(); });
  // a slide transition moves the incoming slide; settle again once it is in place
  Reveal.on('slidetransitionend', () => { if (still) settle(); });
  (window.deckReady || Promise.resolve()).then(() => {
    enter(Reveal.getCurrentSlide());
    if (!still) requestAnimationFrame(frame);
  });
})();
