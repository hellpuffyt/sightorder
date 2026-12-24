// Draws the pictures in docs/images from a real run: node tools/screenshots.mjs
// The terminal text is what the program printed, with its own colors. The page picture is what
// `--shot` saves, once with a light and once with a dark color scheme.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { check } from "../src/check.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const images = `${root}docs/images`;
const themes = {
  light: { back: "#ffffff", text: "#1f2328", dim: "#59636e", 33: "#7d4e00", 36: "#0a5f73" },
  dark: { back: "#0d1117", text: "#e6edf3", dim: "#9198a1", 33: "#e3b341", 36: "#76d9e6" },
};

function capture(...args) {
  const run = spawnSync("node", ["src/cli.js", ...args], { cwd: root, encoding: "utf8", env: { ...process.env, FORCE_COLOR: "1" } });
  return `$ sightorder ${args.join(" ")}\n${run.stdout}${run.stderr}$ echo $?\n${run.status}`;
}

const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
function terminal(text, theme, size = 14) {
  const colors = themes[theme];
  const html = escape(text)
    .replace(/\x1b\[(33|36)m/g, (_, code) => `<span style="color:${colors[code]}">`)
    .replace(/\x1b\[2m/g, `<span style="color:${colors.dim}">`)
    .replace(/\x1b\[(39|22)m/g, "</span>")
    .replace(/^\$ .*$/gm, "<b>$&</b>");
  return `<pre style="margin:0;padding:20px;width:max-content;max-width:110ch;white-space:pre-wrap;background:${colors.back};color:${colors.text};font:${size}px/1.5 Menlo,'DejaVu Sans Mono',monospace">${html}</pre>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1200, height: 800 } });
const shoot = async (html, name) => {
  await page.setContent(html);
  await page.locator("pre").screenshot({ path: `${images}/${name}.png` });
};

const found = capture("examples/shop.html");
const frame = capture("examples/map.html");
for (const theme of ["light", "dark"]) {
  await shoot(terminal(found, theme), `result-${theme}`);
  await shoot(terminal(frame, theme), `not-judged-${theme}`);
  const shop = await browser.newPage({ deviceScaleFactor: 2, colorScheme: theme });
  await shop.goto(new URL("../examples/shop.html", import.meta.url).href);
  const file = `${images}/page-${theme}.png`;
  await check(shop, { widths: [360], shot: () => file });
  await shop.close();
  // The window is 900 px high and the example is shorter: cut off the empty part.
  const picture = `data:image/png;base64,${readFileSync(file).toString("base64")}`;
  await page.setContent(`<pre style="margin:0;width:360px;height:550px;overflow:hidden"><img width="360" src="${picture}"></pre>`);
  await page.locator("pre").screenshot({ path: file });
}

const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
const first = found.split("\n").slice(0, 5).join("\n");
await card.setContent(`<body style="margin:0;padding:56px 60px;box-sizing:border-box;width:1280px;height:640px;overflow:hidden;background:${themes.dark.back};color:${themes.dark.text};font-family:system-ui,sans-serif">
  <div style="font-size:84px;font-weight:700;line-height:1">sightorder</div>
  <div style="font-size:34px;color:${themes.dark.dim};margin:20px 0 44px">Is the page read in the order people see it?</div>
  <div style="margin-left:-20px">${terminal(first, "dark", 22).replace("max-width:110ch", "")}</div>`);
await card.screenshot({ path: `${images}/social-preview.png` });
await browser.close();
