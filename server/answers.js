'use strict';

/**
 * Automatic answer checking.
 *
 * A typed answer is compared with every accepted form of the right answer
 * (the question's `answer`, split on "/", plus its optional `accept` list).
 * Both sides are normalised first, so these all match:
 *   - hamza / alef forms (أ إ آ ا), ى/ي, ة/ه, tashkeel, tatweel
 *   - the "ال" prefix on any word, punctuation, extra spaces
 *   - Arabic-Indic digits, Latin case and accents (é → e)
 * Then the result is:
 *   - 'exact'  the same text, or the answer inside a short sentence
 *   - 'close'  a small typo (edit distance scaled to the answer's length)
 *   - 'wrong'  anything else
 */

const MAX_EXTRA_WORDS = 2;

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD') // splits أ إ آ ؤ ئ into letter + hamza mark, é into e + accent
    .replace(/[̀-ͯ]/g, '') // Latin accents
    .replace(/[ً-ٰٟۖ-ۭ]/g, '') // Arabic tashkeel and hamza marks
    .replace(/ـ/g, '') // tatweel
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[ٱأإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Normalised words with the Arabic article removed ("الشلف" → "شلف"). */
function key(text) {
  return normalize(text)
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.startsWith('ال') ? w.slice(2) : w))
    .join(' ');
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** How many typos an answer of this length tolerates. */
function allowedTypos(length) {
  if (length <= 3) return 0;
  if (length <= 6) return 1;
  if (length <= 12) return 2;
  return Math.floor(length * 0.2);
}

function numbersIn(k) {
  return k.match(/\d+/g) || [];
}

function alternatives(question) {
  const fromAnswer = String(question.answer || '')
    .replace(/\([^)]*\)/g, ' ') // "(…)" in the displayed answer is extra info, not required
    .split(/\s*\/\s*/);
  const accept = Array.isArray(question.accept) ? question.accept : [];
  const seen = new Set();
  const out = [];
  for (const alt of [...fromAnswer, ...accept]) {
    const k = key(alt);
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

/** @returns {'exact'|'close'|'wrong'} */
function checkAnswer(guess, question) {
  const g = key(guess);
  if (!g) return 'wrong';
  const gCompact = g.replace(/ /g, '');
  const gWords = g.split(' ');
  const gNumbers = numbersIn(g);
  let best = 'wrong';

  for (const a of alternatives(question)) {
    const aCompact = a.replace(/ /g, '');
    const aWords = a.split(' ');

    if (g === a || gCompact === aCompact) return 'exact';

    // Numeric answers ("58", "1962"): the guess must contain that number and no other.
    if (/^\d+$/.test(aCompact)) {
      const nums = numbersIn(g.replace(/(\d) (?=\d{3}\b)/g, '$1'));
      if (nums.length && nums.every((n) => n === aCompact)) return 'exact';
      continue;
    }

    // The answer inside a short sentence: "هي مدينة قسنطينة".
    if (gWords.length - aWords.length <= MAX_EXTRA_WORDS && ` ${g} `.includes(` ${a} `)) {
      // Don't accept a guess that adds a different number ("1 نوفمبر 1955").
      const aNumbers = numbersIn(a);
      if (gNumbers.every((n) => aNumbers.includes(n))) return 'exact';
    }

    // Typos are forgiven in words, never in numbers ("1954" vs "1955").
    if (numbersIn(a).join() !== gNumbers.join()) continue;
    if (levenshtein(gCompact, aCompact) <= allowedTypos(aCompact.length)) best = 'close';
  }
  return best;
}

module.exports = { checkAnswer, normalize, key, alternatives };
