import { compareOrder, settle } from "./page.js";

export const DEFAULT_WIDTHS = [360, 768, 1280];
const HEIGHT = 900;

// Read as one piece, whatever is inside them.
const WHOLE = new Set([
  "textbox", "searchbox", "combobox", "listbox", "slider", "spinbutton", "checkbox", "radio", "switch",
  "image", "meter", "progressbar", "Date", "DateTime", "InputTime", "ColorWell",
]);
const SKIPPED = new Set(["InlineTextBox", "ListMarker", "LineBreak", "Iframe", "Canvas"]);

/** The pieces of content in the order of the accessibility tree. */
function piecesOf(nodes) {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const pieces = [];
  const visit = (node) => {
    const role = node.role?.value;
    if (SKIPPED.has(role)) return;
    const label = (node.name?.value ?? "").trim();
    const isWhole = !node.ignored && (WHOLE.has(role) || role === "StaticText");
    const before = pieces.length;
    if (!isWhole) for (const id of node.childIds ?? []) if (byId.has(id)) visit(byId.get(id));
    if (pieces.length > before || node.ignored || !node.backendDOMNodeId || !node.parentId) return;
    if (role === "StaticText" ? label : isWhole || label) {
      pieces.push({ id: node.backendDOMNodeId, label: label || `(${role} without a name)` });
    }
  };
  const root = nodes.find((node) => !node.parentId);
  if (root) visit(root);
  return pieces;
}

/** Text from a page goes to a terminal: drop control and invisible formatting characters. */
export const clean = (text) => text.replace(/\p{C}+/gu, " ").replace(/\s+/g, " ").trim();
const short = (text) => {
  const letters = [...clean(text)];
  return letters.length > 40 ? `${letters.slice(0, 39).join("").trim()}…` : letters.join("");
};

// The properties, shorthands included, that can set each longhand.
const SETS = {
  "flex-direction": /^flex-(direction|flow)$/,
  "flex-wrap": /^flex-(wrap|flow)$/,
  "grid-auto-flow": /^grid(-auto-flow)?$/,
  "grid-template-areas": /^grid(-template(-areas)?)?$/,
};
for (const side of ["top", "right", "bottom", "left"]) {
  const axis = /top|bottom/.test(side) ? "block" : "inline";
  SETS[side] = new RegExp(`^(${side}|inset(-${side}|-${axis})?)$`);
  SETS[`margin-${side}`] = new RegExp(`^margin(-${side}|-${axis})?$`);
}
for (const line of ["row", "column"]) {
  for (const end of ["start", "end"]) SETS[`grid-${line}-${end}`] = new RegExp(`^grid-(area|${line}(-${end})?)$`);
}

/** `margin-inline-start` is `margin-left`, or `margin-right` in right-to-left text. */
function physical(name, direction) {
  const [left, right] = direction === "rtl" ? ["right", "left"] : ["left", "right"];
  const sides = { "block-start": "top", "block-end": "bottom", "inline-start": left, "inline-end": right };
  return name.replace(/(?<=^(?:margin|inset)-)(block|inline)-(start|end)$/, (logical) => sides[logical]);
}

/** The declarations that give the longhands of a cause their value, each once. */
async function declarationsFor(session, sheets, objectId, longhands, direction) {
  const { nodeId } = await session.send("DOM.requestNode", { objectId });
  const styles = await session.send("CSS.getMatchedStylesForNode", { nodeId });
  const sources = (styles.matchedCSSRules ?? []).filter(({ rule }) => rule.origin === "regular");
  if (styles.inlineStyle) sources.push({ rule: { style: styles.inlineStyle } });
  const declared = sources.flatMap(({ rule, matchingSelectors }) =>
    rule.style.cssProperties
      .filter((p) => p.range && !p.disabled && p.parsedOk !== false) // without a range: made from a shorthand
      .map((declaration) => ({ rule, matchingSelectors, declaration })),
  );
  const winners = new Set();
  for (const longhand of longhands) {
    const setting = declared.filter(({ declaration }) => {
      const name = physical(declaration.name, direction);
      return SETS[longhand]?.test(name) ?? name === longhand;
    });
    const winner = setting.findLast((d) => d.declaration.important) ?? setting.at(-1);
    if (winner && ![...winners].some((w) => w.rule === winner.rule)) winners.add(winner);
  }
  return [...winners].map(({ rule, matchingSelectors, declaration }) => {
    const { name: property, range } = declaration;
    const value = clean(declaration.value.replace(/\s*!important\s*$/, ""));
    if (!rule.selectorList) return { property, value, rule: { selector: "style attribute", source: null, line: null, column: null, media: null, container: null } };
    const sheet = sheets.get(rule.style.styleSheetId);
    const isInSource = sheet && !sheet.isMutable; // a script can add rules that no file has
    return {
      property,
      value,
      rule: {
        selector: clean(matchingSelectors.map((i) => rule.selectorList.selectors[i].text).join(", ")),
        source: sheet?.sourceURL ? clean(sheet.sourceURL) : null,
        line: isInSource ? sheet.startLine + range.startLine + 1 : null,
        column: isInSource ? (range.startLine ? 0 : sheet.startColumn) + range.startColumn + 1 : null,
        media: rule.media?.map((m) => clean(m.text)).join(" and ") || null,
        container: rule.containerQueries?.map((c) => clean(`${c.name ?? ""} ${c.text}`)).join(" and ") || null,
      },
    };
  });
}

/** Compare the two orders at the width the page has now. */
async function checkNow(page, { ignore, shot }) {
  const session = await page.context().newCDPSession(page);
  try {
    const sheets = new Map();
    session.on("CSS.styleSheetAdded", ({ header }) => sheets.set(header.styleSheetId, header));
    for (const domain of ["DOM", "CSS", "Accessibility"]) await session.send(`${domain}.enable`);
    await session.send("DOM.getDocument", { depth: 0 });
    const { frameTree } = await session.send("Page.getFrameTree");
    const { executionContextId } = await session.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id });
    await session.send("Runtime.callFunctionOn", { functionDeclaration: String(settle), executionContextId, awaitPromise: true });
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const pieces = piecesOf(nodes);
    const resolved = await Promise.all(
      pieces.map((piece) =>
        session.send("DOM.resolveNode", { backendNodeId: piece.id, executionContextId }).then(
          ({ object }) => ({ ...piece, objectId: object.objectId }),
          () => null, // the page removed it in the meantime; reported as "changed"
        ),
      ),
    );
    const present = resolved.filter(Boolean);

    const call = async (functionDeclaration, args, options) => {
      const { result, exceptionDetails } = await session.send("Runtime.callFunctionOn", {
        functionDeclaration: String(functionDeclaration),
        arguments: args,
        ...options,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result;
    };
    const { objectId } = await call(
      compareOrder,
      [{ value: ignore ?? null }, { value: present.map((p) => p.label) }, ...present.map((p) => ({ objectId: p.objectId }))],
      { executionContextId, awaitPromise: true },
    );
    const { value } = await call("function () { return this.result }", [], { objectId, returnByValue: true });
    value.notJudged.changed += resolved.length - present.length;

    for (const finding of value.findings) {
      finding.container = clean(finding.container);
      finding.name = clean(finding.name);
      finding.readOrder = finding.readOrder.map(short);
      finding.screenOrder = finding.screenOrder.map(short);
      const causes = [];
      for (const { suspect, longhands, direction, named, element, property, value } of finding.causes) {
        const { objectId: id } = await call("function (i) { return this.suspects[i] }", [{ value: suspect }], { objectId });
        const found = await declarationsFor(session, sheets, id, longhands, direction);
        if (!found.length) causes.push({ element: clean(element), property, value: clean(value), rule: null });
        for (const declaration of found) {
          // The template is the cause, unless a media or container query also gives the item another name.
          if (!named || declaration.rule.media || declaration.rule.container) causes.push({ element: clean(element), ...declaration });
        }
      }
      finding.causes = causes;
    }
    if (shot && value.findings.length) {
      await call("function () { this.undraw = this.draw() }", [], { objectId });
      await page.screenshot({ path: shot, fullPage: true });
      await call("function () { this.undraw() }", [], { objectId });
    }
    return value;
  } finally {
    await session.detach();
  }
}

/**
 * Compare the order in which a page is read with the order in which it is seen, at each width.
 *
 * @param {import("playwright-core").Page} page a Chromium page that has loaded what you want to check
 * @param {{ widths?: number[], ignore?: string, shot?: (width: number) => string }} [options]
 */
export async function check(page, { widths = DEFAULT_WIDTHS, ignore, shot } = {}) {
  const original = page.viewportSize();
  const results = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: HEIGHT });
    results.push({ width, ...(await checkNow(page, { ignore, shot: shot?.(width) })) });
  }
  if (original) await page.setViewportSize(original);

  // The same finding at several widths is one finding.
  const merged = new Map();
  for (const { width, findings } of results) {
    for (const finding of findings) {
      const key = JSON.stringify(finding);
      if (merged.has(key)) merged.get(key).widths.push(width);
      else merged.set(key, { widths: [width], ...finding });
    }
  }
  // So is a pattern that repeats: ten cards with the same rule. `containers` lists every place.
  const findings = new Map();
  for (const { container, ...finding } of merged.values()) {
    const key = finding.causes.length ? JSON.stringify([finding.widths, finding.name, finding.causes]) : container;
    if (findings.has(key)) findings.get(key).containers.push(container);
    else findings.set(key, { ...finding, containers: [container] });
  }
  const widthsInfo = results.map(({ findings: found, ...rest }) => ({ ...rest, findings: found.length }));
  const isComplete = widthsInfo.every((w) => w.compared > 1 && Object.values(w.notJudged).every((n) => n === 0));
  return {
    status: merged.size ? "review" : isComplete ? "nothing-found" : "not-judged",
    widths: widthsInfo,
    findings: [...findings.values()],
  };
}
