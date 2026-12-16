'use strict';

const { buildBoard } = require('./questions');
const { checkAnswer } = require('./answers');
const { fail } = require('./errors');

const QUESTION_SECONDS = Number(process.env.QUESTION_SECONDS) || 30;
const REVEAL_SECONDS = Number(process.env.REVEAL_SECONDS) || 8; // the answer screen moves on by itself
const ANSWER_MAX = 80;
const CALL_FRIEND_BONUS_SECONDS = 30;
const LIFELINES = ['call', 'swap', 'double'];

function freshLifelines() {
  return { call: true, swap: true, double: true };
}

function clearTimer(room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
}

/**
 * (Re)starts the countdown for the current attempt. The server owns the clock:
 * when it runs out, the attempt counts as a wrong answer.
 */
function startTimer(room, seconds) {
  clearTimer(room);
  const c = room.game.current;
  const attempt = c.attempt;
  const ms = Math.round(seconds * 1000);
  c.endsAt = Date.now() + ms;
  c.durationMs = ms;
  room.timer = setTimeout(() => {
    room.timer = null;
    const g = room.game;
    if (g && g.current === c && g.phase === 'question' && c.attempt === attempt) {
      c.guesses.push({ team: c.answering, by: null, text: null, verdict: 'timeout' });
      failAttempt(room, 'timeout');
      room.notify();
    }
  }, ms);
}

function event(room, data) {
  const g = room.game;
  g.eventSeq = (g.eventSeq || 0) + 1;
  g.event = { id: g.eventSeq, ...data };
}

function cellOf(room) {
  const { cat, row } = room.game.current;
  return room.game.board.categories[cat].cells[row];
}

function start(room) {
  const board = buildBoard(room.seenQuestions);
  if (board.categories.length === 0) fail('لا توجد أسئلة كافية في ملف الأسئلة');
  for (const t of room.teams) {
    t.score = 0;
    t.lifelines = freshLifelines();
  }
  room.game = {
    board,
    turn: Math.random() < 0.5 ? 0 : 1,
    phase: 'board', // board | question | reveal | over
    current: null,
    reveal: null,
    winner: null,
    event: null,
    eventSeq: 0,
  };
  room.phase = 'game';
  event(room, { type: 'start', team: room.game.turn });
}

function reset(room) {
  clearTimer(room);
  room.game = null;
  room.phase = 'lobby';
  for (const t of room.teams) {
    t.score = 0;
    t.lifelines = freshLifelines();
  }
}

function pick(room, { player, isHost }, payload) {
  const g = room.game;
  if (g.phase !== 'board') fail('ليس وقت اختيار سؤال');
  // The host may pick for a team only if nobody from that team is connected (so the game never gets stuck).
  const turnTeamOnline = room.teamMembers(g.turn).some((p) => p.connected);
  if (player.team !== g.turn && !(isHost && !turnTeamOnline)) fail('ليس دور فريقك');
  const cat = Number(payload && payload.cat);
  const row = Number(payload && payload.row);
  if (!Number.isInteger(cat) || !Number.isInteger(row)) fail('خانة غير صالحة');
  const category = g.board.categories[cat];
  const cell = category && category.cells[row];
  if (!cell) fail('خانة غير صالحة');
  if (cell.used) fail('هذه الخانة استُعملت');

  cell.used = true;
  g.current = {
    cat,
    row,
    qIndex: 0,
    team: g.turn, // the team that picked
    answering: g.turn, // the team answering right now (changes on a steal)
    attempt: 1,
    doubleBy: null,
    endsAt: 0,
    durationMs: 0,
    guesses: [], // { team, by, text, verdict } for every attempt, shown on the reveal screen
  };
  g.phase = 'question';
  room.seenQuestions.add(cell.questions[0].question);
  startTimer(room, QUESTION_SECONDS);
}

function answer(room, { player }, payload) {
  const g = room.game;
  if (g.phase !== 'question') fail('لا يوجد سؤال مطروح');
  const c = g.current;
  if (player.team !== c.answering) fail('ماشي دور فريقك باش يجاوب');
  const text = typeof (payload && payload.text) === 'string'
    ? payload.text.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, ANSWER_MAX)
    : '';
  if (!text) fail('اكتب الجواب أولاً');

  const cell = cellOf(room);
  const verdict = checkAnswer(text, cell.questions[c.qIndex]);
  c.guesses.push({ team: c.answering, by: player.name, text, verdict });

  if (verdict === 'wrong') {
    failAttempt(room, 'wrong');
    return;
  }
  const doubled = c.doubleBy === c.answering;
  const points = cell.points * (doubled ? 2 : 1);
  room.teams[c.answering].score += points;
  cell.wonBy = c.answering;
  finishQuestion(room, { result: 'correct', team: c.answering, points, doubled, verdict });
}

/** A wrong answer or a timeout: the other team gets one try, then the answer is revealed. */
function failAttempt(room, reason) {
  const c = room.game.current;
  const last = c.guesses[c.guesses.length - 1];
  if (c.attempt === 1) {
    const from = c.answering;
    c.attempt = 2;
    c.answering = 1 - c.team;
    event(room, { type: reason === 'timeout' ? 'timeout' : 'wrong', team: from, next: c.answering, text: last && last.text });
    startTimer(room, QUESTION_SECONDS);
  } else {
    finishQuestion(room, { result: 'none', team: null, points: 0 });
  }
}

function finishQuestion(room, result) {
  const g = room.game;
  clearTimer(room);
  const c = g.current;
  const cell = cellOf(room);
  const q = cell.questions[c.qIndex];
  g.phase = 'reveal';
  g.reveal = {
    ...result,
    catName: g.board.categories[c.cat].name,
    cellPoints: cell.points,
    question: q.question,
    answer: q.answer,
    image: q.image,
    guesses: c.guesses,
    autoNextAt: Date.now() + REVEAL_SECONDS * 1000,
  };
  room.timer = setTimeout(() => {
    room.timer = null;
    if (room.game === g && g.phase === 'reveal' && g.current === c) {
      advance(room);
      room.notify();
    }
  }, REVEAL_SECONDS * 1000);
}

/** Anyone in the room can skip the answer screen; otherwise it moves on after REVEAL_SECONDS. */
function next(room) {
  if (room.game.phase !== 'reveal') fail('لا يمكن المتابعة الآن');
  advance(room);
}

function advance(room) {
  const g = room.game;
  clearTimer(room);
  g.turn = 1 - g.current.team;
  g.current = null;
  g.reveal = null;
  const allUsed = g.board.categories.every((cat) => cat.cells.every((cell) => cell.used));
  if (allUsed) {
    const [a, b] = room.teams.map((t) => t.score);
    g.winner = a === b ? -1 : a > b ? 0 : 1;
    g.phase = 'over';
    room.phase = 'over';
  } else {
    g.phase = 'board';
  }
}

function lifeline(room, { player }, payload) {
  const g = room.game;
  const type = payload && payload.type;
  if (!LIFELINES.includes(type)) fail('وسيلة مساعدة غير معروفة');
  if (g.phase !== 'question') fail('وسائل المساعدة متاحة أثناء السؤال فقط');
  const c = g.current;
  if (player.team !== c.answering) fail('وسائل المساعدة للفريق الذي يجيب فقط');
  const team = room.teams[c.answering];
  if (!team.lifelines[type]) fail('استعملتم هذه الوسيلة من قبل');

  if (type === 'call') {
    const remaining = Math.max(0, c.endsAt - Date.now()) / 1000;
    startTimer(room, remaining + CALL_FRIEND_BONUS_SECONDS);
  } else if (type === 'swap') {
    const cell = cellOf(room);
    if (c.attempt !== 1 || c.qIndex !== 0 || cell.questions.length < 2) fail('لا يمكن تغيير هذا السؤال');
    c.qIndex = 1;
    room.seenQuestions.add(cell.questions[1].question);
    startTimer(room, QUESTION_SECONDS);
  } else if (type === 'double') {
    if (c.doubleBy !== null) fail('النقاط مضاعفة بالفعل');
    c.doubleBy = c.answering;
  }
  team.lifelines[type] = false;
  event(room, { type: 'lifeline', lifeline: type, team: c.answering, by: player.name });
}

/** What clients see. Only the host's view contains the answer while a question is open. */
function view(room) {
  const g = room.game;
  if (!g) return null;
  const out = {
    phase: g.phase,
    turn: g.turn,
    winner: g.winner,
    event: g.event,
    board: g.board.categories.map((cat) => ({
      name: cat.name,
      cells: cat.cells.map((cell) => ({ points: cell.points, used: cell.used, wonBy: cell.wonBy })),
    })),
    current: null,
    reveal: null,
  };
  if (g.phase === 'question') {
    const c = g.current;
    const cell = cellOf(room);
    const q = cell.questions[c.qIndex];
    out.current = {
      cat: c.cat,
      row: c.row,
      catName: g.board.categories[c.cat].name,
      points: cell.points,
      question: q.question,
      image: q.image,
      team: c.team,
      answering: c.answering,
      attempt: c.attempt,
      doubleBy: c.doubleBy,
      endsAt: c.endsAt,
      durationMs: c.durationMs,
      guesses: c.guesses,
      canSwap: c.attempt === 1 && c.qIndex === 0 && cell.questions.length > 1,
    };
    // The right answer is never sent to anyone before the reveal.
  }
  if (g.phase === 'reveal') out.reveal = g.reveal;
  return out;
}

module.exports = { start, reset, pick, answer, next, lifeline, view, clearTimer, freshLifelines };
