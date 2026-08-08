// IndexedDB setup. IndexedDB is the source of truth (design doc §3, §4).
// Schema is sync-ready for Phase 2: every record has a stable UUID `id`
// plus `created_at` / `updated_at` ISO timestamps (last-write-wins later).
import { openDB } from '../vendor/idb/idb.js';
import { BIBLE_KIND, findMisfiledBibleTopics } from './bible.js';

// Optional text fields must be real null when absent — older builds could store
// the string "null", which then rendered literally. Used on save, import, and
// in the v2 migration below.
export function cleanText(value) {
  if (typeof value !== 'string') return value ?? null;
  const trimmed = value.trim();
  return !trimmed || trimmed === 'null' || trimmed === 'undefined' ? null : value;
}

export const dbPromise = openDB('commonplace-book', 6, {
  async upgrade(db, oldVersion, newVersion, tx) {
    if (oldVersion < 1) {
      const entries = db.createObjectStore('entries', { keyPath: 'id' });
      entries.createIndex('created_at', 'created_at');
      entries.createIndex('updated_at', 'updated_at');

      const tags = db.createObjectStore('tags', { keyPath: 'id' });
      tags.createIndex('kind', 'kind');
      tags.createIndex('name', 'name');

      const entryTags = db.createObjectStore('entry_tags', { keyPath: 'id' });
      entryTags.createIndex('entry_id', 'entry_id');
      entryTags.createIndex('tag_id', 'tag_id');

      db.createObjectStore('images', { keyPath: 'id' });
    }

    if (oldVersion === 1) {
      // v2: normalize "null"/blank reflection and page strings left by old builds.
      let cursor = await tx.objectStore('entries').openCursor();
      while (cursor) {
        const entry = cursor.value;
        const reflection = cleanText(entry.reflection);
        const page = cleanText(entry.page);
        if (reflection !== entry.reflection || page !== entry.page) {
          await cursor.update({ ...entry, reflection, page });
        }
        cursor = await cursor.continue();
      }
    }

    if (oldVersion < 3) {
      // v3: sync bookkeeping — key/value metadata (last sync watermark) and a
      // tombstone outbox so deletions reach the backend (§7, Phase 2).
      db.createObjectStore('meta', { keyPath: 'key' });
      db.createObjectStore('sync_deletes', { keyPath: 'id' });

      // Photos are no longer stored past OCR: drop old blobs and refs.
      if (oldVersion >= 1) {
        tx.objectStore('images').clear();
        let cursor = await tx.objectStore('entries').openCursor();
        while (cursor) {
          if (cursor.value.image_ref !== undefined) {
            const entry = { ...cursor.value };
            delete entry.image_ref;
            await cursor.update(entry);
          }
          cursor = await cursor.continue();
        }
      }
    }

    if (oldVersion < 4) {
      // v4: push is driven by this outbox instead of by comparing updated_at
      // against the sync watermark. Timestamps come from the client, so one
      // device with a fast clock could push the watermark past every other
      // device's clock and strand their edits indefinitely.
      db.createObjectStore('sync_dirty', { keyPath: 'id' });

      if (oldVersion >= 3) {
        // Orphaned by the move to a server-clock watermark under a new key: it
        // holds a client updated_at, which is meaningless there and possibly in
        // the future. Sync re-pulls once from scratch either way.
        tx.objectStore('meta').delete('last_sync_watermark');
      }
      if (oldVersion >= 1) {
        // Re-queue every local record: on a device that was already stuck, some
        // of these never reached the backend and nothing else would retry them.
        const queued_at = new Date().toISOString();
        for (const storeName of ['tags', 'entries', 'entry_tags']) {
          for (const key of await tx.objectStore(storeName).getAllKeys()) {
            tx.objectStore('sync_dirty').put({
              id: `${storeName}:${key}`,
              store: storeName,
              record_id: key,
              queued_at,
            });
          }
        }
      }
    }

    if (oldVersion >= 1 && oldVersion < 5) {
      // v5: re-run the "null"/blank cleanup on existing entries. The v2 migration
      // only reached devices upgrading from v1, and the sync pull path used to
      // store remote "null" strings verbatim — so rows pulled from the backend
      // could still render a literal "null". Clean them and re-queue so the fixed
      // value also reaches the server.
      let cursor = await tx.objectStore('entries').openCursor();
      while (cursor) {
        const entry = cursor.value;
        const reflection = cleanText(entry.reflection);
        const page = cleanText(entry.page);
        if (reflection !== entry.reflection || page !== entry.page) {
          await cursor.update({ ...entry, reflection, page });
          markDirty(tx, 'entries', entry.id);
        }
        cursor = await cursor.continue();
      }
    }

    if (oldVersion >= 1 && oldVersion < 6) {
      // v6: a book of the Bible is its own kind of tag, picked from a submenu
      // under Book. Before this it had nowhere to live but the topic list, next
      // to a "Bible" book tag — so move those across. findMisfiledBibleTopics
      // is deliberately strict about which topics qualify: plenty of them share
      // a name with a book (Wisdom, Job, Acts) and must stay topics.
      //
      // updated_at is bumped so the new kind wins last-write-wins against the
      // copy any other device still holds, and each tag is queued for push.
      const tags = await tx.objectStore('tags').getAll();
      const entryTags = await tx.objectStore('entry_tags').getAll();
      const migrated_at = new Date().toISOString();
      for (const tag of findMisfiledBibleTopics(tags, entryTags)) {
        tx.objectStore('tags').put({ ...tag, kind: BIBLE_KIND, updated_at: migrated_at });
        markDirty(tx, 'tags', tag.id);
      }
    }
  },
});

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

// Queues a record for push. Sync sends exactly what's queued here — never a
// scan for records whose updated_at looks new, because those timestamps come
// from whichever device wrote them and can't be compared across clocks.
// Records written *by* a pull are deliberately not queued: that's what stops
// every pulled row from being echoed straight back to the server.
// Takes the caller's transaction (which must include 'sync_dirty') so the
// record and its queue entry commit together.
export function markDirty(tx, storeName, recordId) {
  tx.objectStore('sync_dirty').put({
    id: `${storeName}:${recordId}`,
    store: storeName,
    record_id: recordId,
    queued_at: now(),
  });
}
