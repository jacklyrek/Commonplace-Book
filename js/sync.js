// Phase 2 cloud sync (§7): local-first with background sync to Firebase
// Firestore. IndexedDB stays the source of truth; this module pushes local
// changes up and merges remote changes down with last-write-wins on updated_at.
//
// Talks to Firebase's REST APIs (Identity Toolkit auth + Firestore) with plain
// fetch — no vendored SDK — so the only network destinations are Google's API
// domains. Sign-in is email + password over REST: no OAuth redirect, works fine
// in a standalone PWA. The first sign-in with a new email creates the account.
//
// Firestore layout: users/{uid}/{tags|entries|entry_tags}/{id}. Security rules
// (firestore.rules) let each signed-in user touch only their own subtree.
import { dbPromise, now, markDirty, cleanText } from './db.js';

// Separate from the old Supabase keys ('cb-sync-config' / 'cb-sync-session'),
// which are cleared on load so a stale Supabase URL is never mistaken for config.
const CONFIG_KEY = 'cb-sync-config-firebase';
const SESSION_KEY = 'cb-sync-session-firebase';
localStorage.removeItem('cb-sync-config');
localStorage.removeItem('cb-sync-session');

// Tables synced 1:1 with the local stores. Order matters: tags before entries
// before links on push; deletes are pushed as tombstone upserts so order-safe.
const TABLES = ['tags', 'entries', 'entry_tags'];
const FIELDS = {
  tags: ['id', 'name', 'kind', 'author', 'created_at', 'updated_at'],
  entries: ['id', 'quote', 'reflection', 'page', 'starred', 'created_at', 'updated_at'],
  entry_tags: ['id', 'entry_id', 'tag_id', 'created_at', 'updated_at'],
};

/* ---------------- config + session ---------------- */

export function getConfig() {
  try {
    return JSON.parse(localStorage.getItem(CONFIG_KEY)) || null;
  } catch {
    return null;
  }
}

export function setConfig(apiKey, projectId) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ apiKey: apiKey.trim(), projectId: projectId.trim() }));
}

export function clearConfig() {
  localStorage.removeItem(CONFIG_KEY);
  localStorage.removeItem(SESSION_KEY);
}

export function getSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY)) || null;
  } catch {
    return null;
  }
}

function saveSession(session) {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
}

export function signOut() {
  saveSession(null);
}

export const isConfigured = () => !!getConfig();
export const isSignedIn = () => !!getSession();

/* ---------------- email + password sign-in ---------------- */

async function identity(action, body) {
  const config = getConfig();
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${encodeURIComponent(config.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, returnSecureToken: true }),
    }
  );
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data, code: data?.error?.message || `HTTP ${res.status}` };
}

// Signs in, or creates the account if this email has none yet. Firebase's
// email-enumeration protection (on by default) reports a missing account and a
// wrong password the same way, so a failed sign-in falls through to sign-up and
// EMAIL_EXISTS there means the password was wrong.
export async function signIn(email, password) {
  const creds = { email: email.trim(), password };
  let r = await identity('signInWithPassword', creds);
  if (!r.ok && /INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND/.test(r.code)) {
    const created = await identity('signUp', creds);
    if (created.ok) r = created;
    else if (/EMAIL_EXISTS/.test(created.code)) throw new Error('Wrong password.');
    else r = created;
  }
  if (!r.ok) {
    if (/INVALID_PASSWORD/.test(r.code)) throw new Error('Wrong password.');
    if (/WEAK_PASSWORD/.test(r.code)) throw new Error('Password must be at least 6 characters.');
    if (/OPERATION_NOT_ALLOWED|ADMIN_ONLY_OPERATION/.test(r.code)) {
      throw new Error('Email/password sign-in is not enabled for this Firebase project (or sign-ups are off).');
    }
    if (/API_KEY|API key/.test(r.code)) throw new Error('That Web API key was rejected — check it in Settings.');
    throw new Error(`Sign-in failed: ${r.code}`);
  }
  saveSession({
    id_token: r.data.idToken,
    refresh_token: r.data.refreshToken,
    expires_at: Math.floor(Date.now() / 1000) + Number(r.data.expiresIn || 3600),
    uid: r.data.localId,
    email: r.data.email || email.trim(),
  });
}

async function ensureFreshSession() {
  const config = getConfig();
  const session = getSession();
  if (!config || !session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session;

  const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: session.refresh_token }),
  });
  if (!res.ok) {
    if (res.status === 400 || res.status === 401) saveSession(null); // refresh token revoked
    throw new Error('Session expired — please sign in again.');
  }
  const data = await res.json();
  const fresh = {
    ...session,
    id_token: data.id_token,
    refresh_token: data.refresh_token || session.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
    uid: data.user_id || session.uid,
  };
  saveSession(fresh);
  return fresh;
}

/* ---------------- Firestore REST ---------------- */

const docsRoot = (config) => `projects/${config.projectId}/databases/(default)/documents`;

async function firestore(session, pathSuffix, body) {
  const config = getConfig();
  const res = await fetch(`https://firestore.googleapis.com/v1/${docsRoot(config)}${pathSuffix}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.id_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Sync request failed (${res.status}): ${detail.slice(0, 200)}`);
  }
  return res.json();
}

// Firestore typed values <-> plain JS. Timestamps the app owns (created_at,
// updated_at) are stored as ISO strings so LWW stays a string compare; only
// synced_at is a real Firestore timestamp, because the server sets it.
function encode(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  return { stringValue: String(value) };
}

function decode(v) {
  if (!v || 'nullValue' in v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  return null;
}

// Pull every row of a table whose synced_at >= since (all rows when no since).
async function queryChanges(session, table, since) {
  const structuredQuery = {
    from: [{ collectionId: table }],
    orderBy: [{ field: { fieldPath: 'synced_at' }, direction: 'ASCENDING' }],
  };
  if (since) {
    structuredQuery.where = {
      fieldFilter: { field: { fieldPath: 'synced_at' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: since } },
    };
  }
  const results = await firestore(session, `/users/${session.uid}:runQuery`, { structuredQuery });
  return results
    .filter((r) => r.document)
    .map((r) => Object.fromEntries(Object.entries(r.document.fields || {}).map(([k, v]) => [k, decode(v)])));
}

// Upserts rows (each must carry id) in batches of 500, the commit limit. Only
// the fields present on a row are written (updateMask), so a tombstone leaves
// the rest of the document alone. synced_at is stamped by the server.
async function upsert(session, table, rows) {
  const config = getConfig();
  for (let i = 0; i < rows.length; i += 500) {
    const writes = rows.slice(i, i + 500).map((row) => ({
      update: {
        name: `${docsRoot(config)}/users/${session.uid}/${table}/${row.id}`,
        fields: Object.fromEntries(Object.entries(row).map(([k, v]) => [k, encode(v)])),
      },
      updateMask: { fieldPaths: Object.keys(row) },
      updateTransforms: [{ fieldPath: 'synced_at', setToServerValue: 'REQUEST_TIME' }],
    }));
    await firestore(session, ':commit', { writes });
  }
}

/* ---------------- sync engine ---------------- */

// Normalize to toISOString() form so string comparison (LWW, watermarks) is
// reliable. Firestore timestamps carry micro/nanoseconds, which some engines
// (older Safari) refuse to parse — trim the fraction to milliseconds first.
const iso = (t) => (t ? new Date(String(t).replace(/(\.\d{3})\d+/, '$1')).toISOString() : t);

const pick = (record, fields) => Object.fromEntries(fields.map((f) => [f, record[f] ?? null]));

// Watermarks live in the synced_at (server) clock of one particular backend.
// Keyed per backend: a watermark from Supabase (or another Firebase project)
// means nothing here. An unknown key just re-pulls once.
const watermarkKey = (config) => `sync_watermarks_firestore:${config.projectId}`;

// The first sync against a backend this device hasn't synced with queues every
// local record, so moving to a new (empty) backend uploads everything this
// device holds — that is the whole migration.
const backendKey = (config) => `firestore:${config.projectId}`;

// A server stamp can be taken a moment *before* the write is visible to
// queries, so a row can appear with a stamp we've already read past. Rewinding the filter a
// little catches those; the LWW check makes the re-reads no-ops.
const PULL_LAG_MS = 5000;

const pullFloor = (watermark) => {
  if (!watermark) return '';
  const t = Date.parse(watermark);
  return Number.isNaN(t) ? '' : new Date(t - PULL_LAG_MS).toISOString();
};

async function getMeta(key) {
  return (await (await dbPromise).get('meta', key))?.value ?? null;
}

async function setMeta(key, value) {
  await (await dbPromise).put('meta', { key, value });
}

export async function getLastSync() {
  return getMeta('last_sync_at');
}

// Puts a record back in the push outbox. A pull that keeps the local copy over
// the remote one has to do this: push only sends what's queued, so otherwise
// nothing would ever resend the winner and the server would go on serving the
// row we just rejected. The push below runs after the pull, so it goes out in
// this same round, and once the server agrees the pull stops re-queueing it.
async function requeue(db, storeName, recordId) {
  const tx = db.transaction('sync_dirty', 'readwrite');
  markDirty(tx, storeName, recordId);
  await tx.done;
}

async function adoptBackend(db, config) {
  const key = backendKey(config);
  if ((await getMeta('sync_backend')) === key) return;
  const tx = db.transaction(['tags', 'entries', 'entry_tags', 'sync_dirty'], 'readwrite');
  for (const table of TABLES) {
    for (const id of await tx.objectStore(table).getAllKeys()) markDirty(tx, table, id);
  }
  await tx.done;
  await setMeta('sync_backend', key);
}

let inflight = null;

// Pull remote changes (LWW merge, apply tombstones), then push local changes
// and queued deletions. Returns { pulled, pushed } counts.
export function syncNow() {
  if (!inflight) {
    inflight = doSync().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

async function doSync() {
  if (!isConfigured() || !isSignedIn()) return { skipped: true };
  const session = await ensureFreshSession();
  if (!session) return { skipped: true };

  const db = await dbPromise;
  const config = getConfig();
  await adoptBackend(db, config);
  // One watermark per table, tracked in synced_at — server time, stamped by
  // the server on arrival and never accepted from a client (see the trigger in
  // upsert() above). updated_at cannot do this job: it says when a user
  // touched a row, on whichever device touched it, so a device with a fast clock
  // drags the watermark past every slower device's timestamps and their rows stop
  // matching the filter — not late, never. The two clocks stay strictly apart:
  // synced_at decides what to pull, updated_at decides who wins a conflict.
  const watermarks = { ...((await getMeta(watermarkKey(config))) || {}) };
  let pulled = 0;
  let pushed = 0;

  /* ---- pull ---- */
  for (const table of TABLES) {
    const since = pullFloor(watermarks[table]);
    // gte, not gt: two rows can share a synced_at, and gt would skip the second
    // one forever. Re-reading rows is free — the LWW check below no-ops them.
    const rows = await queryChanges(session, table, since);
    for (const row of rows) {
      const updatedAt = iso(row.updated_at);
      const syncedAt = iso(row.synced_at);
      if (syncedAt && syncedAt > (watermarks[table] || '')) watermarks[table] = syncedAt;
      const local = await db.get(table, row.id);
      if (row.deleted) {
        if (local && (local.updated_at || '') <= updatedAt) {
          await db.delete(table, row.id);
          pulled++;
        } else if (local) {
          // Local copy wins over the tombstone, so it has to go back up or the
          // record stays deleted on the server and the two never reconcile.
          await requeue(db, table, row.id);
        }
        continue;
      }
      if (!local || (local.updated_at || '') < updatedAt) {
        const record = pick(row, FIELDS[table]);
        record.created_at = iso(record.created_at);
        record.updated_at = updatedAt;
        if (table === 'entries') {
          record.starred = !!record.starred;
          // Old builds could push the string "null"/"" for empty optional text;
          // clean on the way in so it never renders literally (matches save/import).
          record.reflection = cleanText(record.reflection);
          record.page = cleanText(record.page);
        }
        await db.put(table, record);
        pulled++;
      } else if ((local.updated_at || '') > updatedAt) {
        // Same reason: we're keeping a newer local copy, so re-queue it rather
        // than let the server keep serving the stale one.
        await requeue(db, table, row.id);
      }
    }
  }

  /* ---- push upserts (whatever the outbox says changed) ---- */
  const dirty = await db.getAll('sync_dirty');
  const queuedByTable = new Map();
  for (const d of dirty) {
    if (!TABLES.includes(d.store)) continue;
    if (!queuedByTable.has(d.store)) queuedByTable.set(d.store, []);
    queuedByTable.get(d.store).push(d);
  }
  const sent = [];
  for (const table of TABLES) {
    const rows = [];
    for (const d of queuedByTable.get(table) || []) {
      const record = await db.get(table, d.record_id);
      // A missing record was deleted after it was queued; its tombstone below
      // carries the deletion, so just drop the stale queue row.
      //
      // deleted: false is explicit, not noise. A live record we push may already
      // be a tombstone on the server — that's exactly what the re-queue above
      // does when a local edit beats someone else's delete. Leaving the column
      // out of the payload leaves the tombstone standing, so the next pull
      // re-queues the same record and every sync re-pushes it, forever.
      if (record) rows.push({ ...pick(record, FIELDS[table]), deleted: false });
      sent.push(d);
    }
    await upsert(session, table, rows);
    pushed += rows.length;
  }
  if (sent.length) {
    const tx = db.transaction('sync_dirty', 'readwrite');
    for (const d of sent) {
      // Leave anything edited again mid-sync queued for the next round.
      const current = await tx.store.get(d.id);
      if (current && current.queued_at === d.queued_at) tx.store.delete(d.id);
    }
    await tx.done;
  }

  /* ---- push deletions as tombstones ---- */
  const deletions = await db.getAll('sync_deletes');
  const byTable = new Map();
  for (const d of deletions) {
    if (!byTable.has(d.store)) byTable.set(d.store, []);
    byTable.get(d.store).push({ id: d.record_id, deleted: true, updated_at: d.deleted_at });
  }
  for (const [table, rows] of byTable) {
    if (!TABLES.includes(table)) continue;
    await upsert(session, table, rows);
    pushed += rows.length;
  }
  if (deletions.length) {
    const tx = db.transaction('sync_deletes', 'readwrite');
    for (const d of deletions) tx.store.delete(d.id);
    await tx.done;
  }

  await setMeta(watermarkKey(config), watermarks);
  await setMeta('last_sync_at', now());

  if (pulled) window.dispatchEvent(new CustomEvent('cb-sync', { detail: { pulled, pushed } }));
  return { pulled, pushed };
}

/* ---------------- triggers ---------------- */

let syncTimer = null;

// Debounced background sync after local mutations. Quietly no-ops when sync
// isn't set up, so Phase 1 (local-only) behavior is unchanged.
export function scheduleSync() {
  if (!isConfigured() || !isSignedIn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    if (navigator.onLine !== false) syncNow().catch((err) => console.warn('Sync failed:', err));
  }, 2500);
}

export function initAutoSync() {
  window.addEventListener('online', () => scheduleSync());
  if (isConfigured() && isSignedIn() && navigator.onLine !== false) {
    syncNow().catch((err) => console.warn('Sync failed:', err));
  }
}
