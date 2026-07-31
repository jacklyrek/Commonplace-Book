// Shuffle — browse full, untruncated quotes in random order, one at a time.
// Draws from the library's current filters (search, starred, tags) so shuffling
// from a filtered view stays inside that set.
// Uses a shuffle-bag: a fresh random order is dealt out and exhausted before
// reshuffling, so every entry surfaces once per round instead of true random
// picks clustering repeats.
import { listEntriesFull, listTags, toggleStar } from '../store.js';
import { libraryState, applyFilters } from './library.js';
import { h, icon, topbar } from '../ui.js';

let deck = [];
let lastId = null;

function reshuffle(entries) {
  deck = [...entries];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  if (deck.length > 1 && deck[0].id === lastId) {
    [deck[0], deck[1]] = [deck[1], deck[0]];
  }
}

// Human-readable labels for whatever the library is currently filtering by.
function filterLabels(allTags) {
  const bits = [];
  if (libraryState.star) bits.push({ name: 'Starred', kind: 'star' });
  for (const t of allTags) {
    if (libraryState.tagIds.has(t.id)) bits.push({ name: t.name, kind: t.kind });
  }
  if (libraryState.q) bits.push({ name: `“${libraryState.q}”`, kind: 'search' });
  return bits;
}

export async function renderShuffle(container) {
  const [allEntries, allTags] = await Promise.all([listEntriesFull(), listTags()]);

  // Drop stale tag filters (tag may have been orphaned by deletions), same as
  // the library does — otherwise a deleted tag silently empties the pool.
  for (const id of [...libraryState.tagIds]) {
    if (!allTags.some((t) => t.id === id)) libraryState.tagIds.delete(id);
  }

  let pool = [];

  const starBtn = h(
    'button',
    {
      class: 'iconbtn',
      'aria-label': 'Star',
      onclick: async (e) => {
        e.stopPropagation();
        const updated = await toggleStar(deck[0].id);
        deck[0].starred = updated.starred;
        starBtn.classList.toggle('starred', updated.starred);
      },
    },
    icon('star')
  );

  const card = h('div', { class: 'shuffle-card' });
  const stage = h('div', { class: 'shuffle-stage' }, card);
  const chiprow = h('div', { class: 'chiprow shuffle-filters' });
  const savebar = h(
    'div',
    { class: 'savebar' },
    h('button', { class: 'btn primary block', onclick: next }, icon('shuffle'), 'Next quote')
  );

  function renderCurrent() {
    const entry = deck[0];
    lastId = entry.id;
    starBtn.classList.toggle('starred', entry.starred);

    const sourceBits = [];
    if (entry.book) {
      sourceBits.push(h('span', { class: 'bookname' }, entry.book.name));
      if (entry.book.author) sourceBits.push(` — ${entry.book.author}`);
    }
    if (entry.page) sourceBits.push(`${sourceBits.length ? ' · ' : ''}p. ${entry.page}`);

    // replaceChildren (like container.append) stringifies a null argument to
    // the text "null" instead of skipping it, so filter absent sections out
    // first — see the same note in entryDetail.js.
    card.replaceChildren(
      ...[
        h('blockquote', { class: 'detail-quote shuffle-quote' }, entry.quote),
        sourceBits.length ? h('div', { class: 'detail-source' }, ...sourceBits) : null,
        entry.topics.length
          ? h(
              'div',
              { class: 'topicgrid' },
              entry.topics.map((t) => h('span', { class: 'chip small' }, t.name))
            )
          : null,
      ].filter((s) => s != null)
    );
  }

  function next() {
    deck.shift();
    if (!deck.length) reshuffle(pool);
    renderCurrent();
  }

  function renderEmpty(...children) {
    starBtn.hidden = true;
    savebar.hidden = true;
    card.replaceChildren(h('div', { class: 'empty' }, ...children));
  }

  // Recomputes the pool from the library's filters and starts a fresh round.
  function start() {
    pool = applyFilters([...allEntries]);
    const labels = filterLabels(allTags);

    chiprow.hidden = labels.length === 0;
    chiprow.replaceChildren(
      ...(labels.length
        ? [
            h('span', { class: 'shuffle-filters-label' }, 'Filtered by'),
            ...labels.map((l) =>
              h(
                'span',
                { class: 'chip small' },
                l.kind === 'book' ? icon('book') : l.kind === 'star' ? icon('star') : null,
                l.name
              )
            ),
          ]
        : [])
    );

    if (!pool.length) {
      if (!allEntries.length) {
        renderEmpty(
          h('div', { class: 'bigicon' }, icon('book')),
          h('h2', {}, 'Nothing to shuffle yet'),
          h('p', {}, 'Add a few entries first, then come back to browse them at random.')
        );
      } else {
        renderEmpty(
          h('h2', {}, 'No matches'),
          h('p', {}, 'Nothing matches the filters you have on. Clear them to shuffle everything.'),
          h(
            'button',
            {
              class: 'btn',
              onclick: () => {
                libraryState.q = '';
                libraryState.star = false;
                libraryState.tagIds.clear();
                start();
              },
            },
            icon('x'),
            'Clear filters'
          )
        );
      }
      return;
    }

    starBtn.hidden = false;
    savebar.hidden = false;
    reshuffle(pool);
    renderCurrent();
  }

  container.append(
    topbar({ title: 'Shuffle', back: true, actions: [starBtn] }),
    chiprow,
    stage,
    savebar
  );
  start();
}
