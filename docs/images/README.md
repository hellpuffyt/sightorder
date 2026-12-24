# How the pictures were made

```sh
npm ci
npx playwright-core install chromium-headless-shell
node tools/screenshots.mjs
```

The script runs the commands below and draws what they printed. No text is edited.

| Picture | Command or source |
|---|---|
| `result-*.png` | `sightorder examples/shop.html` |
| `page-*.png` | the picture that `sightorder examples/shop.html --width 360 --shot FOLDER` saves, in a light and a dark color scheme, without the empty part at the bottom |
| `not-judged-*.png` | `sightorder examples/map.html` |
| `social-preview.png` | the first finding of `sightorder examples/shop.html` |

The fonts are the ones of the computer that draws them. These pictures were made on macOS.
