// Render at final pixel size with the project's variable fonts and tab fixture.
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const bun = "../../node_modules/.bun/";
const pw = fs.readdirSync(bun).find((s) => s.startsWith("playwright@"));
const { chromium } = require(bun + pw + "/node_modules/playwright");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const font = (name, family) => {
    const file =
      "../../apps/web/node_modules/@fontsource-variable/" +
      name +
      "/files/" +
      name +
      "-latin-wght-normal.woff2";
    return (
      "@font-face{font-family:" +
      family +
      ";font-weight:200 900;src:url(data:font/woff2;base64," +
      fs.readFileSync(file).toString("base64") +
      ")}"
    );
  };
  await page.setContent(
    "<style>" +
      font("besley", "Besley") +
      font("atkinson-hyperlegible-next", "Atkinson") +
      "</style><canvas width=1920 height=1080></canvas>",
  );
  const data = JSON.parse(fs.readFileSync("../../brag-output/work/data.json"));
  const plates = await page.evaluate(async ({ original, easy }) => {
    await Promise.all(["650 120px Besley", "700 60px Atkinson"].map((f) => document.fonts.load(f)));
    await document.fonts.ready;
    const c = document.querySelector("canvas"),
      ctx = c.getContext("2d");
    const paper = "#fbf6ec",
      ink = "#19241e",
      rust = "#bb4507",
      gold = "#ff982e";
    const files = {},
      tabs = {};
    function save(name) {
      files[name] = c.toDataURL().split(",")[1];
    }
    function box(x, y, w, h, color, r = 0) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fill();
    }
    function type(str, x, y, size, color, font = "Besley", weight = 650, align = "left") {
      ctx.font = weight + " " + size + "px " + font;
      ctx.letterSpacing = (font === "Besley" ? -size * 0.022 : 0) + "px";
      ctx.fillStyle = color;
      ctx.textAlign = align;
      const w = ctx.measureText(str).width;
      if (align === "left" && x + w > 1870) throw Error(str + " overflows");
      ctx.fillText(str, x, y);
      return x + w;
    }
    function tab(id, notes, first, step, x0, dx, size, active) {
      const line = active ? "#a69d89" : "#c0baaf";
      for (let j = 0; j < 6; j++) box(96, first + step * j - 1, 1728, 3, line);
      for (const x of [96, 1820]) box(x, first, 4, 5 * step + 2, line);
      const marks = [];
      for (const [, beat, strings] of notes) {
        for (const [s, n] of strings) {
          const x = x0 + beat * dx,
            y = first + (s - 1) * step;
          const r = Math.floor(size * 0.422);
          box(x - r, y - r, 2 * r, 2 * r, paper);
          type(
            String(n),
            x,
            y + size * 0.336,
            size,
            active ? ink : "#827e76",
            "Atkinson",
            750,
            "center",
          );
          marks.push({ x, y, beat, r });
        }
      }
      if (active) tabs[id] = { first, step, x0, dx, marks };
    }
    box(0, 0, 1920, 1080, paper);
    type("Hear a song.", 96, 198, 143, ink);
    type("See how to play it.", 96, 378, 143, rust);
    type("Fretsight", 1824, 156, 64, ink, "Besley", 720, "right");
    tab(
      "intro",
      original.flat().filter((n) => n[0] === 2),
      516,
      88,
      326,
      94,
      82,
      true,
    );
    box(125, 566, 114, 346, paper);
    for (let j = 0; j < 3; j++)
      type("TAB"[j], 182, 648 + 119 * j, 100, ink, "Atkinson", 800, "center");
    save("intro");
    for (const after of [false, true]) {
      const id = after ? "easy" : "original";
      box(0, 0, 1920, 1080, paper);
      const right = type("Same chorus.", 92, 136, 100, ink);
      type(" Easier picking.", right, 136, 100, rust);
      type("96 BPM", 1824, 126, 44, ink, "Atkinson", 700, "right");
      for (const lower of [false, true]) {
        const active = lower === after,
          y = lower ? 640 : 211;
        const label = lower ? "Coach’s version" : "Original";
        if (active) {
          ctx.beginPath();
          ctx.moveTo(98, y);
          ctx.lineTo(98, y + 38);
          ctx.lineTo(129, y + 19);
          ctx.fillStyle = rust;
          ctx.fill();
        }
        type(label, 150, y + 36, 50, active ? rust : "#6e7067", "Atkinson", 720);
        tab(
          id,
          (lower ? easy : original.flat()).filter((n) => n[0] === 9),
          y + 94,
          51,
          188,
          101,
          54,
          active,
        );
      }
      save(id);
    }
    c.height = 467;
    box(0, 0, 1920, 467, "#111b16");
    type("Hear a song.", 96, 198, 143, "#f6f3e7");
    type("Fretsight", 1824, 156, 64, gold, "Besley", 720, "right");
    save("hook");
    c.height = 904;
    box(0, 0, 1920, 904, "#111b16");
    type("Hear a song. See how to play it.", 180, 505, 79, "#f6f3e7");
    type("Free to self-host, source on GitHub.", 180, 616, 60, "#c4cec0", "Atkinson", 520);
    box(180, 693, 1140, 130, "#fc9329", 20);
    type("github.com/jondmarien/fretsight", 222, 779, 66, "#271b11", "Atkinson", 730);
    save("outro");
    c.width = 960;
    c.height = 1080;
    for (const [id, lines, bg, fg, accent] of [
      ["shapes", ["Same chord.", "New shape."], "#111b16", paper, gold],
      ["tuning", ["Choose a", "tuning", "and capo."], "#f28e2d", "#2a1c10", "#2a1c10"],
      ["tuner", ["Check each", "string with", "the tuner."], "#111b16", paper, gold],
      ["phone", ["Take it", "with you."], "#dce8de", ink, rust],
    ]) {
      box(0, 0, 960, 1080, bg);
      lines.forEach((line, i) =>
        type(
          line,
          80,
          570 + (i - (lines.length - 1) / 2) * 135,
          110,
          i === lines.length - 1 ? accent : fg,
        ),
      );
      save(id);
    }
    c.width = 1920;
    c.height = 226;
    for (const [id, a, b, bg, fg, hi] of [
      ["file", "A link, a file, ", "or your mic.", "#101b17", "#f6f3e7", gold],
      ["analysis", "Fretsight ", "writes the tab.", "#101b17", "#f6f3e7", gold],
      ["score", "Get the ", "chords and tab.", "#101b17", "#f6f3e7", gold],
      ["chord", "See the ", "next chord coming.", "#101b17", "#f6f3e7", gold],
      ["mute", "Mute ", "the guitar.", "#101b17", "#f6f3e7", gold],
      ["play", "Play along ", "with the band.", "#f28e2d", "#211910", "#211910"],
      ["prompts", "Ask the coach ", "about your song.", "#102e51", "#f6f3e7", "#acd3ff"],
      ["ask", "Too fast? ", "Simplify the chorus.", "#102e51", "#f6f3e7", "#acd3ff"],
      ["preview", "Preview ", "the coach’s changes.", "#102e51", "#f6f3e7", "#acd3ff"],
      ["accept", "Keep the edit ", "or discard it.", "#102e51", "#f6f3e7", "#acd3ff"],
    ]) {
      box(0, 0, 1920, 226, bg);
      const x = type(a, 60, 163, 98, fg);
      type(b, x, 163, 98, hi);
      save(id);
    }
    return { files, tabs };
  }, data);
  for (const [name, png] of Object.entries(plates.files))
    fs.writeFileSync(name + ".png", Buffer.from(png, "base64"));
  fs.writeFileSync("tabs.json", JSON.stringify(plates.tabs));
} finally {
  await browser.close();
}
