// Add / Edit entry — §8.2, including the photo → crop → OCR → edit flow (§6).
import { getEntryFull, saveEntry, setEntryTags, ensureTag, ensureBibleTag, listTags } from '../store.js';
import {
  BIBLE_BOOK_NAME,
  BIBLE_KIND,
  TESTAMENTS,
  bibleOrder,
  canonicalBibleBook,
  isBibleSource,
} from '../bible.js';
import { h, icon, toast, topbar, showProgress } from '../ui.js';
import { downscaleImage } from '../images.js';
import { openCropper } from '../crop.js';
import { recognize, cancelOcr } from '../ocr.js';

export async function renderEntryForm(container, entryId = null) {
  const existing = entryId ? await getEntryFull(entryId) : null;
  if (entryId && !existing) {
    toast('Entry not found.');
    location.hash = '#/';
    return;
  }

  const allBookTags = await listTags('book');
  const topicTags = await listTags('topic');
  // Books of the Bible already in use, in Genesis-to-Revelation order — the
  // quick picks under the Bible chip.
  const bibleTags = (await listTags(BIBLE_KIND)).sort((a, b) => bibleOrder(a.name) - bibleOrder(b.name));

  // The Bible is a book like any other, but it gets its own chip up front
  // because choosing it opens a submenu of its books. If the tag already
  // exists that's the one the chip stands for, author and all.
  const bibleSourceTag = allBookTags.find((t) => isBibleSource(t.name)) || null;
  const bookTags = allBookTags.filter((t) => t !== bibleSourceTag);

  const state = {
    quote: existing?.quote || '',
    reflection: existing?.reflection || '',
    page: existing?.page || '',
    starred: existing?.starred || false,
    bookName: existing?.book?.name || '',
    bookAuthor: existing?.book?.author || '',
    bible: existing?.bible ? canonicalBibleBook(existing.bible.name) || existing.bible.name : '',
    topics: existing ? existing.topics.map((t) => t.name) : [],
  };

  /* ---------- quote ---------- */

  const quoteBox = h('textarea', {
    class: 'input quotebox',
    placeholder: 'Type or paste the passage — or use “From photo”.',
    oninput: (e) => {
      state.quote = e.target.value;
      autogrow(e.target);
    },
  });
  quoteBox.value = state.quote;

  function autogrow(el) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 420)}px`;
  }

  /* ---------- photo → crop → OCR (photo is discarded after extraction) ---------- */

  async function handlePhoto(file) {
    if (!file) return;
    let photo;
    try {
      photo = await downscaleImage(file, 2000, 0.87);
    } catch {
      toast('Could not read that image.');
      return;
    }

    const cropped = await openCropper(photo);
    if (!cropped) return; // cancelled

    let cancelled = false;
    const progress = showProgress('Loading OCR engine…', {
      onCancel: () => {
        cancelled = true;
        cancelOcr();
      },
    });
    let text = '';
    try {
      text = await recognize(cropped, (pct, label) => progress.update(pct, label));
    } catch (err) {
      if (!cancelled) {
        progress.close();
        console.error(err);
        toast('Text recognition failed — you can still type the passage.');
      }
    }
    if (cancelled) return;
    progress.close();

    if (text) {
      state.quote = state.quote.trim() ? `${state.quote.trim()}\n\n${text}` : text;
      quoteBox.value = state.quote;
      autogrow(quoteBox);
      toast('Text extracted — edit it below.');
    } else {
      toast('No text found in that crop — try a tighter, straighter shot.');
    }
  }

  const cameraInput = h('input', {
    type: 'file',
    accept: 'image/*',
    capture: 'environment',
    hidden: true,
    onchange: (e) => {
      handlePhoto(e.target.files[0]);
      e.target.value = '';
    },
  });
  const libraryInput = h('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onchange: (e) => {
      handlePhoto(e.target.files[0]);
      e.target.value = '';
    },
  });

  /* ---------- book picker: tap the Bible, an existing book, or create one ---------- */

  const bookChipWrap = h('div', { class: 'chipwrap' });
  const authorHint = h('div', { class: 'hint' });
  const bibleChipWrap = h('div', { class: 'chipwrap' });
  const bibleField = h(
    'div',
    { class: 'subfield', hidden: true },
    h('label', {}, 'Book of the Bible'),
    bibleChipWrap
  );

  const newBookName = h('input', {
    class: 'input',
    type: 'text',
    placeholder: 'New book title',
    autocomplete: 'off',
    oninput: (e) => {
      state.bookName = e.target.value;
      state.bookAuthor = newBookAuthor.value;
      renderBookField();
    },
  });
  const newBookAuthor = h('input', {
    class: 'input',
    type: 'text',
    placeholder: 'Author (optional)',
    autocomplete: 'off',
    oninput: (e) => {
      state.bookAuthor = e.target.value;
    },
  });
  // Open by default when there are no books to pick from yet.
  const newBookPanel = h(
    'div',
    { class: 'newbook', hidden: allBookTags.length > 0 },
    newBookName,
    newBookAuthor
  );

  function selectedBook() {
    return allBookTags.find((t) => t.name.toLowerCase() === state.bookName.trim().toLowerCase());
  }

  const bibleSelected = () => isBibleSource(state.bookName);

  function openNewBook(open) {
    newBookPanel.hidden = !open;
    if (open) {
      // Whatever is typed in the panel becomes the (new) book.
      state.bookName = newBookName.value;
      state.bookAuthor = newBookAuthor.value;
      state.bible = '';
      newBookName.focus();
    } else {
      newBookName.value = '';
      newBookAuthor.value = '';
    }
  }

  function selectBook(name, author) {
    state.bookName = name;
    state.bookAuthor = author || '';
    // A book of the Bible only means anything while the Bible is the book.
    if (!isBibleSource(name)) state.bible = '';
    openNewBook(false);
  }

  function clearBook() {
    state.bookName = '';
    state.bookAuthor = '';
    state.bible = '';
  }

  async function chooseBibleBook() {
    const choice = await openBibleSheet(state.bible);
    if (choice) {
      state.bible = choice;
      renderBookField();
    }
  }

  function renderBookChips() {
    const selected = selectedBook();
    const onBible = bibleSelected();
    bookChipWrap.replaceChildren(
      h(
        'button',
        {
          type: 'button',
          class: `chip ${onBible ? 'active' : ''}`,
          onclick: () => {
            if (onBible) {
              clearBook(); // tap again to deselect
            } else {
              selectBook(bibleSourceTag?.name || BIBLE_BOOK_NAME, bibleSourceTag?.author);
              // Picking the Bible is only half the answer — go straight to which book.
              if (!state.bible) chooseBibleBook();
            }
            renderBookField();
          },
        },
        icon('book'),
        bibleSourceTag?.name || BIBLE_BOOK_NAME
      ),
      ...bookTags.map((t) =>
        h(
          'button',
          {
            type: 'button',
            class: `chip ${selected?.id === t.id ? 'active' : ''}`,
            onclick: () => {
              if (selected?.id === t.id) {
                clearBook(); // tap again to deselect
              } else {
                selectBook(t.name, t.author);
              }
              renderBookField();
            },
          },
          icon('book'),
          t.name
        )
      ),
      h(
        'button',
        {
          type: 'button',
          class: `chip ${!newBookPanel.hidden ? 'active' : ''}`,
          onclick: () => {
            openNewBook(newBookPanel.hidden);
            renderBookField();
          },
        },
        icon('plus'),
        'New book'
      )
    );
    authorHint.textContent = selectedBook()?.author ? `by ${selectedBook().author}` : '';
  }

  // The submenu under the Bible chip: the books already in use as one-tap
  // chips, and the full canon a tap further in.
  function renderBibleChips() {
    bibleField.hidden = !bibleSelected();
    if (bibleField.hidden) return;

    const options = bibleTags.map((t) => ({
      value: canonicalBibleBook(t.name) || t.name,
      label: t.name,
    }));
    if (state.bible && !options.some((o) => o.value === state.bible)) {
      options.push({ value: state.bible, label: state.bible });
    }
    options.sort((a, b) => bibleOrder(a.value) - bibleOrder(b.value));

    bibleChipWrap.replaceChildren(
      ...options.map((o) =>
        h(
          'button',
          {
            type: 'button',
            class: `chip ${o.value === state.bible ? 'active' : ''}`,
            onclick: () => {
              state.bible = o.value === state.bible ? '' : o.value;
              renderBibleChips();
            },
          },
          o.label
        )
      ),
      h(
        'button',
        { type: 'button', class: 'chip', onclick: chooseBibleBook },
        icon('search'),
        'All books'
      )
    );
  }

  function renderBookField() {
    renderBookChips();
    renderBibleChips();
  }

  /* ---------- topic tags: tap to toggle existing, add new below ---------- */

  const topicChipWrap = h('div', { class: 'chipwrap' });

  const hasTopic = (name) => state.topics.some((t) => t.toLowerCase() === name.toLowerCase());

  function toggleTopic(name) {
    if (hasTopic(name)) {
      state.topics = state.topics.filter((t) => t.toLowerCase() !== name.toLowerCase());
    } else {
      state.topics.push(name);
    }
    renderTopicChips();
  }

  function renderTopicChips() {
    // Existing topics first (alphabetical), then any new ones added this session.
    const extras = state.topics.filter(
      (name) => !topicTags.some((t) => t.name.toLowerCase() === name.toLowerCase())
    );
    const chip = (name, active) =>
      h(
        'button',
        { type: 'button', class: `chip ${active ? 'active' : ''}`, onclick: () => toggleTopic(name) },
        name
      );
    topicChipWrap.replaceChildren(
      ...topicTags.map((t) => chip(t.name, hasTopic(t.name))),
      ...extras.map((name) => chip(name, true))
    );
  }

  const topicInput = h('input', {
    class: 'input',
    type: 'text',
    placeholder: 'New topic',
    autocomplete: 'off',
    autocapitalize: 'none',
    onkeydown: (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        addTopic();
      }
    },
  });

  function addTopic() {
    const name = topicInput.value.replace(/,/g, '').trim();
    if (name && !hasTopic(name)) state.topics.push(name);
    topicInput.value = '';
    renderTopicChips();
  }

  /* ---------- page + reflection ---------- */

  const pageInput = h('input', {
    class: 'input',
    type: 'text',
    inputmode: 'numeric',
    placeholder: 'e.g. 142',
    oninput: (e) => {
      state.page = e.target.value;
    },
  });
  pageInput.value = state.page;

  const reflectionBox = h('textarea', {
    class: 'input',
    placeholder: 'Your own thoughts on this passage…',
    oninput: (e) => {
      state.reflection = e.target.value;
    },
  });
  reflectionBox.value = state.reflection;

  /* ---------- save ---------- */

  let saving = false;
  async function save() {
    if (saving) return;
    if (!state.quote.trim()) {
      toast('The quote is empty — add the passage first.');
      quoteBox.focus();
      return;
    }
    saving = true;
    try {
      const entry = await saveEntry({
        ...(existing || {}),
        quote: state.quote.trim(),
        reflection: state.reflection.trim() || null,
        page: state.page.trim() || null,
        starred: state.starred,
      });

      const tagIds = [];
      if (state.bookName.trim()) {
        const book = await ensureTag(state.bookName, 'book', state.bookAuthor);
        tagIds.push(book.id);
      }
      if (bibleSelected() && state.bible) {
        const bibleBook = await ensureBibleTag(state.bible);
        tagIds.push(bibleBook.id);
      }
      for (const name of state.topics) {
        const topic = await ensureTag(name, 'topic');
        tagIds.push(topic.id);
      }
      await setEntryTags(entry.id, tagIds);

      toast(existing ? 'Entry updated.' : 'Entry saved.');
      location.replace(`#/entry/${entry.id}`);
    } catch (err) {
      console.error(err);
      toast('Saving failed — please try again.');
      saving = false;
    }
  }

  /* ---------- layout ---------- */

  const reflectionDetails = h(
    'details',
    { class: 'reflection', open: !!state.reflection },
    h('summary', {}, state.reflection ? 'Reflection' : 'Add a reflection (optional)'),
    reflectionBox
  );

  container.append(
    topbar({ title: existing ? 'Edit entry' : 'New entry', back: true }),
    h(
      'div',
      { class: 'field' },
      h('label', {}, 'Quote'),
      quoteBox,
      h(
        'div',
        { style: 'display:flex;gap:10px;margin-top:10px' },
        h('button', { class: 'btn', onclick: () => cameraInput.click() }, icon('camera'), 'From photo'),
        h('button', { class: 'btn', onclick: () => libraryInput.click() }, icon('image'), 'Choose photo')
      ),
      cameraInput,
      libraryInput
    ),
    h(
      'div',
      { class: 'field' },
      h('label', {}, 'Book'),
      bookChipWrap,
      authorHint,
      bibleField,
      newBookPanel
    ),
    h(
      'div',
      { class: 'field' },
      h('label', {}, 'Topics'),
      topicChipWrap,
      h(
        'div',
        { class: 'addrow' },
        topicInput,
        h('button', { class: 'btn', onclick: addTopic }, 'Add')
      )
    ),
    h('div', { class: 'field' }, h('label', {}, 'Page'), pageInput),
    h('div', { class: 'field' }, reflectionDetails),
    h('div', { style: 'height:64px' }),
    h(
      'div',
      { class: 'savebar' },
      h('button', { class: 'btn primary block', onclick: save }, existing ? 'Save changes' : 'Save entry')
    )
  );

  autogrow(quoteBox);
  renderBookField();
  renderTopicChips();
}

/* ---------- the Bible submenu: every book, Old then New Testament ---------- */

// Bottom sheet over the form (same shape as the Library's tag filter), with a
// search box because 66 chips is a lot to scan. Resolves with the book chosen,
// or null if it was dismissed — in which case the current pick stands.
function openBibleSheet(current) {
  return new Promise((resolve) => {
    const close = (choice) => {
      overlay.remove();
      resolve(choice);
    };

    const sections = TESTAMENTS.map((testament) => {
      const wrap = h('div', { class: 'chipwrap' });
      return {
        books: testament.books,
        wrap,
        el: h('div', { class: 'sheet-section' }, h('h3', {}, testament.name), wrap),
      };
    });
    const emptyMsg = h('p', { class: 'hint', hidden: true }, 'No book matches your search.');

    let q = '';
    const renderSections = () => {
      const ql = q.trim().toLowerCase();
      // Match on the typed text, but also on what it resolves to, so "1 Cor"
      // and "Song of Songs" find their book.
      const canonical = ql ? canonicalBibleBook(ql) : null;
      let shown = 0;
      for (const section of sections) {
        const books = section.books.filter(
          (book) => !ql || book.toLowerCase().includes(ql) || book === canonical
        );
        shown += books.length;
        section.wrap.replaceChildren(
          ...books.map((book) =>
            h(
              'button',
              {
                type: 'button',
                class: `chip ${book === current ? 'active' : ''}`,
                onclick: () => close(book),
              },
              book
            )
          )
        );
        section.el.hidden = books.length === 0;
      }
      emptyMsg.hidden = shown > 0;
    };

    const searchInput = h('input', {
      class: 'input',
      type: 'search',
      placeholder: 'Search books…',
      autocomplete: 'off',
      oninput: (e) => {
        q = e.target.value;
        renderSections();
      },
    });

    const overlay = h(
      'div',
      { class: 'overlay overlay-bottom', onclick: (e) => e.target === overlay && close(null) },
      h(
        'div',
        { class: 'dialog sheet' },
        h(
          'div',
          { class: 'sheet-header' },
          h('h2', {}, 'Book of the Bible'),
          h('button', { class: 'iconbtn', 'aria-label': 'Close', onclick: () => close(null) }, icon('x'))
        ),
        searchInput,
        h('div', { class: 'sheet-body' }, ...sections.map((s) => s.el), emptyMsg)
      )
    );
    document.getElementById('overlays').append(overlay);
    renderSections();
  });
}
