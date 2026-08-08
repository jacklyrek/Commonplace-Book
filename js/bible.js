// The books of the Bible — data and name-matching for the Book → Bible submenu.
//
// A book of the Bible is a tag of its own kind ('bible'), sitting alongside the
// entry's book tag ("Bible") rather than replacing it: filtering, sorting and
// grouping by book keep working unchanged, and the specific book is one extra
// tag. Deliberately DOM-free so the matching below can be unit-tested on its own.

export const BIBLE_KIND = 'bible';

// Name used when the Bible book tag has to be created from scratch. An existing
// tag that already reads as the Bible (see isBibleSource) is reused instead.
export const BIBLE_BOOK_NAME = 'Bible';

export const OLD_TESTAMENT = [
  'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy',
  'Joshua', 'Judges', 'Ruth', '1 Samuel', '2 Samuel',
  '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra',
  'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs',
  'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah', 'Lamentations',
  'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos',
  'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk',
  'Zephaniah', 'Haggai', 'Zechariah', 'Malachi',
];

export const NEW_TESTAMENT = [
  'Matthew', 'Mark', 'Luke', 'John', 'Acts',
  'Romans', '1 Corinthians', '2 Corinthians', 'Galatians', 'Ephesians',
  'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians', '1 Timothy',
  '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James',
  '1 Peter', '2 Peter', '1 John', '2 John', '3 John',
  'Jude', 'Revelation',
];

export const BIBLE_BOOKS = [...OLD_TESTAMENT, ...NEW_TESTAMENT];

export const TESTAMENTS = [
  { name: 'Old Testament', books: OLD_TESTAMENT },
  { name: 'New Testament', books: NEW_TESTAMENT },
];

/* ---------------- name matching ---------------- */

// Common ways a book gets written down, normalized key -> canonical name.
// Only unambiguous forms: "Phil" (Philippians or Philemon?) and bare "Jud"
// are left out, and one- or two-letter abbreviations that are ordinary English
// words ("Is", "Am", "Na") would do more harm than good.
const ALIASES = {
  gen: 'Genesis', exod: 'Exodus', exo: 'Exodus', lev: 'Leviticus', num: 'Numbers',
  deut: 'Deuteronomy', deu: 'Deuteronomy', josh: 'Joshua', jos: 'Joshua', judg: 'Judges',
  '1 sam': '1 Samuel', '1 sa': '1 Samuel', '2 sam': '2 Samuel', '2 sa': '2 Samuel',
  '1 kgs': '1 Kings', '1 ki': '1 Kings', '2 kgs': '2 Kings', '2 ki': '2 Kings',
  '1 chr': '1 Chronicles', '1 ch': '1 Chronicles', '2 chr': '2 Chronicles', '2 ch': '2 Chronicles',
  ezr: 'Ezra', neh: 'Nehemiah', esth: 'Esther', est: 'Esther',
  psa: 'Psalms', psalm: 'Psalms', pss: 'Psalms', ps: 'Psalms',
  prov: 'Proverbs', prv: 'Proverbs', eccl: 'Ecclesiastes', eccles: 'Ecclesiastes',
  ecc: 'Ecclesiastes', qoheleth: 'Ecclesiastes',
  song: 'Song of Solomon', 'song of songs': 'Song of Solomon', canticles: 'Song of Solomon',
  isa: 'Isaiah', jer: 'Jeremiah', lam: 'Lamentations', ezek: 'Ezekiel', eze: 'Ezekiel',
  dan: 'Daniel', hos: 'Hosea', obad: 'Obadiah', jon: 'Jonah', mic: 'Micah',
  nah: 'Nahum', hab: 'Habakkuk', zeph: 'Zephaniah', zep: 'Zephaniah', hag: 'Haggai',
  zech: 'Zechariah', zec: 'Zechariah', mal: 'Malachi',
  matt: 'Matthew', mat: 'Matthew', mt: 'Matthew', mk: 'Mark', mrk: 'Mark',
  lk: 'Luke', luk: 'Luke', jn: 'John', jhn: 'John', 'acts of the apostles': 'Acts',
  rom: 'Romans', '1 cor': '1 Corinthians', '1 co': '1 Corinthians',
  '2 cor': '2 Corinthians', '2 co': '2 Corinthians',
  gal: 'Galatians', eph: 'Ephesians', philippians: 'Philippians', php: 'Philippians',
  col: 'Colossians',
  '1 thess': '1 Thessalonians', '1 thes': '1 Thessalonians', '1 th': '1 Thessalonians',
  '2 thess': '2 Thessalonians', '2 thes': '2 Thessalonians', '2 th': '2 Thessalonians',
  '1 tim': '1 Timothy', '1 ti': '1 Timothy', '2 tim': '2 Timothy', '2 ti': '2 Timothy',
  tit: 'Titus', philem: 'Philemon', phlm: 'Philemon', heb: 'Hebrews', jas: 'James',
  '1 pet': '1 Peter', '1 pt': '1 Peter', '2 pet': '2 Peter', '2 pt': '2 Peter',
  '1 jn': '1 John', '2 jn': '2 John', '3 jn': '3 John',
  rev: 'Revelation', revelations: 'Revelation', apocalypse: 'Revelation',
};

// Lowercase, strip punctuation and the decorations a book name picks up
// ("The Book of…", "The Gospel According to…", "St."), and write ordinals as
// digits so "First Corinthians" and "I Cor." both land on "1 cor".
function normalize(name) {
  let s = String(name || '')
    .toLowerCase()
    .replace(/[.,;:'’"“”()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(/^the /, '');
  s = s.replace(/^(book|books|gospel|epistle|epistles|letter|letters) (of|to|according to) (the )?/, '');
  s = s.replace(/^(st|saint) /, '');
  s = s.replace(/^(first|1st|i) /, '1 ');
  s = s.replace(/^(second|2nd|ii) /, '2 ');
  s = s.replace(/^(third|3rd|iii) /, '3 ');
  s = s.replace(/ (bible|kjv|esv|niv|nkjv|nasb|rsv|nrsv|csb|nlt)$/, '');
  return s.trim();
}

const BY_NORMALIZED = new Map(BIBLE_BOOKS.map((book) => [normalize(book), book]));
for (const [alias, book] of Object.entries(ALIASES)) BY_NORMALIZED.set(alias, book);

// The canonical book name a tag name refers to, or null if it isn't one.
export function canonicalBibleBook(name) {
  return BY_NORMALIZED.get(normalize(name)) || null;
}

const ORDER = new Map(BIBLE_BOOKS.map((book, i) => [book, i]));

// Genesis-to-Revelation position, for sorting. Unknown names sort last.
export function bibleOrder(name) {
  const canonical = canonicalBibleBook(name);
  return canonical ? ORDER.get(canonical) : Number.MAX_SAFE_INTEGER;
}

const BIBLE_SOURCE_NAMES = new Set([
  'bible', 'holy bible', 'scripture', 'scriptures', 'holy scripture', 'holy scriptures',
  'word of god', 'sacred scripture',
]);

// Does this book tag name mean "the Bible"? Used to decide which book chip
// opens the submenu, so it accepts the handful of names one might have typed.
export function isBibleSource(name) {
  const s = String(name || '').toLowerCase().replace(/[.,'’"]/g, '').replace(/\s+/g, ' ').trim();
  return BIBLE_SOURCE_NAMES.has(s.replace(/^the /, ''));
}

/* ---------------- migration ---------------- */

// Tags that are really books of the Bible filed as plain topics — what the
// pre-submenu app produced, since a book of the Bible had nowhere else to go.
//
// Conservative on purpose: a topic qualifies only if its name is a book of the
// canon AND every entry carrying it is also tagged with the Bible as its book.
// Plenty of topics share a name with a book — Wisdom, Judges, Job, Acts, Revelation
// — and those stay exactly where they are.
export function findMisfiledBibleTopics(tags, entryTags) {
  const bibleSourceIds = new Set(
    tags.filter((t) => t.kind === 'book' && isBibleSource(t.name)).map((t) => t.id)
  );
  if (!bibleSourceIds.size) return [];

  const bibleEntryIds = new Set(
    entryTags.filter((link) => bibleSourceIds.has(link.tag_id)).map((link) => link.entry_id)
  );
  const usage = new Map();
  for (const link of entryTags) {
    if (!usage.has(link.tag_id)) usage.set(link.tag_id, []);
    usage.get(link.tag_id).push(link.entry_id);
  }

  return tags.filter((tag) => {
    if (tag.kind !== 'topic' || !canonicalBibleBook(tag.name)) return false;
    const used = usage.get(tag.id) || [];
    return used.length > 0 && used.every((entryId) => bibleEntryIds.has(entryId));
  });
}
