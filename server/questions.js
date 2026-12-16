'use strict';

const fs = require('fs');
const path = require('path');

const QUESTIONS_FILE = path.join(__dirname, '..', 'data', 'questions.json');
const POINTS = [200, 400, 600];
const CATEGORIES_PER_GAME = 6;
const QUESTIONS_PER_CELL = 2;

let lastGood = null;

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function isValidQuestion(q) {
  return q && typeof q === 'object'
    && typeof q.category === 'string' && q.category.trim()
    && POINTS.includes(Number(q.points))
    && typeof q.question === 'string' && q.question.trim()
    && typeof q.answer === 'string' && q.answer.trim()
    && (q.image === undefined || q.image === null || typeof q.image === 'string')
    && (q.accept === undefined || (Array.isArray(q.accept) && q.accept.every((a) => typeof a === 'string')));
}

/**
 * Reads data/questions.json fresh each time, so edits apply on the next game
 * without restarting the server. Falls back to the last valid copy if the file
 * is broken.
 */
function loadQuestions() {
  try {
    const raw = JSON.parse(fs.readFileSync(QUESTIONS_FILE, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.questions;
    if (!Array.isArray(list)) throw new Error('questions.json must contain an array');
    const valid = list.filter(isValidQuestion).map((q) => ({
      category: q.category.trim(),
      points: Number(q.points),
      question: q.question.trim(),
      answer: q.answer.trim(),
      image: q.image ? String(q.image).trim() : null,
      accept: Array.isArray(q.accept) ? q.accept.map((a) => a.trim()).filter(Boolean) : [],
    }));
    const skipped = list.length - valid.length;
    if (skipped) console.warn(`[questions] skipped ${skipped} invalid entries`);
    lastGood = valid;
    return valid;
  } catch (err) {
    console.error('[questions] failed to load questions.json:', err.message);
    if (lastGood) return lastGood;
    throw err;
  }
}

/**
 * Builds a board of 6 categories × 3 cells (200/400/600). Each cell gets up to
 * 2 questions: the first is asked, the second is used by the "swap question"
 * lifeline.
 *
 * `used` holds the questions this room has already seen. Unseen questions are
 * always preferred, and categories with the most unseen questions are picked
 * first, so a room only sees a repeat once it has gone through the whole bank.
 */
function buildBoard(used = new Set()) {
  const questions = loadQuestions();
  const byCat = new Map();
  for (const q of questions) {
    if (!byCat.has(q.category)) byCat.set(q.category, { 200: [], 400: [], 600: [] });
    byCat.get(q.category)[q.points].push(q);
  }
  const fresh = (list) => list.filter((q) => !used.has(q.question));
  const eligible = shuffle([...byCat.entries()].filter(([, levels]) => POINTS.every((p) => levels[p].length > 0)));

  // Categories that still have an unseen question at every level come first,
  // then the ones with the most unseen questions overall.
  const score = ([, levels]) => {
    const unseen = POINTS.map((p) => fresh(levels[p]).length);
    return (unseen.every((n) => n > 0) ? 1000 : 0) + unseen.reduce((a, b) => a + b, 0);
  };
  const chosen = eligible
    .map((entry) => ({ entry, s: score(entry) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, CATEGORIES_PER_GAME)
    .map(({ entry }) => entry);

  return {
    categories: shuffle(chosen).map(([name, levels]) => ({
      name,
      cells: POINTS.map((points) => {
        const unseen = shuffle(fresh(levels[points]));
        const seen = shuffle(levels[points].filter((q) => used.has(q.question)));
        return {
          points,
          questions: [...unseen, ...seen].slice(0, QUESTIONS_PER_CELL),
          used: false,
          wonBy: null,
        };
      }),
    })),
  };
}

module.exports = { buildBoard, loadQuestions, POINTS };
