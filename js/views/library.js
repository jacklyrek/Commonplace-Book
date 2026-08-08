// Library (home) — §8.1: reverse-chron list, search, filter chips, sort, star
// filter, resurface-random, floating "+".
import { listEntriesFull, toggleStar, tagCounts, listTags } from '../store.js';
import { BIBLE_KIND, bibleOrder } from '../bible.js';
import { h, icon, fmtDate, debounce, topbar, tagIcon, sourceBits } from '../ui.js';

// Kept across navigations so Browse can hand off a tag filter and back-nav
// returns to the same filtered view.
export const libraryState = {
  q: '',
  tagIds: new Set(),
  star: false,
  sort: 'date', // 'date' | 'book' | 'author'
};

function matches(entry, q) {
  if (!q) return true;
  const hay = [
    entry.quote,
    entry.reflection,
    entry.page,
    entry.book?.name,
    entry.book?.author,
    entry.bible?.name,
    ...entry.topics.map((t) => t.name),
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((word) => hay.includes(word));
}

function sortEntries(entries, sort) {
  const byDateDesc = (a, b) => b.created_at.localeCompare(a.created_at);
  if (sort === 'book' || sort === 'author') {
    const key = (e) => (sort === 'book' ? e.book?.name : e.book?.author) || null;
    return entries.sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      if (ka && kb) {
        const cmp = ka.localeCompare(kb, undefined, { sensitivity: 'base' });
        if (cmp) return cmp;
        // Within one book, scripture reads Genesis to Revelation rather than
        // newest first.
        if (sort === 'book' && (a.bible || b.bible)) {
          const order = bibleOrder(a.bible?.name) - bibleOrder(b.bible?.name);
          if (order) return order;
        }
        return byDateDesc(a, b);
      }
      if (ka) return -1; // entries without a book/author sort last
      if (kb) return 1;
      return byDateDesc(a, b);
    });
  }
  return entries.sort(byDateDesc);
}

// Exported so Shuffle can draw from exactly the set the library is showing
// (note: sorts in place — hand it a copy).
export function applyFilters(entries) {
  let out = entries;
  if (libraryState.star) out = out.filter((e) => e.starred);
  if (libraryState.tagIds.size) {
    out = out.filter((e) => {
      const ids = new Set(e.tags.map((t) => t.id));
      return [...libraryState.tagIds].every((id) => ids.has(id));
    });
  }
  out = out.filter((e) => matches(e, libraryState.q));
  return sortEntries(out, libraryState.sort);
}

function tagFilterChip(tag, count, onToggle) {
  return h(
    'button',
    {
      type: 'button',
      class: `chip ${libraryState.tagIds.has(tag.id) ? 'active' : ''}`,
      onclick: () => {
        libraryState.tagIds.has(tag.id)
          ? libraryState.tagIds.delete(tag.id)
          : libraryState.tagIds.add(tag.id);
        onToggle();
      },
    },
    tagIcon(tag.kind),
    tag.name,
    h('span', { class: 'count' }, String(count))
  );
}

// Bottom sheet: every book/topic laid out at once (with a search box to
// narrow a long list) so picking several tags doesn't mean scrubbing back
// and forth across a horizontal scroller. Each chip's count reflects entries
// matching the selection so far *plus* that tag — how many you'd get by
// adding it — recomputed after every toggle.
function openTagSheet(allTags, entries, usedTagIds, onChange) {
  const candidateTags = allTags.filter((t) => usedTagIds.has(t.id) || libraryState.tagIds.has(t.id));
  const books = candidateTags.filter((t) => t.kind === 'book');
  const bibleBooks = candidateTags
    .filter((t) => t.kind === BIBLE_KIND)
    .sort((a, b) => bibleOrder(a.name) - bibleOrder(b.name));
  const topics = candidateTags.filter((t) => t.kind === 'topic');
  let q = '';

  const close = () => overlay.remove();

  const bookWrap = h('div', { class: 'chipwrap' });
  const bibleWrap = h('div', { class: 'chipwrap' });
  const topicWrap = h('div', { class: 'chipwrap' });
  const bookSection = h('div', { class: 'sheet-section' }, h('h3', {}, 'Books'), bookWrap);
  const bibleSection = h('div', { class: 'sheet-section' }, h('h3', {}, 'Books of the Bible'), bibleWrap);
  const topicSection = h('div', { class: 'sheet-section' }, h('h3', {}, 'Topics'), topicWrap);
  const emptyMsg = h('p', { class: 'hint' }, 'No tags match your search.');

  const renderSections = () => {
    const counts = tagCounts(entries, libraryState.tagIds);
    const toggle = () => {
      renderSections();
      onChange();
    };
    const ql = q.trim().toLowerCase();
    // A tag with zero overlap can never narrow the result set further, so drop
    // it from the list — unless it's already selected, so it stays reachable
    // to deselect even if the current combination has emptied out.
    const visible = (t) => libraryState.tagIds.has(t.id) || (counts.get(t.id) || 0) > 0;
    const match = (t) => visible(t) && (!ql || t.name.toLowerCase().includes(ql));
    const fb = books.filter(match);
    const fbible = bibleBooks.filter(match);
    const ft = topics.filter(match);
    bookWrap.replaceChildren(...fb.map((t) => tagFilterChip(t, counts.get(t.id) || 0, toggle)));
    bibleWrap.replaceChildren(...fbible.map((t) => tagFilterChip(t, counts.get(t.id) || 0, toggle)));
    topicWrap.replaceChildren(...ft.map((t) => tagFilterChip(t, counts.get(t.id) || 0, toggle)));
    bookSection.hidden = fb.length === 0;
    bibleSection.hidden = fbible.length === 0;
    topicSection.hidden = ft.length === 0;
    emptyMsg.hidden = fb.length + fbible.length + ft.length > 0;
    emptyMsg.textContent = ql
      ? 'No tags match your search.'
      : 'No other tags overlap with your selection.';
  };

  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Search tags…',
    oninput: (e) => {
      q = e.target.value;
      renderSections();
    },
  });

  const overlay = h(
    'div',
    { class: 'overlay overlay-bottom', onclick: (e) => e.target === overlay && close() },
    h(
      'div',
      { class: 'dialog sheet' },
      h(
        'div',
        { class: 'sheet-header' },
        h('h2', {}, 'Filter by tag'),
        h('button', { class: 'iconbtn', 'aria-label': 'Close', onclick: close }, icon('x'))
      ),
      searchInput,
      h('div', { class: 'sheet-body' }, bookSection, bibleSection, topicSection, emptyMsg),
      h(
        'div',
        { class: 'sheet-actions' },
        h(
          'button',
          {
            class: 'btn',
            onclick: () => {
              libraryState.tagIds.clear();
              renderSections();
              onChange();
            },
          },
          'Clear tags'
        ),
        h('button', { class: 'btn primary', onclick: close }, 'Done')
      )
    )
  );
  document.getElementById('overlays').append(overlay);
  renderSections();
}

function entryCard(entry, onStarChange) {
  const starBtn = h(
    'button',
    {
      class: `iconbtn ${entry.starred ? 'starred' : ''}`,
      'aria-label': entry.starred ? 'Unstar' : 'Star',
      onclick: async (e) => {
        e.stopPropagation();
        const updated = await toggleStar(entry.id);
        entry.starred = updated.starred;
        starBtn.classList.toggle('starred', entry.starred);
        onStarChange();
      },
    },
    icon('star')
  );

  const source = sourceBits(entry);

  return h(
    'article',
    { class: 'card', onclick: () => (location.hash = `#/entry/${entry.id}`) },
    h('div', { class: 'quote' }, entry.quote),
    source.length ? h('div', { class: 'meta' }, ...source) : null,
    entry.topics.length
      ? h(
          'div',
          { class: 'topics' },
          entry.topics.map((t) => h('span', { class: 'chip small' }, t.name))
        )
      : null,
    h(
      'div',
      { class: 'cardfoot' },
      h('span', {}, fmtDate(entry.created_at)),
      starBtn
    )
  );
}

export async function renderLibrary(container) {
  const [entries, allTags] = await Promise.all([listEntriesFull(), listTags()]);
  const usedTagIds = new Set(entries.flatMap((e) => e.tags.map((t) => t.id)));

  // Drop stale tag filters (tag may have been orphaned by deletions).
  for (const id of [...libraryState.tagIds]) {
    if (!allTags.some((t) => t.id === id)) libraryState.tagIds.delete(id);
  }

  const list = h('div', { class: 'cards' });
  const chiprow = h('div', { class: 'chiprow' });

  const renderList = () => {
    const filtered = applyFilters([...entries]);
    list.replaceChildren(
      ...(filtered.length
        ? filtered.map((e) => entryCard(e, renderList))
        : [emptyState(entries.length)])
    );
  };

  const renderChips = () => {
    const hasFilters = libraryState.star || libraryState.tagIds.size || libraryState.q;
    const sortSel = h(
      'select',
      {
        class: 'sortsel',
        'aria-label': 'Sort entries',
        onchange: (e) => {
          libraryState.sort = e.target.value;
          renderList();
        },
      },
      h('option', { value: 'date' }, 'Newest'),
      h('option', { value: 'book' }, 'By book'),
      h('option', { value: 'author' }, 'By author')
    );
    sortSel.value = libraryState.sort;

    const activeTags = allTags.filter((t) => libraryState.tagIds.has(t.id));

    const activeTagChip = (tag) =>
      h(
        'button',
        {
          class: 'chip active',
          'aria-label': `Remove ${tag.name} filter`,
          onclick: () => {
            libraryState.tagIds.delete(tag.id);
            renderChips();
            renderList();
          },
        },
        tagIcon(tag.kind),
        tag.name,
        icon('x')
      );

    const filterBtn = h(
      'button',
      {
        class: 'chip',
        onclick: () =>
          openTagSheet(allTags, entries, usedTagIds, () => {
            renderChips();
            renderList();
          }),
      },
      icon('tag'),
      'Tags',
      libraryState.tagIds.size
        ? h('span', { class: 'count' }, String(libraryState.tagIds.size))
        : null
    );

    chiprow.replaceChildren(
      ...[
        sortSel,
        h(
          'button',
          {
            class: `chip ${libraryState.star ? 'active' : ''}`,
            onclick: () => {
              libraryState.star = !libraryState.star;
              renderChips();
              renderList();
            },
          },
          icon('star'),
          'Starred'
        ),
        filterBtn,
        ...activeTags.map(activeTagChip),
        hasFilters
          ? h(
              'button',
              {
                class: 'chip',
                onclick: () => {
                  libraryState.q = '';
                  libraryState.star = false;
                  libraryState.tagIds.clear();
                  searchInput.value = '';
                  renderChips();
                  renderList();
                },
              },
              icon('x'),
              'Clear'
            )
          : null,
      ].filter(Boolean)
    );
  };

  const searchInput = h('input', {
    class: 'search',
    type: 'search',
    placeholder: 'Search quotes, books, tags…',
    value: libraryState.q,
    oninput: debounce((e) => {
      libraryState.q = e.target.value.trim();
      renderList();
      renderChips();
    }, 120),
  });

  container.append(
    topbar({
      title: 'Commonplace Book',
      actions: [
        h(
          'button',
          {
            class: 'iconbtn',
            'aria-label': 'Shuffle through quotes',
            onclick: () => (location.hash = '#/shuffle'),
          },
          icon('shuffle')
        ),
      ],
    }),
    h('div', { class: 'searchwrap' }, icon('search'), searchInput),
    chiprow,
    list,
    h(
      'button',
      { class: 'fab', 'aria-label': 'Add entry', onclick: () => (location.hash = '#/add') },
      icon('plus')
    )
  );

  renderChips();
  renderList();
}

function emptyState(totalCount) {
  if (totalCount === 0) {
    return h(
      'div',
      { class: 'empty' },
      h('div', { class: 'bigicon' }, icon('book')),
      h('h2', {}, 'Your commonplace book is empty'),
      h('p', {}, 'Capture a passage from a book — by photo or by hand.'),
      h(
        'button',
        { class: 'btn primary', onclick: () => (location.hash = '#/add') },
        icon('plus'),
        'Add your first entry'
      )
    );
  }
  return h(
    'div',
    { class: 'empty' },
    h('h2', {}, 'No matches'),
    h('p', {}, 'Try a different search or clear the filters.')
  );
}
