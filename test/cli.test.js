// The program as a person runs it: output, exit codes and failures.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "sightorder-"));
const env = { ...process.env, NO_COLOR: "1" };
delete env.FORCE_COLOR; // the test runner sets it in a terminal
const run = (...args) =>
  new Promise((resolve) => {
    execFile("node", ["src/cli.js", ...args], { cwd: root, env }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
function pageFile(name, html) {
  const file = join(folder, name);
  writeFileSync(file, html);
  return file;
}

test("the README example has two findings", async () => {
  const { code, stdout } = await run("examples/shop.html", "--shot", join(folder, "shots"));
  assert.equal(code, 1);
  assert.match(stdout, /1\. section\.offer {2}at 360 px, not at 768, 1280 px/);
  assert.match(stdout, /on screen {2}Print the label → Pack the boots → Stick on the label → Hand it over/);
  assert.match(stdout, /order: 1 on p\.price {2}examples\/shop\.css:22 {2}@media \(max-width: 600px\) \.price/);
  assert.match(stdout, /2 places to review/);
  assert.ok(existsSync(join(folder, "shots", "order-360.png")));
});

test("a page without a difference is never called accessible", async () => {
  const { code, stdout } = await run(pageFile("fine.html", "<title>Fine</title><h1>One</h1><p>Two</p>"));
  assert.equal(code, 0);
  assert.match(stdout, /This is not a test of whether the page is accessible/);
});

test("a frame that was not read gives exit code 2, unless it is left out", async () => {
  const { code, stdout } = await run("examples/map.html");
  assert.equal(code, 2);
  assert.match(stdout, /Not judged: 1 embedded frame/);
  assert.equal((await run("examples/map.html", "--ignore", "iframe")).code, 0);
});

test("--json", async () => {
  const { code, stdout } = await run("examples/shop.html", "--json", "--width", "360");
  const report = JSON.parse(stdout);
  assert.equal(code, 1);
  assert.equal(report.status, "review");
  assert.deepEqual(report.findings[0].widths, [360]);
});

test("a page cannot send control characters to the terminal", async () => {
  const text = "\u001b[31mred\u202e";
  const { stdout } = await run(pageFile("evil.html", `<meta charset="utf-8"><title>${text}</title><div style="display:flex;flex-direction:row-reverse"><p>${text}</p><p>b</p></div>`));
  assert.match(stdout, /1 place to review/);
  assert.doesNotMatch(stdout, /[\u001b\u202e]/);
});

test("a style sheet with a name that is not an address", async () => {
  const { code, stdout } = await run(pageFile("named.html", `<style>.x { order: 1 }\n/*# sourceURL=a.css */</style><div style="display:flex"><p class="x">a</p><p>b</p></div>`));
  assert.equal(code, 1);
  assert.match(stdout, /order: 1 on p\.x {2}.*a\.css:1 {2}\.x/);
});

test("the name of a style sheet cannot control the terminal or stop the report", async () => {
  for (const name of ["file:///tmp/%1b]0;PWNED%07%1b[31mx.css", "file://evil/x.css", "file:///a%2Fb.css", "http://[bad/x.css"]) {
    const { code, stdout } = await run(pageFile("name.html", `<style>.w{display:flex}.b{order:-1}\n/*# sourceURL=${name} */</style><div class="w"><p>Alpha</p><p class="b">Beta</p></div>`));
    assert.equal(code, 1, name);
    assert.match(stdout, /1 place to review/);
    assert.doesNotMatch(stdout, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
  }
});

test("a page that never answers ends with exit code 2", { timeout: 40_000 }, async () => {
  const loops = ["addEventListener('load', () => setTimeout(() => { for (;;); }, 700))", "addEventListener('resize', () => { for (;;); })"];
  for (const loop of loops) {
    const { code, stderr } = await run(pageFile("loop.html", `<p>One</p><p>Two</p><script>${loop}</script>`), "--timeout", "4");
    assert.equal(code, 2);
    assert.match(stderr, /no answer within 4 seconds/);
  }
});

test("scripts of the page cannot change the answer", async () => {
  const { code } = await run(pageFile("patched.html", `<div style="display:flex;flex-direction:row-reverse"><p>a</p><p>b</p></div>
    <script>window.getComputedStyle = () => ({}); Element.prototype.getBoundingClientRect = () => ({}); Range.prototype.getClientRects = () => []</script>`));
  assert.equal(code, 1);
});

test("a failed page load is not a result", async () => {
  const server = createServer((_, response) => response.writeHead(404).end("<p>Not</p><p>found</p>")).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { code, stdout, stderr } = await run(`http://127.0.0.1:${server.address().port}/`);
  server.close();
  assert.equal(code, 2);
  assert.equal(stdout, "");
  assert.match(stderr, /the server answered 404/);
});

test("wrong use gives exit code 2 and one line that says why", async () => {
  for (const [args, message] of [
    [[], /give one URL or HTML file/],
    [["missing.html"], /no such file/],
    [["examples"], /is a folder/],
    [["package.json"], /not an HTML page/],
    [["examples/shop.html", "--width", "wide"], /--width takes whole numbers/],
    [["examples/shop.html", "--ignore", "p["], /--ignore|not a valid selector/],
    [["examples/shop.html", "--nope"], /Unknown option/],
  ]) {
    const { code, stderr } = await run(...args);
    assert.equal(code, 2, args.join(" "));
    assert.match(stderr, message);
  }
});
