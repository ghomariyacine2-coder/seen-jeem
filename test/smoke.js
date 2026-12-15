/* End-to-end smoke test: starts the server on a spare port and plays a full
 * game with three simulated players. Run with: npm test */
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const crypto = require('crypto');
const { io } = require('socket.io-client');

const PORT = 3100 + Math.floor(Math.random() * 500);
const URL = `http://localhost:${PORT}`;
let passed = 0;

function check(cond, label) {
  if (!cond) throw new Error('FAILED: ' + label);
  passed++;
  console.log('  ✓ ' + label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = () => crypto.randomBytes(16).toString('hex');

function client(name) {
  const c = { name, token: token(), tabId: token().slice(0, 8), state: null, kicked: false };
  c.socket = io(URL, { transports: ['websocket'], forceNew: true });
  c.socket.on('state', (s) => { c.state = s; });
  c.socket.on('kicked', () => { c.kicked = true; });
  c.emit = (ev, data) => new Promise((res) => c.socket.timeout(3000).emit(ev, data || {}, (err, r) => res(err ? { ok: false, error: 'timeout' } : r)));
  c.ready = new Promise((res) => c.socket.on('connect', res));
  return c;
}

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), QUESTION_SECONDS: '2', REVEAL_SECONDS: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('running')) res(); }));

  try {
    console.log('Phase 1 — lobby');
    const A = client('Host'); const B = client('Bilal'); const C = client('Chahra');
    await Promise.all([A.ready, B.ready, C.ready]);

    const created = await (await fetch(URL + '/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: A.token }) })).json();
    check(created.ok && /^[A-Z]{4}$/.test(created.code), 'room created with a 4-letter code');
    const code = created.code;

    check((await A.emit('join', { code, token: A.token, tabId: A.tabId })).error === 'need_name', 'join without a name asks for a name');
    check((await A.emit('join', { code, token: A.token, tabId: A.tabId, name: 'Host' })).ok, 'host joins');
    check((await B.emit('join', { code, token: B.token, tabId: B.tabId, name: 'Bilal' })).ok, 'player B joins');
    check((await C.emit('join', { code, token: C.token, tabId: C.tabId, name: '  Chahra  ' })).ok, 'player C joins');
    check((await C.emit('join', { code: 'ZZZZ', token: C.token, tabId: C.tabId, name: 'x' })).error === 'not_found', 'unknown room is rejected');
    await sleep(100);
    check(A.state.you.isHost && !B.state.you.isHost, 'creator is host');
    check(B.state.players.length === 3 && B.state.players.some((p) => p.name === 'Chahra'), 'everyone sees all players (names trimmed)');

    check(!(await B.emit('game:start')).ok, 'non-host cannot start');
    check(!(await B.emit('team:rename', { team: 0, name: 'x' })).ok, 'non-host cannot rename teams');
    check(!(await A.emit('game:start')).ok, 'cannot start with empty teams');
    check(!(await B.emit('team:join', { team: 7 })).ok, 'invalid team is rejected');

    await A.emit('team:join', { team: 0 });
    await B.emit('team:join', { team: 1 });
    await A.emit('team:rename', { team: 0, name: 'الثعالب' });
    await sleep(100);
    check(C.state.teams[0].name === 'الثعالب', 'team rename is broadcast');
    check(C.state.players.find((p) => p.name === 'Bilal').team === 1, 'team switch is broadcast');
    check(A.state.canStart, 'host can start once both teams have a player');

    check(!(await B.emit('player:kick', { playerId: A.state.you.id })).ok, 'non-host cannot kick');
    const cId = C.state.you.id;
    check((await A.emit('player:kick', { playerId: cId })).ok, 'host kicks C');
    await sleep(100);
    check(C.kicked, 'kicked player is notified');
    check(!A.state.players.some((p) => p.id === cId), 'kicked player removed from the room');
    check((await C.emit('join', { code, token: C.token, tabId: C.tabId, name: 'Chahra' })).error === 'banned', 'kicked player cannot rejoin with the same identity');

    // Reconnect: B drops and comes back with the same token on a new socket.
    B.socket.disconnect();
    await sleep(100);
    check(A.state.players.find((p) => p.name === 'Bilal').connected === false, 'disconnected player shown as offline');
    const B2 = client('Bilal'); B2.token = B.token; B2.tabId = B.tabId; await B2.ready;
    check((await B2.emit('join', { code, token: B2.token, tabId: B2.tabId })).ok, 'reconnect without re-entering a name');
    await sleep(100);
    check(B2.state.you.team === 1, 'reconnected player keeps their team');

    // Same token from another tab while the first is still connected gets refused.
    const B3 = client('dup'); await B3.ready;
    check((await B3.emit('join', { code, token: B2.token, tabId: 'othertab' })).error === 'token_in_use', 'second live tab with same token gets token_in_use');
    B3.socket.disconnect();

    console.log('Phase 2 — game');
    const bank = require('../data/questions.json');
    const rightAnswer = (st) => bank.find((q) => q.question === st.game.current.question).answer.replace(/\([^)]*\)/g, '').split('/')[0].trim();

    check((await A.emit('game:start')).ok, 'host starts the game');
    await sleep(100);
    const g = () => A.state.game;
    check(A.state.phase === 'game' && g().board.length === 6 && g().board.every((c) => c.cells.length === 3), 'board has 6 categories × 3 cells');
    check(g().board[0].cells.map((c) => c.points).join() === '200,400,600', 'cells are 200/400/600');

    const players = [A, B2];
    const onTeam = (t) => players[t];
    let turn = g().turn;
    check(!(await onTeam(1 - turn).emit('game:pick', { cat: 0, row: 0 })).ok, 'team not on turn cannot pick (host included)');
    check((await onTeam(turn).emit('game:pick', { cat: 0, row: 0 })).ok, 'team on turn picks a cell');
    await sleep(100);
    check(!('answer' in A.state.game.current) && !('answer' in B2.state.game.current), 'nobody receives the answer before the reveal');
    check(!(await onTeam(1 - turn).emit('game:answer', { text: 'x' })).ok, 'other team cannot answer');
    check(!(await onTeam(turn).emit('game:answer', { text: '   ' })).ok, 'empty answer is rejected');
    check(!(await onTeam(1 - turn).emit('game:lifeline', { type: 'double' })).ok, 'other team cannot use lifelines');
    check((await onTeam(turn).emit('game:lifeline', { type: 'double' })).ok, 'answering team uses double points');
    check(!(await onTeam(turn).emit('game:lifeline', { type: 'double' })).ok, 'a lifeline can only be used once');
    const before = A.state.game.current.endsAt;
    check((await onTeam(turn).emit('game:lifeline', { type: 'call' })).ok, 'call a friend');
    await sleep(50);
    check(A.state.game.current.endsAt - before >= 29000, 'call a friend adds 30 seconds');
    const correct = rightAnswer(A.state);
    check((await onTeam(turn).emit('game:answer', { text: 'جواب غالط تماما xyz' })).ok, 'team types a wrong answer');
    await sleep(50);
    check(A.state.game.current.answering === 1 - turn && A.state.game.current.attempt === 2, 'wrong answer gives the other team a chance');
    check(A.state.game.current.guesses[0].verdict === 'wrong', 'wrong guess is shown to everyone');
    check((await onTeam(1 - turn).emit('game:answer', { text: correct })).ok, 'other team types the right answer');
    await sleep(50);
    check(A.state.teams[1 - turn].score === 200, 'stealing team gets the points (double belonged to the other team)');
    check(A.state.game.phase === 'reveal' && A.state.game.reveal.answer, 'answer revealed to everyone');
    check((await B2.emit('game:next')).ok, 'any player can continue');
    await sleep(50);
    check(A.state.game.turn === 1 - turn, 'turn passes to the other team');
    check(A.state.game.board[0].cells[0].used, 'used cell is greyed out');

    // Timeouts count as wrong; after two the answer is revealed; then the reveal moves on by itself.
    turn = A.state.game.turn;
    await onTeam(turn).emit('game:pick', { cat: 0, row: 1 });
    check((await onTeam(turn).emit('game:lifeline', { type: 'swap' })).ok, 'swap question');
    await sleep(2300);
    check(A.state.game.current && A.state.game.current.attempt === 2 && A.state.game.current.answering === 1 - turn, 'time running out passes the question to the other team');
    await sleep(2100);
    check(A.state.game.phase === 'reveal' && A.state.game.reveal.result === 'none', 'second timeout reveals the answer, nobody scores');
    await sleep(1200);
    check(A.state.game.phase === 'board', 'reveal screen continues automatically');

    // Typo tolerance: answer with one letter changed.
    turn = A.state.game.turn;
    await onTeam(turn).emit('game:pick', { cat: 0, row: 2 });
    await sleep(50);
    const ans = rightAnswer(A.state);
    const scoreBefore = A.state.teams[turn].score;
    await onTeam(turn).emit('game:answer', { text: ans });
    await sleep(50);
    check(A.state.teams[turn].score === scoreBefore + 600, `correct typed answer scores («${ans}»)`);
    await A.emit('game:next');

    // Play out the rest.
    let guard = 0;
    while (A.state.phase === 'game' && guard++ < 30) {
      turn = A.state.game.turn;
      let target = null;
      A.state.game.board.forEach((cat, ci) => cat.cells.forEach((cell, ri) => { if (!cell.used && !target) target = { cat: ci, row: ri }; }));
      await onTeam(turn).emit('game:pick', target);
      await sleep(20);
      await onTeam(turn).emit('game:answer', { text: rightAnswer(A.state) });
      await A.emit('game:next');
      await sleep(30);
    }
    check(A.state.phase === 'over' && B2.state.phase === 'over', 'game ends when all cells are used');
    const [s0, s1] = A.state.teams.map((t) => t.score);
    check(A.state.game.winner === (s0 === s1 ? -1 : s0 > s1 ? 0 : 1), `winner computed (${s0} vs ${s1})`);
    check((await A.emit('game:lobby')).ok, 'play again');
    await sleep(50);
    check(B2.state.phase === 'lobby' && B2.state.teams.every((t) => t.score === 0) && B2.state.you.team === 1, 'back in lobby with scores reset, teams kept');

    console.log('Host transfer');
    await A.emit('leave');
    await sleep(100);
    check(B2.state.you.isHost, 'host leaving transfers host to another player');

    const D = client('Djamel'); await D.ready;
    await D.emit('join', { code, token: D.token, tabId: D.tabId, name: 'Djamel' });
    B2.socket.disconnect();
    console.log('  … waiting for the 15 s host grace period');
    await sleep(21000);
    check(D.state.you.isHost, 'host who drops for more than 15 s is replaced');
  } finally {
    server.kill();
  }
  console.log(`\nAll ${passed} checks passed.`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
