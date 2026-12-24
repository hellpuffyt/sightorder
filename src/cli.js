#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, styleText } from "node:util";
import { chromium } from "playwright-core";
import { check, clean, DEFAULT_WIDTHS } from "./check.js";

const HELP = `Usage: sightorder <url or HTML file> [options]

Lists content that a screen reader reaches in a different order from the one on the screen.

  --width 360,768,1280   window widths to check (these are the defaults)
  --ignore SELECTOR      leave out what matches this CSS selector, for example "iframe, .chat"
  --shot FOLDER          save a picture of each width that has a finding
  --json                 print the result as JSON
  --timeout SECONDS      give up after this time (default 120)
  --channel NAME         use an installed browser instead: chrome or msedge
  --version, --help

Exit codes: 0 nothing found in what was compared, 1 something to review, 2 not judged or failed.
Nothing found does not mean that the page is accessible.`;

class UsageError extends Error {}

function readOptions() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      width: { type: "string" },
      ignore: { type: "string" },
      shot: { type: "string" },
      json: { type: "boolean" },
      channel: { type: "string" },
      timeout: { type: "string", default: "120" },
      version: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || values.version) return values;
  if (positionals.length !== 1) throw new UsageError("give one URL or HTML file");
  const [target] = positionals;
  let url;
  if (/^(https?|file):\/\//i.test(target)) url = target;
  else if (existsSync(target) && statSync(target).isDirectory()) throw new UsageError(`${target} is a folder: give an HTML file`);
  else if (existsSync(target)) url = pathToFileURL(target).href;
  else throw new UsageError(`no such file: ${target} (a web address starts with http:// or https://)`);
  const widths = values.width ? values.width.split(",").map(Number) : DEFAULT_WIDTHS;
  if (!widths.every((w) => Number.isInteger(w) && w >= 200 && w <= 10000)) {
    throw new UsageError("--width takes whole numbers from 200 to 10000, separated by commas");
  }
  if (!(Number(values.timeout) > 0 && Number(values.timeout) <= 86400)) throw new UsageError("--timeout takes a number of seconds");
  return { ...values, url, widths: [...new Set(widths)] };
}

async function open(browser, url) {
  const context = await browser.newContext({ reducedMotion: "reduce", deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
  const response = await page.goto(url, { waitUntil: "load", timeout: 30_000 });
  if (response && response.status() >= 400) throw new Error(`the server answered ${response.status()} for ${url}`);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); // some pages never go quiet
  const type = await page.evaluate("document.contentType");
  if (!/html/.test(type)) throw new Error(`${url} is not an HTML page (${type})`);
  return page;
}

const paint = (style, text) => styleText(style, text, { stream: process.stdout });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function placeOf(rule) {
  if (!rule) return "";
  if (!rule.source) return `  ${rule.selector}`;
  let file = rule.source;
  try {
    const { protocol, pathname } = new URL(file);
    file = protocol === "file:" ? relative(process.cwd(), fileURLToPath(file)) : basename(pathname) || pathname;
  } catch {} // the page can give a style sheet any name
  // Minified CSS is one long line, so the column matters there.
  const line = rule.line ? `:${rule.line}${rule.column > 200 ? `:${rule.column}` : ""}` : "";
  return `  ${clean(file)}${line}  ${rule.media ? `@media ${rule.media} ` : ""}${rule.container ? `@container ${rule.container} ` : ""}${rule.selector}`;
}

function print(report) {
  const all = report.widths.map((w) => w.width);
  for (const [i, finding] of report.findings.entries()) {
    const others = all.filter((w) => !finding.widths.includes(w));
    const where = others.length ? `at ${finding.widths.join(", ")} px, not at ${others.join(", ")} px` : `at ${finding.widths.join(", ")} px`;
    console.log(`${paint("yellow", `${i + 1}. ${finding.name}`)}  ${where}`);
    console.log(`   on screen  ${finding.screenOrder.slice(0, 6).join(" → ")}${finding.screenOrder.length > 6 ? " → …" : ""}`);
    console.log(`   read as    ${finding.readOrder.slice(0, 6).join(" → ")}${finding.readOrder.length > 6 ? " → …" : ""}`);
    for (const cause of finding.causes.slice(0, 4)) {
      console.log(`   ${paint("cyan", `${cause.property}: ${cause.value}`)} on ${cause.element}${placeOf(cause.rule)}`);
    }
    if (finding.causes.length > 4) console.log(`   and ${finding.causes.length - 4} more, see --json`);
    if (!finding.causes.length) console.log("   cause not pinned to one CSS property");
    const [first, ...alike] = finding.containers;
    console.log(paint("dim", `   ${first}${alike.length ? ` and ${alike.length} more like it` : ""}`));
    console.log();
  }

  const compared = report.widths.map((w) => w.compared);
  const [low, high] = [Math.min(...compared), Math.max(...compared)];
  console.log(`Compared ${low === high ? low : `${low} to ${high}`} pieces of content at ${all.join(", ")} px on "${report.title}".`);
  const notes = {
    frames: (n) => `${plural(n, "embedded frame")}: the content inside was not read`,
    canvases: (n) => `${plural(n, "canvas").replace("canvass", "canvases")}: what is drawn inside is not known`,
    verticalText: (n) => `${plural(n, "piece")} of vertical text`,
    changed: (n) => `${plural(n, "piece")} that changed during the check`,
    moving: (n) => `${plural(n, "piece")} that did not stop moving`,
  };
  for (const [key, note] of Object.entries(notes)) {
    const most = Math.max(...report.widths.map((w) => w.notJudged[key]));
    if (most) console.log(`Not judged: ${note(most)}.`);
  }
  if (low < 2) console.log("Not judged: there was not enough visible content to compare.");
  if (report.status === "review") {
    console.log(`${plural(report.findings.length, "place")} to review. A different order can be fine: read both and decide.`);
  } else if (report.status === "nothing-found") {
    console.log("No difference found. This is not a test of whether the page is accessible.");
  } else {
    console.log("No difference found in the rest, but the page could not be judged as a whole.");
  }
}

async function main() {
  const options = readOptions();
  if (options.help) return console.log(HELP);
  if (options.version) return console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version);
  if (options.shot) mkdirSync(options.shot, { recursive: true });
  // Many Linux systems forbid the browser sandbox to normal users, and Chromium then does not start.
  const browser = await chromium.launch({ channel: options.channel, chromiumSandbox: process.platform !== "linux", handleSIGINT: false });
  // process.exit() also ends the browser, even if a script of the page runs forever.
  process.once("SIGINT", () => process.exit(130));
  const deadline = setTimeout(() => {
    console.error(`sightorder: no answer within ${options.timeout} seconds, so the page was not judged (see --timeout)`);
    process.exit(2);
  }, Number(options.timeout) * 1000);
  try {
    const page = await open(browser, options.url);
    const shot = options.shot && ((width) => join(options.shot, `order-${width}.png`));
    const result = await check(page, { widths: options.widths, ignore: options.ignore, shot });
    const report = { url: clean(page.url()), title: clean(await page.title()), ...result };
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else print(report);
    process.exitCode = { review: 1, "nothing-found": 0, "not-judged": 2 }[report.status];
  } finally {
    await browser.close();
    clearTimeout(deadline);
  }
}

main().catch((error) => {
  const [first] = error.message.split("\n");
  console.error(`sightorder: ${clean(first)}`);
  if (/Executable doesn't exist/.test(error.message)) {
    console.error("Install the browser with: npx playwright-core install chromium-headless-shell");
  }
  if (error instanceof UsageError || error.code?.startsWith("ERR_PARSE_ARGS")) console.error("See sightorder --help.");
  process.exitCode = 2;
});
