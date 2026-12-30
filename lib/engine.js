// The practice engine: item bank, next-item selection, mastery updates.
// Everything here runs on the server. The client never decides whether an
// answer was right, and never chooses which letter comes next.

export const LETTERS = [
  { l: 'أ', word: 'أسد',     emoji: '🦁' },
  { l: 'ب', word: 'بيت',     emoji: '🏠' },
  { l: 'ت', word: 'تفاحة',   emoji: '🍎' },
  { l: 'ث', word: 'ثعلب',    emoji: '🦊' },
  { l: 'ج', word: 'جمل',     emoji: '🐪' },
  { l: 'ح', word: 'حصان',    emoji: '🐴' },
  { l: 'خ', word: 'خيار',    emoji: '🥒' },
  { l: 'د', word: 'دب',      emoji: '🐻' },
  { l: 'ذ', word: 'ذرة',     emoji: '🌽' },
  { l: 'ر', word: 'رمان',    emoji: '🍎' },
  { l: 'ز', word: 'زرافة',   emoji: '🦒' },
  { l: 'س', word: 'سمكة',    emoji: '🐟' },
  { l: 'ش', word: 'شمس',     emoji: '☀️' },
  { l: 'ص', word: 'صاروخ',   emoji: '🚀' },
  { l: 'ض', word: 'ضفدع',    emoji: '🐸' },
  { l: 'ط', word: 'طماطم',   emoji: '🍅' },
  { l: 'ظ', word: 'ظرف',     emoji: '✉️' },
  { l: 'ع', word: 'عصفور',   emoji: '🐦' },
  { l: 'غ', word: 'غزال',    emoji: '🦌' },
  { l: 'ف', word: 'فيل',     emoji: '🐘' },
  { l: 'ق', word: 'قطة',     emoji: '🐱' },
  { l: 'ك', word: 'كتاب',    emoji: '📚' },
  { l: 'ل', word: 'ليمون',   emoji: '🍋' },
  { l: 'م', word: 'موزة',    emoji: '🍌' },
  { l: 'ن', word: 'نجمة',    emoji: '⭐' },
  { l: 'ه', word: 'هدهد',    emoji: '🦜' },
  { l: 'و', word: 'وردة',    emoji: '🌹' },
  { l: 'ي', word: 'يد',      emoji: '✋' },
];

const BY_LETTER = new Map(LETTERS.map((x) => [x.l, x]));

export function itemFor(letter) {
  return BY_LETTER.get(letter) || null;
}

function pickDistractors(correct, all) {
  const pool = all.filter((x) => x !== correct);
  const out = [];
  while (out.length < 2 && pool.length) {
    const i = Math.floor(Math.random() * pool.length);
    out.push(pool.splice(i, 1)[0]);
  }
  return out;
}

// Choose the next letter for this child.
// Rules, in order:
//  1. letters never practised, if any (start with the easiest ones first)
//  2. letters whose review is due, weakest first
//  3. otherwise the weakest letter overall
export function chooseLetter(rows, now = new Date()) {
  const known = new Map(rows.map((r) => [r.letter, r]));
  const untouched = LETTERS.filter((x) => !known.has(x.l));
  if (untouched.length) return untouched[0].l;

  const due = rows
    .filter((r) => new Date(r.next_due).getTime() <= now.getTime())
    .sort((a, b) => a.strength - b.strength);
  if (due.length) return due[0].letter;

  const weakest = [...rows].sort((a, b) => a.strength - b.strength);
  return weakest[0].letter;
}

export function buildQuestion(letter) {
  const item = itemFor(letter);
  const others = pickDistractors(letter, LETTERS.map((x) => x.l));
  const choices = [letter, ...others].sort(() => Math.random() - 0.5);
  return { letter, word: item.word, emoji: item.emoji, choices };
}

// Mastery update. Strength moves toward 1 on a correct answer and drops
// sharply on a wrong one; the review interval grows with strength.
export function updateStrength(prev, correct) {
  const before = typeof prev === 'number' ? prev : 0;
  const after = correct
    ? Math.min(1, before + 0.18 * (1 - before) + 0.02)
    : Math.max(0, before * 0.55);
  const intervalDays = correct ? 0.5 + after * 10 : 0.02;
  return { strength: after, intervalDays };
}

export function strengthBucket(strength) {
  if (strength >= 0.8) return 3;
  if (strength >= 0.45) return 2;
  if (strength > 0) return 1;
  return 0;
}
