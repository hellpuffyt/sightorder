# sightorder

CSS can move content on the screen, but a screen reader keeps the order of the document, so two people
can get the same page in two different orders.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/result-dark.png">
  <img src="docs/images/result-light.png" width="732" alt="sightorder examples/shop.html finds two places. In section.offer, at 360 px only, the screen shows Winter boots, Price for members, Now 89 euros, but it is read as Now 89 euros, Winter boots, Price for members. The cause is order: 1 on p.price, in shop.css line 22, inside a max-width: 600px media query. In div.steps, a grid of two rows, at all widths, four steps are read in reverse because of grid-area. Exit code 1.">
</picture>

sightorder opens a page at several window widths, compares the two orders, and lists the places where
they differ, with the CSS rule that moved the content. It covers text, headings, images and controls.

It gives you places to review. A different order can be fine, and
[WCAG 1.3.2](https://www.w3.org/WAI/WCAG22/Understanding/meaningful-sequence) says that a page can have
more than one correct order. Only a person can decide.

## Install

You need Node.js 22.13 or later on macOS or Linux. The package is not on npm.

```sh
git clone https://github.com/hellpuffyt/sightorder.git
cd sightorder
npm ci
npx playwright-core install chromium-headless-shell
```

The last command downloads a browser for automated tests. To use an installed Chrome or Edge instead,
skip it and add `--channel chrome` or `--channel msedge`. sightorder starts it with a new, empty profile.
This option has not been tested yet.

## 60-second example

```sh
npx sightorder examples/shop.html --shot shots
```

This prints the result above. It also saves a picture for each width that has a finding. The numbers
show the order in which the parts are read:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/page-dark.png">
  <img src="docs/images/page-light.png" width="360" alt="The example page at 360 px. From top to bottom the offer is numbered 2, 3, 1 and the four steps, row by row, are numbered 4, 3, 2, 1.">
</picture>

Then try it on your own page, by address or by file:

```sh
npx sightorder http://localhost:3000/
```

| Option | Meaning |
|---|---|
| `--width 360,768,1280` | Window widths to check. These are the defaults. |
| `--ignore SELECTOR` | Leave out what matches a CSS selector, for example `"iframe, .chat"`. Use `img` if you put pictures above their headings on purpose. |
| `--shot FOLDER` | Save a picture for each width that has a finding. |
| `--json` | Print the result as JSON. |
| `--timeout SECONDS` | Give up after this time, with exit code 2. The default is 120. |
| `--channel NAME` | Use an installed browser: `chrome` or `msedge`. |

| Exit code | Meaning |
|---|---|
| 0 | No difference was found in what was compared. This is not a pass. |
| 1 | At least one place to review. |
| 2 | The page, or a part of it, could not be judged, and nothing was found in the rest. Also for errors. |

If a part cannot be judged, sightorder says so:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/not-judged-dark.png">
  <img src="docs/images/not-judged-light.png" width="690" alt="sightorder examples/map.html prints: Compared 2 pieces of content. Not judged: 1 embedded frame, the content inside was not read. No difference found in the rest, but the page could not be judged as a whole. Exit code 2.">
</picture>

For a page behind a login, or a dialog that has to be open, call it from a Playwright script. Chromium only.
Install it in your project from the folder you cloned, with `npm install ../sightorder`:

```js
import { check } from "sightorder";

const { status, findings } = await check(page, { widths: [360, 1280] });
```

`status` is `"review"`, `"nothing-found"` or `"not-judged"`.

`check()` has no time limit of its own: `--timeout` belongs to the command. A page with a script that never
ends keeps your test waiting until the test runner stops it.

## How it works

1. The reading order comes from Chromium's accessibility tree, not from the HTML. So `aria-owns`, shadow
   trees, hidden content and the CSS property `reading-flow` count as they do in the browser.
2. The place of each piece comes from the layout. sightorder does not sort the page into one "right"
   order. It reports a pair only if the part that is read later is clearly first: above the other in the
   same column, or before it in the same row, in the reading direction of the page. If two orders make
   sense, as between columns, it stays silent.
3. To find the cause, it takes one CSS property away, lays the page out again, and looks whether the
   difference is gone. Then it asks the browser which rule set that property. If no single property is the cause, it says that.

## What it does not do

- **It does not tell you that a page is accessible or meets a legal standard.** It looks at one question.
- **It does not know what the content means.** It cannot tell a harmless difference from a harmful one.
- **It does not run a screen reader.** Screen readers can differ from Chromium's accessibility tree, and
  Firefox and Safari can differ from Chromium.
- **It sees the page as it is after loading.** Closed menus, later slides and content that loads on
  scroll are not checked. It can take a cookie banner for part of the page. It waits until nothing has moved
  for half a second, so it misses a change that comes later, or content that jumps and rests longer than that.
- **It does not look inside frames or canvases, and does not judge vertical text.** It counts them as not
  judged, and content that is moving while it looks. An SVG drawing counts as one piece: the order inside it is not checked.
- **It stays silent when the order is not clear:** parts that overlap or lie diagonally, a floating box and
  the content that flows around it, and content that sticks to the window compared with the rest of the page.
- **It takes the reading direction from the CSS.** If somebody turns an English row around with
  `direction: rtl`, it takes the row for right-to-left text and says nothing.
- **It can name the wrong rule if `!important` is used in several cascade layers.** The difference is real, but
  check the rule and the value in the browser's developer tools.
- **It does not read text that CSS makes** with `content`, and it cannot give a line number for a rule that a
  script added.
- **It does not check the Tab order.** Positive `tabindex` values are not its subject.

## Comparison with neighbours

Checked on 24 December 2026, from their documentation and source code. They were not run side by side.

| Tool | What it does | Difference |
|---|---|---|
| [mcp-accessibility-scanner](https://github.com/JustasMonkev/mcp-accessibility-scanner) (MIT) | An accessibility server for coding agents. Its `audit_screen_reader` also compares the accessibility tree with the place on the screen. **The closest tool.** | It compares siblings that lie in one row or in one column. Groups with several rows and columns are skipped. It judges the current window size and does not name the CSS. It checks much more than order: choose it if you want one tool for an agent. |
| [Accessibility-Scan](https://github.com/vasspolina/Accessibility-Scan) (EUPL-1.2) | A scanner with a report. One rule finds reordered rows and names the CSS feature. | The rule covers links, buttons and fields in the same row, at desktop width. |
| [wcag-accessibility-auditor](https://github.com/robertohbr1/wcag-accessibility-auditor) (no licence) | A bookmarklet that reports `order` and `*-reverse` | It reads the CSS values, not the resulting places. No grid placement or absolute position in this rule. |
| [SortSite](https://www.powermapper.com/products/sortsite/rules/acccssmeaninglesssequence/) (commercial) | Checks whole sites | Its rule is about absolutely positioned items. |
| [focus-order-audit](https://www.npmjs.com/package/@a11y-pulse/focus-order-audit) (source available) | Flags jumps of the keyboard focus | Only what takes the focus. Text and headings do not. |
| [Lighthouse](https://developer.chrome.com/docs/lighthouse/accessibility/visual-order-follows-dom), [reading order bookmarklet](https://adrianroselli.com/2019/04/reading-order-bookmarklet.html) | A manual check, and numbers drawn on the page | A person has to find the difference. |

## Tests

```sh
npm test
```

The tests let the browser lay out small pages: 23 where the order differs, which must be found with the
right cause, and 33 that must not be reported, such as columns, card grids, floating pictures and
right-to-left pages. The author of the tool wrote these pages, so they do not show how often it is wrong on
real sites. CI runs the tests on Linux and macOS.

A reviewer who did not write the program ran commit 22e9330 once on 12 public pages. It made 19 findings: none
was wrong, 11 were real but harmless, and 8 were worth a look. The last fixes came after that, and the 12 pages
have not been measured again.

This is one person's judgement on a small sample, and the program had been corrected with the same pages after
an earlier run (34 findings: 11 wrong, 15 harmless, 8 worth a look), so expect some wrong findings on other sites.

[docs/ENGINEERING_JOURNAL.md](docs/ENGINEERING_JOURNAL.md) has the decisions and what happened on real pages.

## Licence

[MIT](LICENSE)
