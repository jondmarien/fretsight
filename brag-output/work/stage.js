/* oxlint-disable -- one-off script for the launch video, not part of the app */
"use strict";
const $ = (s) => document.querySelector(s);
const BEAT = 0.625,
  BAR = 2.5,
  S16 = BAR / 16;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const settle = (x) => 1 - Math.pow(2, -10 * clamp(x)) * (1 - clamp(x)); // the app's own easing, near enough
const inout = (x) => ((x = clamp(x)), x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const mix = (a, b, x) => a + (b - a) * x;

// ---- App frames
const FRAMES = {
  new: [1440, 810],
  status: [1440, 810],
  play: [1440, 810],
  shapes: [1440, 810],
  tuning: [1440, 810],
  tuner: [1440, 810],
  phone: [390, 844],
};
const F = {};
const doc = (f) => F[f].contentDocument,
  win = (f) => F[f].contentWindow;
const q = (f, sel) => doc(f).querySelector(/^[\w-]+$/.test(sel) ? `[data-testid="${sel}"]` : sel);
const click = (f, sel) => q(f, sel).click();

// ---- Camera. rect = card on the stage [left, top, width, height, radius]; view = what of the app it shows [centre x, centre y, width]
const FULL = [0, 0, 1920, 1080, 0],
  WIDE = [60, 232, 1800, 788, 26],
  TALL = [1000, 60, 800, 960, 30],
  PHONE = [1190, 60, 444, 960, 52];
const CAMERA = [
  { t: 5, f: "new", rect: WIDE, view: [616, 300, 1010], to: [616, 316, 960] },
  { t: 7.5, f: "status", rect: WIDE, view: [720, 380, 800], to: [720, 380, 730] },
  { t: 10, f: "play", rect: FULL, view: [720, 405, 1360], to: [720, 405, 1440], ease: 1 },
  { t: 12.5, f: "play", rect: WIDE, view: [372, 246, 746], to: [380, 246, 730], d: 0.5 },
  { t: 15, f: "play", rect: WIDE, view: [790, 476, 800], to: [985, 476, 800], d: 0.55 },
  { t: 20, f: "play", rect: WIDE, view: [370, 648, 740], to: [370, 648, 720], d: 0.45 },
  { t: 22.5, f: "play", rect: WIDE, view: [720, 317, 1440], to: [720, 312, 1418], d: 0.5 },
  { t: 25, f: "play", rect: WIDE, view: [370, 480, 740], to: [370, 480, 720] },
  { t: 28.75, f: "play", rect: WIDE, view: [905, 303, 1070], to: [905, 303, 1070], d: 0.55 },
  { t: 35, f: "shapes", rect: TALL, view: [1208, 440, 464], to: [1208, 452, 464] },
  { t: 36.25, f: "tuning", rect: TALL, view: [1208, 300, 464], to: [1208, 312, 464] },
  { t: 37.5, f: "tuner", rect: TALL, view: [720, 420, 580], to: [720, 420, 564] },
  { t: 38.75, f: "phone", rect: PHONE, view: [195, 422, 390], to: [195, 422, 390] },
  { t: 40, f: null },
];
function camera(t) {
  let i = CAMERA.length - 1;
  while (i >= 0 && CAMERA[i].t > t) i--;
  const k = CAMERA[i];
  if (!k?.f) return null;
  const end = CAMERA[i + 1].t,
    along = (key, u) => key.view.map((v, j) => mix(v, key.to[j], u));
  const u = (t - k.t) / (end - k.t);
  let view = along(k, k.ease ? settle(u) : u),
    rect = k.rect;
  if (k.d) {
    const p = CAMERA[i - 1],
      x = inout((t - k.t) / k.d),
      from = along(p, 1);
    view = view.map((v, j) => mix(from[j], v, x));
    if (p.rect !== FULL) rect = rect.map((v, j) => mix(p.rect[j], v, x));
  }
  const s = rect[2] / view[2];
  return { f: k.f, rect, s, x: rect[2] / 2 - view[0] * s, y: rect[3] / 2 - view[1] * s };
}
let cam = null;
function place(t) {
  cam = camera(t);
  const card = $("#card");
  card.style.display = $("#shade").style.display = cam ? "block" : "none";
  for (const [name, el] of Object.entries(F)) {
    const on = cam?.f === name;
    el.style.transform = on
      ? `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`
      : "translate(-9000px,0)";
  }
  if (!cam) return;
  const [l, tp, w, h, r] = cam.rect;
  card.style.borderRadius = r + "px";
  Object.assign(card.style, { left: l + "px", top: tp + "px", width: w + "px", height: h + "px" });
  Object.assign($("#shade").style, {
    left: l + 3 + "px",
    top: tp + 3 + "px",
    width: w - 6 + "px",
    height: h - 6 + "px",
    borderRadius: r + "px",
  });
}
/** The middle of something in the app, on the stage. */
function spot(sel, dx = 0.5, dy = 0.5) {
  const el = q(cam.f, sel);
  if (!el) return null;
  const b = el.getBoundingClientRect();
  return [
    cam.rect[0] + cam.x + (b.left + b.width * dx) * cam.s,
    cam.rect[1] + cam.y + (b.top + b.height * dy) * cam.s,
  ];
}

// ---- Background and captions
const BG = [
  [0, "--dark"],
  [2.5, "--paper"],
  [5, "--dark"],
  [22.5, "--now"],
  [25, "--blue"],
  [35, "--dark"],
  [36.25, "--now"],
  [37.5, "--dark"],
  [38.75, "--room"],
  [40, "--dark"],
];
const CAPS = [
  { t: 5, e: 7.5, l: ["A link, a file, or your <em>microphone.</em>"] },
  { t: 7.5, e: 10, l: ["It listens, then <em>writes the tab.</em>"] },
  { t: 12.5, e: 15, l: ["The chord now. <em>The chord next.</em>"] },
  { t: 15, e: 20, l: ["Every note and <em>every word.</em>"] },
  { t: 20, e: 22.5, l: ["Take the <em>guitar</em> out."] },
  {
    t: 22.5,
    e: 25,
    l: ["Now <em>you</em> are the guitar."],
    c: "--onnow",
    hl: "oklch(.99 .02 90)",
  },
  { t: 25, e: 27.5, l: ["Too hard? <em>Say so.</em>"], hl: "var(--sky)" },
  { t: 27.5, e: 30, l: ["The coach <em>rewrites the tab.</em>"], hl: "var(--sky)" },
  { t: 30, e: 35, l: ["Same chorus. <em>Fewer notes.</em>"], hl: "var(--sky)" },
  { t: 35, e: 36.25, big: 1, l: ["Shapes your", "<em>hand</em> likes."] },
  {
    t: 36.25,
    e: 37.5,
    big: 1,
    l: ["Any six-string", "<em>tuning.</em>"],
    c: "--onnow",
    hl: "oklch(.99 .02 90)",
  },
  { t: 37.5, e: 38.75, big: 1, l: ["A tuner that", "<em>listens.</em>"] },
  {
    t: 38.75,
    e: 40,
    big: 1,
    l: ["And on", "<em>your phone.</em>"],
    c: "--ink",
    hl: "oklch(.53 .155 45)",
  },
];
let shown = null;
function caption(t) {
  const c = CAPS.find((x) => t >= x.t - 1e-6 && t < x.e - 1e-6) ?? null,
    el = $("#cap");
  if (c !== shown) {
    shown = c;
    el.innerHTML = c ? c.l.map((x) => `<div class="ln"><span>${x}</span></div>`).join("") : "";
    if (c) {
      el.style.color = `var(${c.c ?? "--cream"})`;
      el.style.setProperty("--hl", c.hl ?? "var(--now)");
      el.style.fontSize = c.big ? "108px" : "101px";
      el.style.top = c.big ? "376px" : "62px";
      el.style.lineHeight = c.big ? 1.12 : 1.1;
      el.style.left = c.big ? "84px" : "64px";
    }
  }
  if (c)
    el.querySelectorAll(".ln>span").forEach((s, i) => {
      const x = settle((t - c.t - i * 0.05 + (c.big ? 0.26 : 0)) / 0.34);
      s.style.transform = `translateY(${(1 - x) * 112}%)`;
    });
}

// ---- Strings
const NS = "http://www.w3.org/2000/svg",
  svg = $("#strings");
const SY = (s) => 552 + (s - 1) * 83,
  X0 = 330,
  X1 = 1810,
  XAT = (g) => mix(X0, X1, g / 16);
let NOTES = [],
  DIGITS = [];
const mk = (n, a) => {
  const e = document.createElementNS(NS, n);
  for (const k in a) e.setAttribute(k, a[k]);
  svg.append(e);
  return e;
};
const lines = [1, 2, 3, 4, 5, 6].map((s) => ({
  s,
  halo: mk("path", { stroke: "none" }),
  line: mk("path", { fill: "none", "stroke-linecap": "round" }),
}));
const tabG = document.createElementNS(NS, "g");
svg.append(tabG);
const cursor = mk("rect", { y: 508, height: 508, width: 9, rx: 4, fill: "oklch(.6 .19 42)" });
function build(D) {
  NOTES = [];
  DIGITS = [];
  for (const [, g, ns] of D.original[1])
    for (const [s] of ns) NOTES.push({ t: g * S16, s, x: XAT(g) });
  for (const [, g, ns] of D.original[2])
    for (const [s, fret] of ns) {
      NOTES.push({ t: BAR + g * S16, s, x: XAT(g) });
      DIGITS.push({ t: BAR + g * S16, s, x: XAT(g), fret });
    }
  [6, 5, 4, 3, 2, 1].forEach((s, i) => NOTES.push({ t: 40 + i * 0.016, s, x: 960, big: 1 }));
  const add = (n, a, txt) => {
    const e = document.createElementNS(NS, n);
    for (const k in a) e.setAttribute(k, a[k]);
    if (txt != null) e.textContent = txt;
    tabG.append(e);
    return e;
  };
  add("rect", { x: 96, y: SY(1) - 2, width: 5, height: 424, fill: "oklch(.45 .025 65)" });
  ["T", "A", "B"].forEach((c, i) =>
    add(
      "text",
      {
        x: 172,
        y: SY(1) + 122 + i * 118,
        "font-family": "Atkinson",
        "font-weight": 600,
        "font-size": 118,
        "text-anchor": "middle",
        fill: "#2b251e",
      },
      c,
    ),
  );
  DIGITS.forEach((d) => {
    d.g = add("g", {});
    const r = document.createElementNS(NS, "rect");
    for (const [k, v] of Object.entries({
      x: -30,
      y: -36,
      width: 60,
      height: 72,
      fill: "oklch(.975 .014 88)",
    }))
      r.setAttribute(k, v);
    const x = document.createElementNS(NS, "text");
    for (const [k, v] of Object.entries({
      y: 27,
      "font-family": "Atkinson",
      "font-weight": 650,
      "font-size": 78,
      "text-anchor": "middle",
    }))
      x.setAttribute(k, v);
    x.textContent = d.fret;
    d.g.append(r, x);
    d.txt = x;
  });
}
function strings(t) {
  const hook = t < 5,
    tab = t >= 2.5 && t < 5,
    end = t >= 40;
  svg.style.display = hook || end ? "block" : "none";
  if (!hook && !end) return;
  tabG.style.display = tab ? "" : "none";
  cursor.style.display = tab ? "" : "none";
  for (const { s, line, halo } of lines) {
    const Y = end ? ENDY(s) : SY(s),
      xa = tab ? 96 : -20,
      xb = tab ? 1940 : 1940,
      L = 1960;
    let amp = 0,
      f = 0,
      hot = 0;
    const live = NOTES.filter(
      (n) => n.s === s && n.t <= t + 1e-6 && t - n.t < 4.8 && n.t >= 40 === end,
    );
    const last = live.at(-1);
    if (last) {
      const d = t - last.t;
      amp =
        (last.big ? 26 : tab ? 11 : 25) *
        Math.exp(-d / (last.big ? 1.5 : 0.42)) *
        clamp(d / 0.012 + 0.35);
      f = Math.cos(2 * Math.PI * (9.5 + s * 1.3) * d);
      hot = Math.exp(-d / (last.big ? 1.6 : 0.3));
    }
    const w = (tab ? 3 : 3.2) + (tab ? 0 : (s - 1) * 1.35);
    const shape = (x) => {
      const u = (x + 20) / L;
      return Math.sin(Math.PI * u) + 0.22 * Math.sin(3 * Math.PI * u);
    };
    let d = "",
      up = "",
      dn = "";
    for (let i = 0; i <= 64; i++) {
      const x = mix(xa, xb, i / 64),
        e = shape(x) * amp;
      d += `${i ? "L" : "M"}${x.toFixed(1)} ${(Y + e * f).toFixed(2)}`;
      up += `${i ? "L" : "M"}${x.toFixed(1)} ${(Y - e).toFixed(2)}`;
      dn = `L${x.toFixed(1)} ${(Y + e).toFixed(2)}` + dn;
    }
    line.setAttribute("d", d);
    line.setAttribute("stroke-width", w);
    line.setAttribute(
      "stroke",
      `color-mix(in oklab, var(--now) ${(hot * 100).toFixed(1)}%, ${tab ? "oklch(.72 .03 82)" : end ? "oklch(.42 .018 160)" : "oklch(.6 .018 150)"})`,
    );
    halo.setAttribute("d", up + dn + "Z");
    halo.setAttribute("fill", "oklch(.755 .165 58)");
    halo.setAttribute("opacity", (hot * (tab ? 0.16 : 0.24)).toFixed(3));
  }
  if (tab) {
    const x = XAT(((t - 2.5) / BAR) * 16);
    cursor.setAttribute("x", x - 4);
    for (const d of DIGITS) {
      const a = t - d.t,
        on = a >= -1e-6;
      d.g.style.display = on ? "" : "none";
      if (!on) continue;
      const k = 1 + 0.55 * Math.exp(-a / 0.07);
      d.g.setAttribute("transform", `translate(${d.x} ${SY(d.s)}) scale(${k})`);
      d.txt.setAttribute("fill", a < 0.3 ? "oklch(.56 .19 42)" : "#2b251e");
    }
  }
}
const ENDY = (s) => 946 + (s - 1) * 21;

// ---- Pointer: [time it arrives, place on the stage at that moment, click?]
const at = (x, y) => () => [x, y],
  on = (sel, dx, dy) => () => spot(sel, dx, dy);
const POINTER = [
  {
    from: 5,
    to: 7.5,
    file: 1,
    keys: [
      [5, at(1990, 1000)],
      [6.35, on("drop-area", 0.6, 0.52)],
      [7.4, on("drop-area", 0.55, 0.5)],
    ],
    drop: 6.875,
  },
  {
    from: 20,
    to: 22.5,
    keys: [
      [20, at(1150, 700)],
      [20.52, on("source-guitarless", 0.6, 0.6)],
    ],
    clicks: [20.625],
  },
  {
    from: 25,
    to: 35,
    keys: [
      [25, at(1500, 950)],
      [26.75, on("coach-ask", 0.55, 0.6)],
      [27.5, on("coach-ask", 0.55, 0.6)],
      [28.0, on("proposal-preview", 0.4, 0.6)],
      [28.7, on("proposal-preview", 0.4, 0.6)],
      [29.85, on("preview-hear", 0.5, 0.6)],
      [30.4, on("preview-hear", 0.5, 0.6)],
      [31.4, at(1500, 1000)],
      [33.4, at(1500, 1000)],
      [34.25, on("preview-accept", 0.5, 0.6)],
    ],
    clicks: [26.875, 28.125, 30, 34.375],
  },
];
const memo = new Map();
function pointer(t) {
  const p = POINTER.find((x) => t >= x.from && t < x.to),
    ptr = $("#ptr"),
    ring = $("#ring"),
    file = $("#file");
  ptr.style.display = p ? "" : "none";
  file.style.display = "none";
  ring.style.display = "none";
  if (!p) return;
  const get = (k) => {
    const v = k[1]();
    if (v) memo.set(k, v);
    return v ?? memo.get(k) ?? [2100, 1200];
  };
  let i = p.keys.findLastIndex((k) => k[0] <= t);
  const a = get(p.keys[i]),
    next = p.keys[i + 1];
  let [x, y] = a;
  if (next) {
    const b = get(next),
      u = inout((t - p.keys[i][0]) / (next[0] - p.keys[i][0]));
    x = mix(a[0], b[0], u);
    y =
      mix(a[1], b[1], u) -
      Math.sin(Math.PI * u) * Math.min(40, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.08);
  }
  let press = 0;
  for (const c of p.clicks ?? []) {
    const d = t - c;
    press = Math.max(press, d > -0.07 && d < 0.13 ? 1 - Math.abs(d - 0.02) / 0.12 : 0);
    if (d >= 0 && d < 0.42) {
      const u = settle(d / 0.42);
      ring.style.display = "";
      ring.style.transform = `translate(${x - 60}px,${y - 60}px) scale(${0.25 + u * 0.95})`;
      ring.style.opacity = 1 - u;
    }
  }
  ptr.style.transform = `translate(${x - 9}px,${y - 5}px) scale(${1 - 0.16 * press})`;
  ptr.style.transformOrigin = "9px 5px";
  if (p.file) {
    const d = t - p.drop,
      k = d < 0 ? 1 : 1 - settle(d / 0.3);
    if (k > 0.02) {
      file.style.display = "";
      file.style.transformOrigin = "0 0";
      file.style.transform = `translate(${x + 26}px,${y + 34}px) rotate(${-3 * k}deg) scale(${k})`;
      file.style.opacity = k;
    }
  }
}

// ---- What happens in the app
const QUESTION = "Make the chorus easier to play";
const type = (f, sel, text) => {
  const el = q(f, sel),
    W = win(f),
    P = el.tagName === "TEXTAREA" ? W.HTMLTextAreaElement : W.HTMLInputElement;
  Object.getOwnPropertyDescriptor(P.prototype, "value").set.call(el, text);
  el.dispatchEvent(new W.Event("input", { bubbles: true }));
};
const ACTIONS = [
  {
    t: 6.25,
    f: "new",
    run: () => {
      const e = new (win("new").DragEvent)("dragover", { bubbles: true, cancelable: true });
      q("new", "drop-area").dispatchEvent(e);
    },
  },
  {
    t: 6.875,
    f: "new",
    run: () => {
      const W = win("new"),
        data = new W.DataTransfer();
      data.items.add(new W.File([new Uint8Array(4e6)], "Porch Light.wav", { type: "audio/wav" }));
      q("new", "drop-area").dispatchEvent(
        new W.DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }),
      );
    },
    until: () => q("new", "upload-progress"),
  },
  { t: 9, f: "play", run: () => click("play", "play") },
  { t: 20.625, f: "play", run: () => click("play", "source-guitarless") },
  { t: 24.6875, f: "play", run: () => click("play", "source-original") },
  {
    t: 25,
    f: "play",
    run: () => click("play", "toggle-coach"),
    until: () => q("play", "coach-input"),
  },
  // Two letters on every 32nd note
  ...Array.from({ length: Math.ceil(QUESTION.length / 2) }, (_, i) => ({
    t: 25.3125 + (i * BEAT) / 8,
    f: "play",
    run: () => type("play", "coach-input", QUESTION.slice(0, i * 2 + 2)),
  })),
  {
    t: 26.875,
    f: "play",
    run: () => click("play", "coach-ask"),
    until: () => win("play").__answer,
  },
  {
    t: 27.5,
    f: "play",
    run: () => win("play").__answer(),
    until: () => q("play", "proposal-preview"),
  },
  {
    t: 28.125,
    f: "play",
    run: () => click("play", "proposal-preview"),
    until: () => q("play", "score-change"),
  },
  {
    t: 28.75,
    f: "play",
    run: () => {
      const p = q("play", "score"),
        m = q("play", "score-change");
      p.scrollTo({
        top: p.scrollTop + m.getBoundingClientRect().top - p.getBoundingClientRect().top - 26,
        behavior: "smooth",
      });
    },
  },
  { t: 30, f: "play", run: () => click("play", "preview-hear") },
  {
    t: 34.375,
    f: "play",
    run: () => click("play", "preview-accept"),
    until: () => !q("play", "preview-bar"),
  },
  { t: 37, f: "phone", run: () => click("phone", "play") },
  {
    t: 35.5,
    f: "shapes",
    run: () => doc("shapes").querySelectorAll('[data-testid="shape-card"]')[2].click(),
  },
].sort((a, b) => a.t - b.t);
let done = 0;
const JOB = [
  [7.5, "separate", 0.14, 0.4],
  [8.125, "beats", 0.44, 0.52],
  [8.75, "chords", 0.58, 0.7],
  [9.375, "arrange", 0.82, 0.99],
];

// Frames advance only while somebody can see them, and a little before.
const LIVE = {
  new: [4.5, 7.5],
  status: [6.9, 10],
  play: [8.5, 35],
  shapes: [34.8, 36.25],
  tuning: [36, 37.5],
  tuner: [36.6, 38.75],
  phone: [36.5, 40],
};
async function seek(t, dt) {
  place(t);
  for (; done < ACTIONS.length && ACTIONS[done].t <= t + 1e-6; done++) {
    const a = ACTIONS[done];
    a.run();
    if (a.until) await win(a.f).__clock.until(a.until);
  }
  const j = JOB.findLast((x) => x[0] <= t);
  if (j) {
    const u = clamp((t - j[0]) / 0.55);
    win("status").__job = { stage: j[1], progress: mix(j[2], j[3], u) };
  }
  if (t > 36.5) win("tuner").__hz = 110 * Math.pow(2, mix(-34, 0, inout((t - 37.09) / 1.1)) / 1200);
  for (const [f, [a, b]] of Object.entries(LIVE))
    if (t >= a && t < b) await win(f).__clock.step(dt * 1000);
  $("#bg").style.background = `var(${BG.findLast((x) => x[0] <= t + 1e-6)[1]})`;
  const hook = t < 5;
  $("#hero").style.display = hook ? "" : "none";
  if (hook) {
    const paper = t >= 2.5;
    $("#hero").style.color = paper ? "#2b251e" : "var(--cream)";
    $("#h1").style.opacity = paper ? 0.42 : 1;
    const h2 = $("#h2");
    h2.style.visibility = paper ? "visible" : "hidden";
    h2.style.color = "oklch(.56 .18 45)";
  }
  strings(t);
  caption(t);
  pointer(t);
  const e = $("#end");
  e.style.display = t >= 40 ? "" : "none";
  if (t >= 40) {
    const up = (sel, d, y = 46) => {
      const x = settle((t - 40 - d) / 0.5),
        el = e.querySelector(sel);
      el.style.opacity = clamp(x * 1.6);
      el.style.transform = `translateY(${(1 - x) * y}px)`;
    };
    up(".mark", -0.12, 0);
    up(".name", -0.12, 60);
    up(".what", BEAT - 0.1);
    up(".how", BEAT * 2 - 0.1);
    up(".url", BEAT * 3 - 0.1);
  }
}
window.__stage = {
  async prepare(id, D) {
    window.__mock = { lyrics: D.lyrics, coach: D.coach };
    build(D);
    localStorage.clear();
    const path = {
      new: "/new",
      status: `/songs/${id}`,
      play: `/songs/${id}`,
      shapes: `/songs/${id}`,
      tuning: `/songs/${id}`,
      tuner: "/tuner",
      phone: `/songs/${id}`,
    };
    const wait = async (ok, what) => {
      for (let i = 0; i < 1500; i++) {
        try {
          if (ok()) return;
        } catch {}
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error("prepare: " + what);
    };
    for (const [f, [w, h]] of Object.entries(FRAMES)) {
      const el = document.createElement("iframe");
      el.name = f;
      el.width = w;
      el.height = h;
      F[f] = el;
      $("#card").append(el);
      el.src = path[f];
      await wait(
        () => el.contentWindow.__clock && el.contentDocument.querySelector("main,[data-testid]"),
        f,
      );
    }
    const drawn = (f) =>
      q(f, "score-sheet")?.querySelectorAll("svg").length > 2 && q(f, ".at-cursor-beat");
    for (const f of ["play", "shapes", "tuning", "phone"]) await wait(() => drawn(f), f + " score");
    await wait(() => q("status", "job-progress"), "status page");
    click("play", "lyrics-toggle");
    await wait(() => q("play", "lyrics"), "lyrics");
    click("shapes", "other-shapes");
    click("tuning", "open-tuning");
    await wait(() => q("shapes", "shape-card") && q("tuning", "[role=dialog],dialog"), "dialogs");
    doc("phone").documentElement.dataset.theme = "dark";
    await wait(() => q("tuner", "tuner"), "tuner");
    // The phone plays the bar that is heard then.
    await new Promise((r) => setTimeout(r, 1200));
    for (const f of Object.keys(F)) {
      const st = doc(f).createElement("style");
      st.textContent = "*{caret-color:transparent!important}";
      doc(f).head.append(st);
      win(f).__clock.freeze();
    }
    const jump = async (f, ms) => {
      q(f, "scrubber").step = "1";
      type(f, "scrubber", String(ms));
      await win(f).__clock.step(16);
    };
    await jump("play", 250);
    await jump("phone", 28250);
  },
  seek,
  F,
  q,
  win,
  doc,
};
