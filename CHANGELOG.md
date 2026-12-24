# Changelog

## 0.1.0 (2026-12-24)

First version.

- Compares the order of the accessibility tree with the order on the screen, at several window widths.
- Names the CSS property that causes the difference, after testing it, and the rule with file and line.
- `--shot` saves an annotated picture, `--json` prints the result for scripts, `--ignore` leaves parts out.
- Exit code 2 when a page, or a part of it, could not be judged.
- `--timeout` ends a run on a page that never answers.
- `check(page)` for use in Playwright tests.
