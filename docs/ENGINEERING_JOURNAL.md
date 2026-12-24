# Engineering journal

Decisions, rejected approaches and evidence for version 0.1.0, 24 December 2026.

## 1. Is there a problem, and is there room for a tool?

Evidence that people meet the problem:

- [NSW Design System, issue 654](https://github.com/NSWGTP/nsw-design-system/issues/654), January 2026: a
  utility class changes the order on the screen without changing the document.
- [CSS Working Group, issue 7387](https://github.com/w3c/csswg-drafts/issues/7387): a request for a way to
  let reading follow the visual order. It had 101 reactions, and led to the `reading-flow` property.
- [Material UI, issue 42185](https://github.com/mui/material-ui/issues/42185): the buttons of a dialog are
  reached in reverse, because of `row-reverse`.
- [Lighthouse](https://developer.chrome.com/docs/lighthouse/accessibility/visual-order-follows-dom) lists
  the question as a manual check.
- [An accessibility specialist](https://adrianroselli.com/2019/04/reading-order-bookmarklet.html) wrote a
  bookmarklet for it and explains that content which takes no focus is harder to check.

Nobody asked for this program. The need for it is concluded from these pages.

Searched the same day: GitHub repositories and code, npm, PyPI, browser extensions and the documentation of
accessibility tools. The search found tools that were close, and one that was very close:

- mcp-accessibility-scanner, at commit
  [0715787](https://github.com/JustasMonkev/mcp-accessibility-scanner/blob/07157872d9f19f5652908b04e9f1a9f58341986c/src/tools/audits/auditScreenReader.ts),
  compares siblings in the accessibility tree with their places. Its code leaves a group out unless it forms
  exactly one row or one column, and its README says that two-dimensional layouts are skipped and that the
  page is judged as currently rendered. A grid with a single row is compared.
- Accessibility-Scan has a rule for reordered rows that names the CSS feature. The code looks at elements that
  take the focus, in one row, before it switches to phone width.
- wcag-accessibility-auditor reads the values of `flex-direction` and `order`.

These were read, not run. None of their code is used here.

Result: a narrow place is left. New here, taken together: all content instead of only controls, several
widths in one run, grids and content in different containers, and the CSS rule, tested and not guessed.

## 2. First proof, before any tool code

The risky question was where the reading order comes from. A throwaway page with one case of each kind was
opened in Chromium 159, and its accessibility tree printed:

| In the page | Order in the tree |
|---|---|
| `flex-direction: row-reverse` | document order |
| the same with `reading-flow: flex-visual` | the order on the screen |
| `aria-owns="z y"` | z, then y |
| a closed shadow tree with two slots | the order of the slots |
| `alt=""`, `aria-hidden` | not in the tree |

So the tree already knows what a script over the HTML would get wrong, and the tool can use it as it is.

## 3. Decisions

| Question | Decision |
|---|---|
| Sort the page from top to bottom and compare | Rejected. It calls every page with columns wrong |
| When do two pieces contradict each other? | Only if the later one is above in the same column, or before in the same row. Two pieces that lie diagonally say nothing |
| Compare siblings only | Rejected. An absolutely positioned part can leave its container. All pieces are compared, then grouped by the container they share |
| How to find the CSS that did it | Take each property away, lay out again, look. Reading the values alone names properties that have no effect |
| Several properties, none enough alone | Say that the cause is not pinned to one property |
| Pass or fail | Neither. The words are "review", "nothing found" and "not judged" |
| A frame, canvas or vertical text | Counted. The exit code is 2 unless the person leaves it out with `--ignore` |
| Run in the page's own JavaScript world | Rejected. The page could replace the functions. A separate world is used |
| Firefox and Safari | Left out. The accessibility tree and the matched rules come from Chromium's debugging protocol |
| Tab order | Left out. Other tools do it |

## 4. Tests

`npm test` on macOS with Node.js 24.19 and Chromium 159:

```text
ℹ tests 66
ℹ pass 66
ℹ fail 0
```

18 pages have a different order and must be found with the right cause. 25 pages must not be reported. One
test puts four items in each of the 24 possible orders, in a row, a column and a right-to-left row, and checks
both orders in every finding. The rest cover widths, the winning rule, the parts that cannot be judged, and
the program itself.

Do the tests notice broken code? Ten deliberate faults were put in, one at a time, and the tests about that
subject were run:

| Fault | Result |
|---|---|
| Ignore right-to-left | 2 failed |
| Report text that flows round a floating picture | 3 failed |
| Compare a fixed bar with the page | 1 failed |
| Compare the hidden part of a scrolling list | 1 failed |
| No exception for a tall item beside several rows | 1 failed |
| Name every property that moves something, tested or not | 1 failed |
| Forget about running transitions | 1 failed |
| Ignore `!important` | none at first. The test was too weak and was changed; then 1 failed |
| Call an empty page fine | 1 failed |
| Call a page with frames fine | 3 failed |

## 5. Real pages

During the work the program was run on 14 public pages: a government site, a health service, two Wikipedia
articles (English and Arabic), news, documentation, a design system and others. Pages change, so nobody can
repeat these runs exactly. They were used to find mistakes, not to measure a rate.

Mistakes they showed, now fixed and covered by tests:

- A page with a removed link stopped the program with an error.
- `position: relative` was named as a cause because an element inside it was positioned.
- Floating pictures in a Wikipedia article were findings. A first correction was not enough: 13 places were
  left in the English article. After the second and third it has 3: two "show" buttons that are read before the title on their left, and one column.
- The same card, repeated, filled the screen. It is now one finding with a count.

What remains on real pages:

- On the page that the NSW issue points to, the reported `order` was still there on 24 December 2026.
  sightorder found it, at 1280 px only, and named `.nsw-order-lg-first` and `.nsw-order-lg-last`. The logo
  that is read before the menu button on its left was found as well.
- 6 pages had no finding at any width, among them GOV.UK and NHS. One of the 6 was still "not judged",
  because of a frame.
- A common finding is a picture that is shown above its heading but read after it. Many people do that on
  purpose. `--ignore img` leaves it out.
- Class names from a build tool and minified CSS make the cause harder to read. The column number helps.

The last change, about text beside a tall floating picture, was checked again on 3 of the 14 pages.

A generated page with 8,000 pieces of content took 7 and 16 seconds in two runs, for three widths, on an
Apple M5 that was busy with other work.

## 6. Licences

| What | Licence |
|---|---|
| playwright-core 1.65.1, the only dependency | Apache-2.0 |
| Chromium, downloaded by the person who installs it | BSD-3-Clause and others |
| Fonts in the pictures: Menlo and the system font of macOS | drawn into the pictures, not included as files |

The example pages and all test pages were written for this project.

## 7. Not proven

- Linux and Node.js 22 were not tried before the first CI run.
- `--channel` was not tried.
- The rivals were read and not run.
- How often a finding on a real page is worth a change is not known. No rate was measured.
