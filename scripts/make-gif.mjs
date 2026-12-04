// Renders docs/demo.gif from recorded ANSI output (real leakpath runs).
//
//   node scripts/make-gif.mjs <scenes.json> <out.gif> [still.png]
//
// scenes.json: [{ "command": "npx leakpath --live", "ansi": "scan.ansi", "hold": 3500 }, ...]
// Needs Playwright (Chromium) and ffmpeg. Not part of the published package.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [scenesPath, outGif, stillPng] = process.argv.slice(2);
const scenes = JSON.parse(readFileSync(scenesPath, "utf8"));
const base = dirname(resolve(scenesPath));

const FG = { 30: "#5c6370", 31: "#ef596f", 32: "#89ca78", 33: "#e5c07b", 34: "#61afef", 35: "#d55fde", 36: "#2bbac5", 37: "#abb2bf", 90: "#7f848e", 97: "#ffffff" };
const BG = { 41: "#e05561", 42: "#89ca78", 43: "#e5c07b" };

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function ansiToHtml(line) {
  let out = "";
  let st = { b: false, d: false, i: false, fg: null, bg: null };
  const parts = line.split(/(\x1b\[[0-9;]*m)/);
  for (const p of parts) {
    const m = /^\x1b\[([0-9;]*)m$/.exec(p);
    if (m) {
      for (const code of (m[1] || "0").split(";").map(Number)) {
        if (code === 0) st = { b: false, d: false, i: false, fg: null, bg: null };
        else if (code === 1) st.b = true;
        else if (code === 2) st.d = true;
        else if (code === 3) st.i = true;
        else if (code === 22) st.b = st.d = false;
        else if (code === 23) st.i = false;
        else if (code === 39) st.fg = null;
        else if (code === 49) st.bg = null;
        else if (FG[code]) st.fg = FG[code];
        else if (BG[code]) st.bg = BG[code];
      }
      continue;
    }
    if (!p) continue;
    const css = [
      st.fg ? `color:${st.fg}` : "",
      st.bg ? `background:${st.bg};color:${st.fg ?? "#1e2127"}` : "",
      st.b ? "font-weight:700" : "",
      st.d ? "opacity:.6" : "",
      st.i ? "font-style:italic" : "",
    ].filter(Boolean).join(";");
    out += css ? `<span style="${css}">${esc(p)}</span>` : esc(p);
  }
  return out;
}

function lineDiv(line) {
  const plain = line.replace(/\x1b\[[0-9;]*m/g, "");
  const indent = plain.length - plain.trimStart().length;
  const hang = /^\s+(CRITICAL|HIGH|MEDIUM|LOW|INFO)\b/.test(plain) ? indent + 9 : indent;
  return `<div class="l" style="padding-left:${hang}ch;text-indent:-${hang}ch">${ansiToHtml(line) || "&nbsp;"}</div>`;
}

const PROMPT = `<span style="color:#89ca78">~</span> <span style="color:#61afef">❯</span> `;

const html = `<!doctype html><html><head><style>
  html,body{margin:0;background:#0d1117}
  .win{width:1180px;height:700px;margin:10px;border-radius:10px;background:#1e2127;box-shadow:0 10px 30px rgba(0,0,0,.5);overflow:hidden;font-family:"JetBrains Mono",monospace;font-size:13.5px;line-height:1.5;color:#abb2bf}
  .bar{height:30px;background:#282c34;display:flex;align-items:center;padding-left:12px;gap:8px}
  .dot{width:12px;height:12px;border-radius:50%}
  .title{flex:1;text-align:center;color:#7f848e;font-family:Inter,sans-serif;font-size:12px;margin-right:60px}
  .term{padding:12px 18px;white-space:pre-wrap;word-break:break-word}
  .cursor{display:inline-block;width:8px;height:16px;background:#abb2bf;vertical-align:-3px}
</style></head><body><div class="win" id="win"><div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span><span class="title">leakpath — zsh</span></div><div class="term" id="term"></div></div></body></html>`;

const work = mkdtempSync(join(tmpdir(), "leakpath-gif-"));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 720 }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
const win = page.locator("#win");

const frames = [];
let n = 0;
async function frame(content, ms) {
  await page.evaluate((h) => {
    document.getElementById("term").innerHTML = h;
  }, content);
  const file = join(work, `f${String(n++).padStart(4, "0")}.png`);
  await win.screenshot({ path: file });
  frames.push({ file, ms });
  return file;
}

let lastStill;
for (const sc of scenes) {
  const out = readFileSync(join(base, sc.ansi), "utf8").replace(/\r/g, "").split("\n");
  while (out.length && out[out.length - 1].trim() === "") out.pop();
  if (sc.trimTop) while (out.length && out[0].replace(/\x1b\[[0-9;]*m/g, "").trim() === "") out.shift();

  await frame(`${PROMPT}<span class="cursor"></span>`, 600);
  for (let i = 2; i <= sc.command.length; i += 2) {
    await frame(`${PROMPT}${esc(sc.command.slice(0, i))}<span class="cursor"></span>`, 45);
  }
  await frame(`${PROMPT}${esc(sc.command)}<span class="cursor"></span>`, 450);

  const head = `<div class="l">${PROMPT}${esc(sc.command)}</div>`;
  const step = sc.linesPerFrame ?? 2;
  for (let i = step; i < out.length + step; i += step) {
    const shown = out.slice(0, Math.min(i, out.length));
    const ms = sc.pauseAt?.some((p) => shown.some((l) => l.includes(p)) && !out.slice(0, Math.max(0, i - step)).some((l) => l.includes(p))) ? 900 : sc.lineMs ?? 70;
    lastStill = await frame(head + shown.map(lineDiv).join(""), ms);
  }
  frames[frames.length - 1].ms = sc.hold ?? 3000;
  if (sc.still && stillPng) {
    await page.setViewportSize({ width: 1200, height: 720 });
    const hi = await browser.newPage({ viewport: { width: 1200, height: 720 }, deviceScaleFactor: 2 });
    await hi.setContent(html);
    await hi.evaluate(() => document.fonts.ready);
    await hi.evaluate((h) => {
      document.getElementById("term").innerHTML = h;
    }, head + out.map(lineDiv).join(""));
    await hi.locator("#win").screenshot({ path: stillPng });
    await hi.close();
  }
}
await browser.close();

// ffmpeg concat with per-frame durations, then a two-pass palette for a crisp GIF.
const list = frames.map((f) => `file '${f.file}'\nduration ${(f.ms / 1000).toFixed(3)}`).join("\n") + `\nfile '${frames[frames.length - 1].file}'\n`;
writeFileSync(join(work, "list.txt"), list);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "list.txt"), "-vf", "palettegen=stats_mode=diff:max_colors=128", join(work, "pal.png")]);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "list.txt"), "-i", join(work, "pal.png"), "-lavfi", "fps=12[x];[x][1:v]paletteuse=dither=none:diff_mode=rectangle", outGif]);
console.log(`wrote ${outGif} (${frames.length} frames)${stillPng ? ` and ${stillPng}` : ""}`);
void lastStill;
