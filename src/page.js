// The functions here run inside the page, in their own JavaScript world. Each must stay self-contained:
// their source text is sent to the browser.

/** Wait until nothing has moved for half a second, at most three seconds. */
export async function settle() {
  const layout = () => {
    // A transition ends where the page wants its content, so go there at once.
    for (const animation of document.getAnimations()) {
      if (animation.playState !== "running" || animation.timeline !== document.timeline) continue;
      try {
        animation.finish();
      } catch {} // an endless one
    }
    return [...document.querySelectorAll("*")].map((el) => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height].join();
    }).join(";");
  };
  let before = layout();
  for (let i = 0, still = 0; i < 30 && still < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const now = layout();
    still = now === before ? still + 1 : 0;
    before = now;
  }
}

// `nodes` are the pieces of content in the order of the browser's accessibility tree.
export async function compareOrder(ignore, labels, ...nodes) {
  const root = document.documentElement;
  const css = (el) => getComputedStyle(el);
  const pageDirection = css(document.body ?? root).direction;

  // The parent as it is laid out: a slotted element belongs to its slot, a shadow tree to its host.
  const hostOf = (tree) => (tree instanceof ShadowRoot ? tree.host : null);
  const parentOf = (node) => node.assignedSlot ?? node.parentElement ?? hostOf(node.getRootNode());
  const chains = new Map();
  function chainOf(el) {
    if (!chains.has(el)) {
      const parent = parentOf(el);
      chains.set(el, parent ? [el, ...chainOf(parent)] : [el]);
    }
    return chains.get(el);
  }

  // ---- Where is it on the page? ----

  const isInline = (el) => /^(inline|contents|ruby.*)$/.test(css(el).display);
  const isBox = (r) => r && r.right - r.left > 2 && r.bottom - r.top > 2; // 1 px boxes are "visually hidden" text
  const cut = (a, b) => ({
    left: Math.max(a.left, b.left),
    right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top),
    bottom: Math.min(a.bottom, b.bottom),
    from: Math.max(a.from, b.left),
    to: Math.min(a.to, b.right),
  });
  const join = (rects) => ({
    left: Math.min(...rects.map((r) => r.left)),
    right: Math.max(...rects.map((r) => r.right)),
    top: Math.min(...rects.map((r) => r.top)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
    from: Math.min(...rects.map((r) => r.from)),
    to: Math.max(...rects.map((r) => r.to)),
  });
  function ownRect(node) {
    if (node.nodeType !== Node.TEXT_NODE) return node.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    return rects.length ? join(rects) : null;
  }

  // A sticky part is at its own place only if nothing is scrolled.
  function isStuck(el, style) {
    const box = chainOf(el).slice(1).find((x) => /auto|scroll|hidden/.test(css(x).overflow)) ?? root;
    return style.bottom !== "auto" || box.scrollTop !== 0 || box.scrollLeft !== 0;
  }

  // Returns null when nobody can see the content. `rect` is where it is laid out, `shown` the part
  // that its scrolling box shows, and `scroller` and `fixed` say what it can be compared with.
  // `from` and `to` are the sides of its block: a short line of text still owns the whole line.
  function place(node, block = node) {
    let rect = ownRect(node);
    if (!isBox(rect)) return null;
    const { left, right } = block.getBoundingClientRect();
    rect = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, from: Math.min(left, rect.left), to: Math.max(right, rect.right) };
    let shown = rect;
    let scroller = null;
    let fixed = null;
    let position = "static";
    for (const el of chainOf(node.nodeType === Node.TEXT_NODE ? parentOf(node) : node)) {
      const style = css(el);
      const holdsPositioned = style.position !== "static" || style.transform !== "none";
      const clips = position === "static" || (position === "absolute" && holdsPositioned);
      if (style.opacity < 0.02 || /^(inset\((50|100)%|circle\(0)/.test(style.clipPath)) return null;
      if (style.position === "absolute" && /^rect\(([01]px,? ?|0,? ?){4}\)$/.test(style.clip)) return null;
      if (clips && el !== root && el !== document.body && el !== node && style.overflow !== "visible") {
        const box = el.getBoundingClientRect();
        if (/auto|scroll/.test(style.overflow)) {
          scroller ??= el;
          shown = cut(shown, box);
        } else {
          if (!scroller) rect = cut(rect, box);
          shown = cut(shown, box);
          if (!isBox(rect)) return null;
        }
      }
      if (clips) position = "static";
      if (style.position === "fixed" || (style.position === "sticky" && isStuck(el, style))) {
        fixed = el;
        break;
      }
      if (style.position === "absolute") position = "absolute";
    }
    const rtl = css(root).direction === "rtl";
    const page = { left: rtl ? root.clientWidth - root.scrollWidth : 0, right: rtl ? root.clientWidth : root.scrollWidth };
    const x = scrollX;
    if (!fixed && !scroller) {
      if (rect.right + x <= page.left || rect.left + x >= page.right || rect.bottom + scrollY <= 0) return null;
    }
    return { rect, shown, scroller, fixed };
  }

  // Content that is still moving has no place that could be compared.
  const spot = (node) => {
    const r = ownRect(node);
    return r && [r.left, r.right, r.top, r.bottom].join();
  };
  const isNode = (node) => node instanceof Node; // text made by CSS is not, and has no place to measure
  const earlier = nodes.map((node) => isNode(node) && spot(node));
  await new Promise((resolve) => setTimeout(resolve, 100));

  // ---- Units: a run of inline content in one block, or one image or control ----

  const units = [];
  let vertical = 0;
  let changed = 0;
  let moving = 0;
  let last = null;
  nodes.forEach((node, i) => {
    if (!isNode(node)) return;
    if (!node.isConnected) return changed++; // the page removed it in the meantime
    let block = node.nodeType === Node.TEXT_NODE ? parentOf(node) : node;
    if (ignore && chainOf(block).some((el) => el.matches(ignore))) return;
    block = chainOf(block).findLast((el) => el.localName === "svg") ?? block; // a drawing is one piece
    while (isInline(block) && parentOf(block)) block = parentOf(block);
    const at = place(node, block);
    if (!at) return;
    if (spot(node) !== earlier[i]) {
      moving++;
      last = null;
      return;
    }
    if (!css(block).writingMode.startsWith("horizontal")) {
      vertical++;
      last = null;
      return;
    }
    if (last?.block === block) {
      last.nodes.push(node);
      last.label += ` ${labels[i]}`;
    } else {
      last = { index: units.length, block, nodes: [node], label: labels[i] };
      units.push(last);
    }
  });
  function measure(unit) {
    const places = unit.nodes.map((node) => place(node, unit.block)).filter(Boolean);
    if (!places.length) return Object.assign(unit, { rect: null, shown: null });
    return Object.assign(unit, places[0], {
      rect: join(places.map((p) => p.rect)),
      shown: join(places.map((p) => p.shown)),
      direction: css(unit.block).direction,
    });
  }
  units.forEach(measure);

  // ---- Is B, which is read later, clearly before A on the screen? ----

  // Content that sticks to the window, or scrolls in its own box, has no fixed place beside the rest.
  function rectsOf(a, b) {
    if (!a.rect || !b.rect || a.fixed !== b.fixed) return null;
    if (a.scroller === b.scroller) return [a.rect, b.rect];
    return isBox(a.shown) && isBox(b.shown) ? [a.shown, b.shown] : null;
  }
  const sharesRow = (a, b) =>
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= Math.min(a.bottom - a.top, b.bottom - b.top) / 2;
  const sharesColumn = (a, b) =>
    Math.min(a.to, b.to) - Math.max(a.from, b.from) >= Math.min(a.to - a.from, b.to - b.from) / 2;
  function common(a, b) {
    const seen = new Set(chainOf(a.block));
    return chainOf(b.block).find((el) => seen.has(el));
  }
  function readingDirection(a, b) {
    if (a.direction === pageDirection && b.direction === pageDirection) return pageDirection;
    return css(common(a, b)).direction;
  }
  const labelled = (a, b) =>
    chainOf(a.block).some((el) => el.localName === "label" && el.control && b.nodes.includes(el.control));

  // What comes after a floating box stands beside it or flows around it. That is what floats are for.
  // It ends where layout starts afresh: at a flex or grid item, a positioned part, a box with its own scrolling.
  const layoutParent = (el) => chainOf(el).slice(1).find((x) => css(x).display !== "contents");
  const isItem = (el) => Boolean(layoutParent(el)) && /flex|grid/.test(css(layoutParent(el)).display);
  const isOutOfFlow = (el) => /absolute|fixed/.test(css(el).position);
  function startsAfresh(el) {
    const s = css(el);
    return (
      isItem(el) || isOutOfFlow(el) || s.float !== "none" || /flow-root|inline-block|table|flex|grid/.test(s.display) ||
      /auto|scroll|hidden/.test(s.overflow) || /layout|paint|strict|content/.test(s.contain) || /size/.test(s.containerType) ||
      s.columnCount !== "auto" || s.columnWidth !== "auto"
    );
  }
  function besideFloat(later, a) {
    const container = common(a, later);
    const below = (unit) => chainOf(unit.block).slice(0, chainOf(unit.block).indexOf(container));
    const isFloat = (el) => css(el).float !== "none" && !isItem(el);
    if (below(later).some((el) => isFloat(el) || isOutOfFlow(el))) return false;
    // A float reaches the later content if nothing between it and the container starts afresh.
    const outermost = below(a).findLast(startsAfresh);
    return Boolean(outermost) && isFloat(outermost);
  }

  function contradicts(a, b) {
    const rects = rectsOf(a, b);
    if (!rects) return false;
    const [ra, rb] = rects;
    const isFine = () => labelled(a, b) || labelled(b, a) || besideFloat(b, a);
    if (rb.bottom <= ra.top + 1 && sharesColumn(ra, rb)) return !isFine();
    if (!sharesRow(ra, rb)) return false;
    const isLeft = rb.right <= ra.left + 1;
    const isRight = rb.left >= ra.right - 1;
    if (!isLeft && !isRight) return false;
    const rtl = readingDirection(a, b) === "rtl";
    if (rtl ? !isRight : !isLeft) return false;
    if (isFine()) return false;
    // A may be the lower part of something tall that began beside an earlier row: title, picture, text under
    // the title. Or a second group under a short first column.
    const container = common(a, b);
    const part = partOf(a, container);
    const starts = units.filter((s) => s.index <= a.index && partOf(s, container) === part);
    return !units.some((t) => {
      if (t.index >= a.index) return false;
      const tb = rectsOf(t, b);
      if (!tb || tb[0].bottom > tb[1].top + 1 || !sharesColumn(tb[0], tb[1])) return false;
      return starts.some((s) => {
        const ts = t.index < s.index && rectsOf(t, s);
        return ts && sharesRow(ts[0], ts[1]) && (rtl ? ts[0].left >= ts[1].right - 1 : ts[0].right <= ts[1].left + 1);
      });
    });
  }
  // The child of the container that holds the unit, or the unit itself.
  function partOf(unit, container) {
    const chain = chainOf(unit.block);
    const at = chain.indexOf(container);
    return at > 0 ? chain[at - 1] : unit;
  }

  // ---- Findings: one for each container whose children are out of order ----

  const groups = new Map();
  for (const b of units) {
    for (let i = 0; i < b.index; i++) {
      const a = units[i];
      if (!contradicts(a, b)) continue;
      const container = common(a, b);
      if (!groups.has(container)) groups.set(container, []);
      groups.get(container).push([a, b]);
    }
  }

  function selectorOf(el) {
    const parts = [];
    for (const node of chainOf(el)) {
      if (node.id) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      const same = [...(node.parentNode?.children ?? [])].filter((x) => x.localName === node.localName);
      parts.unshift(node.localName + (same.length > 1 ? `:nth-of-type(${same.indexOf(node) + 1})` : ""));
    }
    return parts.join(" > ");
  }
  function nameOf(el) {
    return el.localName + (el.id ? `#${el.id}` : [...el.classList].slice(0, 2).map((c) => `.${c}`).join(""));
  }

  // The properties that can move content, the value that takes the movement away, and the longhands to
  // look for in the style rules.
  const without = (word) => (value) => value.replace(word, "").trim();
  const isPlaced = (v) => v !== "auto" && !v.startsWith("span");
  const placement = ["grid-row-start", "grid-column-start", "grid-row-end", "grid-column-end"];
  const sides = ["top", "right", "bottom", "left"];
  const margins = sides.map((side) => `margin-${side}`);
  const placedBy = (s) => placement.filter((p) => isPlaced(s.getPropertyValue(p)));
  const isMoved = (s) => /absolute|fixed|sticky/.test(s.position) || (s.position === "relative" && /[1-9]/.test(s.inset));
  const movers = [
    ["order", (s) => s.order !== "0", () => "0"],
    ["flex-direction", (s) => /flex/.test(s.display) && /reverse/.test(s.flexDirection), without("-reverse")],
    ["flex-wrap", (s) => /flex/.test(s.display) && /reverse/.test(s.flexWrap), without("-reverse")],
    ["grid-area", (s) => placedBy(s).length > 0, () => "auto", placedBy],
    ["grid-auto-flow", (s) => /grid/.test(s.display) && /dense/.test(s.gridAutoFlow), (v) => without("dense")(v) || "row"],
    ["position", isMoved, () => "static", () => sides],
    ["float", (s) => s.float !== "none", () => "none"],
    ["direction", (s) => s.direction !== pageDirection, () => pageDirection],
    ["margin", (s) => /-/.test(s.margin), () => "0", (s) => margins.filter((m) => s.getPropertyValue(m).startsWith("-"))],
    ["transform", (s) => s.transform !== "none", () => "none"],
    ["translate", (s) => s.translate !== "none", () => "none"],
  ];

  // An item placed by name goes where `grid-template-areas` of its grid says.
  function templateOf(el) {
    if (!placement.some((p) => /^[^\d\s-]/.test(css(el).getPropertyValue(p)) && isPlaced(css(el).getPropertyValue(p)))) return null;
    const grid = layoutParent(el);
    return grid && css(grid).gridTemplateAreas !== "none" ? grid : null;
  }

  // Take one property away, look again, and put it back. If the contradiction is gone, it is the cause.
  const suspects = [];
  function causesOf(container, pairs) {
    const above = chainOf(container);
    const reach = above.findIndex((el) => css(el).display !== "contents");
    const elements = new Set(above.slice(0, reach + 1));
    for (const unit of pairs.flat()) {
      for (const el of chainOf(unit.block)) {
        if (el === container) break;
        elements.add(el);
      }
    }
    const involved = [...new Set(pairs.flat())];
    function solvedWithout(property, moved, values, neutral) {
      const saved = moved.map((el) => el.getAttribute("style"));
      moved.forEach((el, i) => {
        el.style.setProperty("transition", "none", "important");
        el.style.setProperty(property, neutral(values[i]), "important");
      });
      involved.forEach(measure);
      const solved = !pairs.some(([a, b]) => contradicts(a, b));
      moved.forEach((el, i) => (saved[i] === null ? el.removeAttribute("style") : el.setAttribute("style", saved[i])));
      return solved;
    }
    const causes = [];
    for (const [property, moves, neutral, parts] of movers) {
      const valuesOf = (list) => list.map((el) => css(el).getPropertyValue(property));
      let moved = [...elements].filter((el) => el.style && moves(css(el)));
      if (!moved.length || !solvedWithout(property, moved, valuesOf(moved), neutral)) continue;
      // If the container and its own children are enough, leave out what is deeper.
      const near = moved.filter((el) => el === container || layoutParent(el) === container);
      if (near.length && solvedWithout(property, near, valuesOf(near), neutral)) moved = near;
      const values = valuesOf(moved);
      // If one element is enough, name only that one.
      const enough = moved.map((el, i) => solvedWithout(property, [el], [values[i]], neutral));
      const add = (el, longhands, extra) =>
        causes.push({ element: nameOf(el), suspect: suspects.push(el) - 1, property, value: css(el).getPropertyValue(property), longhands, direction: css(el).direction, ...extra });
      const templates = new Set();
      const kept = moved.filter((el, i) => !enough.includes(true) || enough[i]);
      // The same for the parts of the property: which side, which grid line?
      const partIsEnough = (p) => solvedWithout(p, kept, kept, () => (property === "margin" ? "0" : "auto"));
      const enoughParts = parts ? [...new Set(kept.flatMap((el) => parts(css(el))))].filter(partIsEnough) : [];
      kept.forEach((el) => {
        if (!parts) return add(el, [property]);
        const all = parts(css(el));
        const mattering = all.filter((p) => enoughParts.includes(p));
        if (property === "position") return add(el, ["position", ...mattering]);
        const template = property === "grid-area" ? templateOf(el) : null;
        if (template && !templates.has(template)) {
          templates.add(template);
          add(template, ["grid-template-areas"], { property: "grid-template-areas", value: css(template).gridTemplateAreas });
        }
        add(el, mattering.length ? mattering : all, { named: Boolean(template) });
      });
    }
    involved.forEach(measure);
    return causes;
  }

  const drawings = [];
  const findings = [...groups].map(([container, pairs]) => {
    const parts = new Map(); // child of the container -> the units in it that are out of order
    for (const unit of [...new Set(pairs.flat())].sort((a, b) => a.index - b.index)) {
      const part = partOf(unit, container);
      if (!parts.has(part)) parts.set(part, []);
      parts.get(part).push(unit);
    }
    const read = [...parts.keys()];
    const left = new Set(read);
    const before = new Map(read.map((part) => [part, new Set()]));
    for (const [a, b] of pairs) before.get(partOf(a, container)).add(partOf(b, container));
    const topOf = (part) => Math.min(...parts.get(part).map((unit) => unit.rect.top));
    const seen = [];
    while (left.size) {
      const free = [...left].filter((part) => ![...before.get(part)].some((p) => left.has(p)));
      // Two parts that lie diagonally may come in either order: name the higher one first.
      const next = free.sort((p, q) => topOf(p) - topOf(q))[0] ?? [...left][0];
      left.delete(next);
      seen.push(next);
    }
    const labelOf = (part) => parts.get(part)[0].label.replace(/\s+/g, " ").trim();
    drawings.push(read.map((part) => join(parts.get(part).map((unit) => unit.rect))));
    return {
      container: selectorOf(container),
      name: nameOf(container),
      readOrder: read.map(labelOf),
      screenOrder: seen.map(labelOf),
      causes: causesOf(container, pairs),
    };
  });

  // ---- What this function cannot judge ----

  const hidden = (el) => (ignore && chainOf(el).some((x) => x.matches(ignore))) || !place(el);
  const embedded = [...document.querySelectorAll("iframe,frame,object,embed,canvas")].filter(
    (el) => !el.closest("[aria-hidden=true]") && !hidden(el),
  );
  const count = (names) => embedded.filter((el) => names.includes(el.localName)).length;

  function draw() {
    const layer = document.createElement("div");
    layer.style.cssText = "all:initial;position:absolute;inset:0 auto auto 0;z-index:2147483647";
    root.append(layer);
    const origin = layer.getBoundingClientRect();
    for (const rects of drawings) {
      rects.forEach((r, i) => {
        const box = document.createElement("div");
        const [w, h] = [r.right - r.left + 8, r.bottom - r.top + 8];
        box.style.cssText = `all:initial;position:absolute;box-sizing:border-box;border:2px solid #c2185b;border-radius:4px;
          left:${r.left - origin.left - 4}px;top:${r.top - origin.top - 4}px;width:${w}px;height:${h}px`;
        const badge = document.createElement("div");
        badge.textContent = i + 1;
        const side = r.right + 30 < root.clientWidth ? "left:100%" : "right:-2px";
        badge.style.cssText = `all:initial;position:absolute;${side};top:-2px;min-width:22px;height:22px;box-sizing:border-box;
          padding:0 5px;background:#c2185b;color:#fff;font:bold 14px/22px sans-serif;text-align:center;border-radius:4px`;
        box.append(badge);
        layer.append(box);
      });
    }
    return () => layer.remove();
  }

  return {
    suspects,
    draw,
    result: {
      compared: units.length,
      findings,
      notJudged: { frames: count(["iframe", "frame", "object", "embed"]), canvases: count(["canvas"]), verticalText: vertical, changed, moving },
    },
  };
}
