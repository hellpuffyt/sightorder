# Security

## Reporting a problem

Use GitHub's private vulnerability reporting: the **Security** tab of this repository, then **Report a
vulnerability**. Please do not open a public issue for it. Only the latest version gets fixes.

What counts: any way in which a checked page controls your terminal, writes a file, or makes sightorder
report an order that is not there.

## What to know

- sightorder opens the page in a real browser and runs its scripts, in a new profile without your cookies.
  Treat it like a visit to the page: check only pages you would open.
- On Linux the browser runs without its own sandbox, which is the default of Playwright. Use a container
  there for pages you do not trust.
- It sends nothing anywhere itself. The page can load what it wants.
- A local HTML file is opened with the rights a browser gives to local files.
- `--shot` pictures and `--json` output contain text from the page. Look before you share them.
