# Commonplace Book

A personal commonplace book PWA — collect quotes and passages from physical books
via photo → on-device OCR, tag them by book and topic, and browse/search them later.
Local-first and fully offline; optional cloud sync via Firebase Firestore (Phase 2).
See `commonplace-book-design-doc.md` for the spec.

Photos are never stored: a photo is downscaled, cropped, OCR'd on-device, and
discarded — only the extracted (editable) text is kept.

## Run locally

No build step. Serve the folder over HTTP (ES modules and the service worker
don't work from `file://`):

```
python -m http.server 8123
```

Then open <http://localhost:8123>.

## Stack

- Vanilla HTML/CSS/JS, ES modules, no build step, no framework.
- **IndexedDB** (via the self-hosted `idb` helper) is the source of truth.
- **Tesseract.js 6** for on-device OCR — worker, LSTM wasm cores, and
  `eng.traineddata.gz` all self-hosted under `vendor/tesseract/`.
- **Cropper.js 1.6.2** (self-hosted) for the crop step.
- System font stack (no webfont downloads).
- Service worker precaches the app shell **and** all OCR assets, so capture
  works with no network at all. The app makes **zero** third-party requests.

## Data model

Stores: `entries`, `tags` (kind = `book` | `topic` | `bible`, author lives on book tags),
`entry_tags`, plus sync bookkeeping (`meta`, `sync_deletes` tombstone outbox).
Every record has a stable UUID `id` plus `created_at` / `updated_at` ISO
timestamps; sync and JSON import both merge by id with last-write-wins.

## Cloud sync (Phase 2)

Local-first: IndexedDB stays the source of truth and everything works offline.
When configured and signed in, changes sync to your own Firebase project's
Firestore database in the background (after edits, on launch, on regaining
connectivity) — pull first with last-write-wins, then push changed records and
deletion tombstones. The sync client is hand-rolled `fetch` against Firebase's
REST APIs — no SDK, so the only network destinations are Google's API domains.

Firestore on the free Spark plan never pauses an idle database (unlike
Supabase's free tier), and its free quota (50k reads / 20k writes a day) is far
beyond what this app uses. No billing account is needed.

Data lives at `users/{uid}/{tags|entries|entry_tags}/{id}`. Each row carries a
client `updated_at` (conflict resolution) and a server-stamped `synced_at`
(what to pull next) — the two clocks are never mixed; see `js/sync.js`.

Sign-in is email + password over REST (no redirects, PWA-friendly). The first
sign-in with an email creates the account.

One-time setup:

1. Create a project at <https://console.firebase.google.com> (Analytics not
   needed). Add a **Web app** (`</>`) — from its config note the `apiKey`
   and `projectId`.
2. **Build → Authentication → Get started → Sign-in method → Email/Password →
   Enable.**
3. **Build → Firestore Database → Create database** (any location, production
   mode), then **Rules** → paste `firestore.rules` → **Publish**.
4. In the app: Settings → Sync → paste the Web API key + project ID → Save →
   enter email + password → **Sign in**.
5. Optional hardening once your account exists: Authentication → Settings →
   User actions → untick **Enable create (sign-up)**, so nobody else can make
   accounts in your project.

Moving backends: the first sync against a project a device hasn't synced with
uploads every record that device holds, so connecting a device that has your
data (or importing a JSON backup first) migrates everything.

## Deploy + install on iPhone

1. Push this folder to GitHub Pages or Netlify (it's fully static).
2. Add to Screen Time's "Allowed Websites Only" list:
   - the app's host (e.g. `your-name.github.io`)
   - `firestore.googleapis.com`, `identitytoolkit.googleapis.com` and
     `securetoken.googleapis.com` (sync + sign-in)
3. Open the URL in Safari → Share → **Add to Home Screen**.
4. In Settings (inside the app), tap **Request persistent storage**, and
   export a JSON backup now and then — iOS can evict PWA storage under
   pressure or long disuse (sync + export together protect your data).

## Maintenance notes

- `sw.js` precaches an explicit asset list — if you add/rename a file, update
  `ASSETS` and bump `VERSION` so installed clients pick up the change.
- Icons are generated; regenerate via a System.Drawing script if you want new art.
