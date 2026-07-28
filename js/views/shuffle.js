// Shuffle — browse full, untruncated quotes in random order, one at a time.
// Uses a shuffle-bag: a fresh random order is dealt out and exhausted before
// reshuffling, so every entry surfaces once per round instead of true random
// picks clustering repeats.
import { listEntriesFull, toggleStar } from '../store.js';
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

export async function renderShuffle(container) {
  const entries = await listEntriesFull();

  if (!entries.length) {
    container.append(
      topbar({ title: 'Shuffle', back: true }),
      h(
        'div',
        { class: 'empty' },
        h('div', { class: 'bigicon' }, icon('book')),
        h('h2', {}, 'Nothing to shuffle yet'),
        h('p', {}, 'Add a few entries first, then come back to browse them at random.')
      )
    );
    return;
  }

  reshuffle(entries);

  const card = h('div', { class: 'shuffle-card' });
  const stage = h('div', { class: 'shuffle-stage' }, card);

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

    card.replaceChildren(
      h('blockquote', { class: 'detail-quote shuffle-quote' }, entry.quote),
      sourceBits.length ? h('div', { class: 'detail-source' }, ...sourceBits) : null,
      entry.topics.length
        ? h(
            'div',
            { class: 'topicgrid' },
            entry.topics.map((t) => h('span', { class: 'chip small' }, t.name))
          )
        : null
    );
  }

  function next() {
    deck.shift();
    if (!deck.length) reshuffle(entries);
    renderCurrent();
  }

  // Tap the card, or swipe in any direction, to draw the next quote.
  card.addEventListener('click', next);

  let touchStartX = 0;
  let touchStartY = 0;
  stage.addEventListener(
    'touchstart',
    (e) => {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );
  stage.addEventListener(
    'touchend',
    (e) => {
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.hypot(dx, dy) > 40) next();
    },
    { passive: true }
  );

  container.append(
    topbar({ title: 'Shuffle', back: true, actions: [starBtn] }),
    stage,
    h(
      'div',
      { class: 'savebar' },
      h(
        'button',
        { class: 'btn primary block', onclick: next },
        icon('shuffle'),
        'Next quote'
      )
    )
  );

  renderCurrent();
}
