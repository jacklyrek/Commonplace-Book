# Commonplace Book

A personal commonplace book PWA: vanilla HTML/CSS/JS (no build step, ES modules), IndexedDB for local storage, Firebase Firestore (REST, no SDK) for sync. See [commonplace-book-design-doc.md](commonplace-book-design-doc.md) for the full spec.

## Service worker versioning — do this every time you change an app file

[sw.js](sw.js) precaches a hardcoded list of assets under a versioned cache name:

```js
const VERSION = 'cb-v13';
```

The fetch handler is cache-first and reads/writes only the cache matching the current `VERSION`. **If you edit any cached file (JS, CSS, HTML) and don't bump `VERSION`, the change will not show up** — installed/returning clients keep serving the old cached copy indefinitely.

Whenever you change a file listed in `sw.js`'s `ASSETS` array (or add a new one):

1. Bump `VERSION` (e.g. `cb-v13` → `cb-v14`).
2. If you added a new JS module (e.g. a new file under `js/views/`), add its path to `ASSETS` too — otherwise it's fetched live but never precached for offline use.

Note: the GitHub Pages deploy workflow ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)) auto-stamps `VERSION` with the short commit SHA on every deploy, so production always gets a fresh cache. The manual bump above matters for local testing and keeps the in-repo fallback value meaningful.
