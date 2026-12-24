// Each case is a small page that a browser lays out. "out of order" cases must be found, with the CSS
// property that causes them. "in order" cases must not be reported.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { check } from "../src/check.js";

let browser;
before(async () => (browser = await chromium.launch()));
after(() => browser.close());

async function run(html, options = { widths: [800] }) {
  const page = await browser.newPage();
  await page.setContent(html.includes("<html") ? html : `<!doctype html><html lang="en"><title>t</title><body>${html}`);
  const result = await check(page, options);
  await page.close();
  return result;
}

const row = 'style="display:flex;gap:10px"';
const hiddenText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)";

// name, page, expected order on the screen, expected cause
const outOfOrder = [
  ["flex-direction: row-reverse", `<div style="display:flex;flex-direction:row-reverse"><p>One</p><p>Two</p><p>Three</p></div>`, ["Three", "Two", "One"], "flex-direction"],
  ["flex-direction: column-reverse", `<div style="display:flex;flex-direction:column-reverse"><p>One</p><p>Two</p></div>`, ["Two", "One"], "flex-direction"],
  ["order on one item", `<div ${row}><p>One</p><p>Two</p><p style="order:-1">Three</p></div>`, ["Three", "One", "Two"], "order"],
  ["flex-wrap: wrap-reverse", `<div style="display:flex;flex-wrap:wrap-reverse"><p style="width:100%">One</p><p style="width:100%">Two</p></div>`, ["Two", "One"], "flex-wrap"],
  ["grid placement in a grid of two rows", `<div style="display:grid;grid-template-columns:1fr 1fr"><p style="grid-area:1/2">One</p><p style="grid-area:1/1">Two</p><p>Three</p><p>Four</p></div>`, ["Two", "One"], "grid-area"],
  ["grid-template-areas", `<div style="display:grid;grid-template-areas:'side main'"><main style="grid-area:main"><p>Main text</p></main><aside style="grid-area:side"><p>Side text</p></aside></div>`, ["Side text", "Main text"], "grid-area"],
  ["grid-auto-flow: dense", `<div style="display:grid;grid-template-columns:1fr 1fr;grid-auto-flow:dense"><p>One</p><p style="grid-column:span 2">Two</p><p>Three</p></div>`, ["Three", "Two"], "grid-auto-flow"],
  ["absolute position", `<div style="position:relative;padding-top:60px"><p>Text</p><h2 style="position:absolute;top:0;margin:0">Title</h2></div>`, ["Title", "Text"], "position"],
  ["float: right", `<div><b style="float:right">First</b><b style="float:left">Second</b></div>`, ["Second", "First"], "float"],
  ["direction used to turn a row around", `<div style="display:flex;direction:rtl"><p style="direction:ltr;width:50%">One</p><p style="direction:ltr;width:50%">Two</p></div>`, ["Two", "One"], "direction"],
  ["negative margin", `<div><p style="margin:60px 0 0">One</p><p style="margin:-60px 0 0">Two</p></div>`, ["Two", "One"], "margin"],
  ["transform", `<div style="padding-top:60px"><p>One</p><p style="transform:translateY(-80px)">Two</p></div>`, ["Two", "One"], "transform"],
  ["the later part sits in another container", `<div style="position:relative;padding-top:60px"><section><p>One</p></section><section><div><p style="position:absolute;top:0;margin:0">Two</p></div></section></div>`, ["Two", "One"], "position"],
  ["items inside display: contents", `<div ${row}><div style="display:contents"><p style="order:2">One</p><p style="order:1">Two</p></div></div>`, ["Two", "One"], "order"],
  ["a picture with a name", `<div style="display:flex;flex-direction:column"><h2>Boots</h2><img alt="Red boots" width="50" height="50" style="order:-1"></div>`, ["Red boots", "Boots"], "order"],
  ["right-to-left page with a reversed row", `<!doctype html><html lang="ar" dir="rtl"><body><div style="display:flex;flex-direction:row-reverse;justify-content:flex-end"><p>واحد</p><p>اثنان</p></div>`, ["اثنان", "واحد"], "flex-direction"],
  ["content of a shadow tree", `<div><template shadowrootmode="open"><div style="display:flex;flex-direction:row-reverse"><slot name="a"></slot><slot name="b"></slot></div></template><p slot="a">One</p><p slot="b">Two</p></div>`, ["Two", "One"], "flex-direction"],
  ["a transition does not hide the cause", `<div ${row}><p>One</p><p style="order:-1;transition:all 9s">Two</p></div>`, ["Two", "One"], "order"],
];

for (const [name, html, onScreen, property] of outOfOrder) {
  test(`out of order: ${name}`, async () => {
    const { status, findings } = await run(html);
    assert.equal(status, "review");
    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0].screenOrder, onScreen);
    assert.deepEqual([...new Set(findings[0].causes.map((c) => c.property))], [property]);
  });
}

const inOrder = {
  "plain text": `<h1>Title</h1><p>One <a href="#">two</a> three</p><ul><li>Four</li><li>Five</li></ul>`,
  "two columns": `<div ${row}><div style="flex:1"><p>One</p><p>Two</p><p>Three</p></div><div style="flex:1"><p>Four</p><p>Five</p></div></div>`,
  "three columns of cards": `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">${[1, 2, 3, 4, 5].map((n) => `<article><img alt="Picture ${n}" width="60" height="${20 * n}"><h2>Card ${n}</h2><p>Text</p><a href="#">More</a></article>`).join("")}</div>`,
  "a grid filled column by column": `<div style="display:grid;grid-template-rows:auto auto auto;grid-auto-flow:column">${[1, 2, 3, 4, 5, 6].map((n) => `<p>${n}</p>`).join("")}</div>`,
  "text in CSS columns": `<div style="columns:3">${"<p>Some words that fill the column.</p>".repeat(9)}</div>`,
  "order that changes nothing": `<div ${row}><p style="order:1">One</p><p style="order:2">Two</p></div>`,
  "a reversed row that reading-flow follows": `<div style="display:flex;flex-direction:row-reverse;reading-flow:flex-visual"><p>One</p><p>Two</p></div>`,
  "aria-owns repairs the order": `<div ${row} aria-owns="b a"><p id="a" style="order:2">One</p><p id="b" style="order:1">Two</p></div>`,
  "a decorative picture on top": `<div style="display:flex;flex-direction:column"><h2>Title</h2><img alt="" width="50" height="50" style="order:-1"><p>Text</p></div>`,
  "content that is hidden from screen readers": `<div ${row}><p>One</p><p aria-hidden="true" style="order:-1">Two</p><p>Three</p></div>`,
  "visually hidden text": `<div style="position:relative;padding-top:40px"><p>One</p><p>Two</p><span style="${hiddenText};top:0">Only for screen readers</span></div>`,
  "a skip link outside the page": `<p>One</p><p>Two</p><a href="#" style="position:absolute;top:-100px">Skip</a>`,
  "text beside the first of several rows": `<div style="display:grid;grid-template-columns:1fr 100px"><h2 style="margin:0">Title</h2><img alt="Picture" width="90" height="120" style="grid-column:2;grid-row:1/3"><p>Text under the title</p></div>`,
  "a label above its field": `<div style="position:relative;padding-top:30px"><input id="i"><label for="i" style="position:absolute;top:0;left:0">Name</label></div>`,
  "a bar that sticks to the window": `<div style="position:fixed;bottom:0">Cookies</div><p style="height:2000px">One</p><p>Two</p>`,
  "a list that scrolls in its own box": `<div style="height:80px;overflow:auto">${"<p>Item</p>".repeat(20)}</div><p>After the list</p>`,
  "slides outside the visible part": `<div style="overflow:hidden;width:300px"><div style="display:flex;transform:translateX(-300px)"><p style="flex:0 0 300px">One</p><p style="flex:0 0 300px">Two</p></div></div><p>Three</p>`,
  "a right-to-left page": `<!doctype html><html lang="ar" dir="rtl"><body><div style="display:flex"><p>واحد</p><p dir="ltr">Two</p><p dir="ltr">Three</p></div><table><tr><td>١</td><td>٢</td></tr></table>`,
  "an Arabic part in an English page": `<p>English</p><div dir="rtl" lang="ar" style="display:flex"><p>واحد</p><p>اثنان</p></div>`,
  "text on top of a picture": `<div style="position:relative"><img alt="Sea" width="400" height="200"><h2 style="position:absolute;top:20px;left:20px">Summer</h2></div>`,
  "a floating picture with text around it": `<img alt="Sea" width="100" height="80" style="float:right"><p>Text beside it</p><p>More text</p>`,
  "the caption of a floating picture": `<figure style="float:right;margin:0"><img alt="Sea" width="100" height="80"><figcaption>A caption</figcaption></figure><p>Text beside it</p><p>More text</p>`,
  "a heading beside a tall floating picture": `<img alt="Sea" width="100" height="300" style="float:right"><p>Text</p><h2 style="overflow:hidden">Next part</h2><p>More text</p>`,
  "a chart with its scale read last": `<svg width="300" height="200"><text x="10" y="190">January</text><text x="0" y="20">100</text></svg><p>Text</p>`,
  "a table": `<table><tr><th>A</th><th>B</th></tr><tr><td rowspan="2">1</td><td>2</td></tr><tr><td>3</td></tr></table>`,
};

for (const [name, html] of Object.entries(inOrder)) {
  test(`in order: ${name}`, async () => {
    const result = await run(html);
    assert.deepEqual(result.findings, []);
    assert.equal(result.status, "nothing-found");
  });
}

test("says at which widths the order differs, and which rule does it", async () => {
  const { findings } = await run(
    `<style>
      .hero { display: flex; }
      @media (max-width: 600px) {
        .hero { flex-direction: column-reverse; }
      }
    </style><div class="hero"><h1>Title</h1><p>Text</p></div>`,
    { widths: [360, 480, 1000] },
  );
  assert.equal(findings.length, 1);
  assert.deepEqual(findings[0].widths, [360, 480]);
  const [cause] = findings[0].causes;
  assert.equal(cause.element, "div.hero");
  assert.equal(cause.rule.selector, ".hero");
  assert.equal(cause.rule.media, "(max-width: 600px)");
  assert.equal(cause.rule.line, 4);
});

test("names the rule that wins, not the last one", async () => {
  const { findings } = await run(`<style>.x { order: 2 !important } #a { order: 1 } p { order: 0 }</style>
    <div ${row}><p id="a" class="x">One</p><p>Two</p></div>`);
  assert.deepEqual(findings[0].causes.map((c) => [c.value, c.rule.selector]), [["2", ".x"]]);
});

test("every order of four items, in a row, a column and a right-to-left row", async () => {
  const items = ["A", "B", "C", "D"];
  const permutations = (list) => (list.length ? list.flatMap((x) => permutations(list.filter((y) => y !== x)).map((p) => [x, ...p])) : [[]]);
  for (const style of ["", "flex-direction:column", "direction:rtl"]) {
    const orders = permutations(items);
    assert.equal(orders.length, 24);
    const html = orders.map((seen) => `<div id="${seen.join("")}" style="display:flex;gap:9px;${style}">${items.map((x) => `<p style="order:${seen.indexOf(x)}">${x}</p>`).join("")}</div>`);
    const { findings } = await run(`<!doctype html><html lang="en" ${style.includes("rtl") ? 'dir="rtl"' : ""}><body>${html.join("")}`);
    assert.equal(findings.length, 23); // all but A, B, C, D
    for (const { name, readOrder, screenOrder } of findings) {
      const seen = [...name.replace("div#", "")];
      const isMoved = (x) => items.some((y) => x !== y && items.indexOf(x) < items.indexOf(y) !== seen.indexOf(x) < seen.indexOf(y));
      assert.deepEqual(screenOrder, seen.filter(isMoved));
      assert.deepEqual(readOrder, items.filter(isMoved));
    }
  }
});

test("the order on the screen of a grid with two rows is row by row", async () => {
  const at = ["2/2", "2/1", "1/2", "1/1"];
  const { findings } = await run(`<div style="display:grid;grid-template-columns:1fr 1fr">${at.map((a, i) => `<p style="grid-area:${a}">${4 - i}</p>`).join("")}</div>`);
  assert.deepEqual(findings[0].screenOrder, ["1", "2", "3", "4"]);
  assert.deepEqual(findings[0].readOrder, ["4", "3", "2", "1"]);
});

test("grid row and column from different rules: names a rule for the placement", async () => {
  const { findings } = await run(`<style>.r { grid-row: 1 } .c { grid-column: 1 } .d { grid-column: 2 }</style>
    <div style="display:grid;grid-template-columns:1fr 1fr"><p class="r d">One</p><p class="r c">Two</p></div>`);
  assert.deepEqual(findings[0].causes.map((c) => [c.value, c.rule.selector]), [["1 / 2", ".d"], ["1 / 1", ".c"]]);
});

test("counts a pattern that repeats as one finding", async () => {
  const card = `<div class="card"><h2>Title</h2><b>New</b></div>`;
  const { findings } = await run(`<style>.card { display: flex; flex-direction: column-reverse }</style>${card.repeat(3)}`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].containers.length, 3);
});

test("names only the element that matters", async () => {
  const { findings } = await run(`<div style="position:relative;padding-top:60px"><p style="position:relative;left:5px">One</p>
    <div class="card" style="position:relative;left:0">Two <b style="position:absolute;top:-60px">Three</b></div></div>`);
  assert.deepEqual(findings[0].causes.map((c) => c.element), ["b"]);
});

test("does not name a property when no single one is the cause", async () => {
  const { findings } = await run(`<div style="position:relative;display:flex;flex-direction:column;padding-top:200px">
    <p style="order:2">One</p><p style="order:1;transform:translateY(-100px)">Two</p></div>`);
  assert.equal(findings.length, 1);
  assert.deepEqual(findings[0].causes, []);
});

test("leaves the page as it was", async () => {
  const page = await browser.newPage();
  const html = `<div style="display:flex;flex-direction:row-reverse"><p>One</p><p class="x">Two</p></div>`;
  await page.setContent(html);
  const content = await page.content();
  await check(page, { widths: [500] });
  assert.equal(await page.content(), content);
  await page.close();
});

const notJudged = {
  frames: `<p>One</p><p>Two</p><iframe srcdoc="<p>x</p>"></iframe>`,
  canvases: `<p>One</p><p>Two</p><canvas></canvas>`,
  verticalText: `<p>One</p><p>Two</p><p style="writing-mode:vertical-rl">Three</p>`,
};
for (const [key, html] of Object.entries(notJudged)) {
  test(`never "nothing found" with ${key}`, async () => {
    const result = await run(html);
    assert.equal(result.status, "not-judged");
    assert.equal(result.widths[0].notJudged[key], 1);
  });
}

test("a page without content is not judged", async () => {
  assert.equal((await run("")).status, "not-judged");
  assert.equal((await run("<p>One</p>")).status, "not-judged");
});

test("ignore leaves parts out", async () => {
  const html = `<div class="chat" style="display:flex;flex-direction:row-reverse"><p>One</p><p>Two</p></div>
    <p>Three</p><p>Four</p><iframe></iframe>`;
  const result = await run(html, { widths: [800], ignore: ".chat, iframe" });
  assert.equal(result.status, "nothing-found");
  assert.equal(result.widths[0].compared, 2);
});
