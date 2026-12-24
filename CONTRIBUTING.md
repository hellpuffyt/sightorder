# Contributing

The most useful report is a small HTML page where sightorder is wrong: it reports an order that everybody
would read the same way, or it misses one that is clearly different.

```sh
npm ci
npx playwright-core install chromium-headless-shell
npm test
```

- A change to what is reported needs a page in `test/order.test.js`, and usually two: one that must be
  found and one that must not.
- When the layout allows two orders, sightorder stays silent. It does not guess.
- A part that cannot be judged is counted and printed. It never turns into "nothing found".
- No text may say that a page passes, fails or is accessible.
- `playwright-core` is the only dependency.
