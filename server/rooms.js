'use strict';

const crypto = require('crypto');
const game = require('./game');
const { fail } = require('./errors');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I / O to avoid confusion
const CODE_LENGTH = 4;
const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000; // delete rooms with nobody connected after 10 min
const HOST_GRACE_MS = 15 * 1000; // host gets 15 s to come back before host is transferred
const CREATOR_GRACE_MS = 30 * 1000; // the creator gets 30 s to arrive before someone else may become host
const LOBBY_DROP_MS = 2 * 60 * 1000; // disconnected players leave the lobby list after 2 min
const SWEEP_INTERVAL_MS = 5 * 1000;
const MAX_PLAYERS = 30;
const MAX_ROOMS = 2000;
const NAME_MAX = 20;
const TEAM_NAME_MAX = 24;
const DEFAULT_TEAM_NAMES = ['الفريق الأخضر', 'الفريق الأحمر'];

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function isValidToken(t) {
  return typeof t === 'string' && /^[a-f0-9]{16,64}$/i.test(t);
}

function publicId() {
  return crypto.randomBytes(6).toString('hex');
}

class Room {
  constructor(code, creatorToken) {
    this.code = code;
    this.creatorToken = creatorToken;
    this.createdAt = Date.now();
    this.players = new Map(); // token -> player (tokens are secret, never sent to clients)
    this.hostToken = null;
    this.teams = DEFAULT_TEAM_NAMES.map((name) => ({ name, score: 0, lifelines: game.freshLifelines() }));
    this.phase = 'lobby'; // lobby | game | over
    this.game = null;
    this.banned = new Set();
    this.seenQuestions = new Set(); // questions already asked in this room, avoided in later games
    this.emptySince = Date.now();
    this.timer = null;
    this.notify = () => {};
  }

  get host() {
    return this.hostToken ? this.players.get(this.hostToken) : null;
  }

  playerById(id) {
    for (const p of this.players.values()) if (p.id === id) return p;
    return null;
  }

  teamMembers(teamIndex) {
    return [...this.players.values()].filter((p) => p.team === teamIndex);
  }

  canStart() {
    return this.phase === 'lobby' && this.teamMembers(0).length >= 1 && this.teamMembers(1).length >= 1;
  }

  connectedPlayers() {
    return [...this.players.values()].filter((p) => p.connected);
  }
}

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
    this.sweeper = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this.sweeper.unref();
  }

  // ---------- rooms ----------

  createRoom(creatorToken) {
    if (this.rooms.size >= MAX_ROOMS) fail('الخادم ممتلئ حالياً، حاول بعد قليل');
    let code;
    do {
      code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code, isValidToken(creatorToken) ? creatorToken : null);
    room.notify = () => this.broadcast(room);
    this.rooms.set(code, room);
    console.log(`[room ${code}] created (${this.rooms.size} rooms)`);
    return room;
  }

  getRoom(code) {
    if (typeof code !== 'string') return null;
    return this.rooms.get(code.toUpperCase()) || null;
  }

  deleteRoom(room) {
    game.clearTimer(room);
    this.rooms.delete(room.code);
    console.log(`[room ${room.code}] deleted (${this.rooms.size} rooms)`);
  }

  // ---------- players ----------

  join(socket, { code, token, tabId, name }) {
    const room = this.getRoom(code);
    if (!room) return { ok: false, error: 'not_found' };
    if (!isValidToken(token)) return { ok: false, error: 'bad_token' };
    if (room.banned.has(token)) return { ok: false, error: 'banned' };
    tabId = typeof tabId === 'string' ? tabId.slice(0, 64) : '';

    // A socket can only be in one room at a time.
    if (socket.data.code && (socket.data.code !== room.code || socket.data.token !== token)) {
      this.leaveSocket(socket, false);
    }

    let player = room.players.get(token);
    if (player) {
      // Same browser, different tab, both open at once: the new tab gets its own identity.
      if (player.connected && player.socketId !== socket.id && player.tabId && player.tabId !== tabId) {
        return { ok: false, error: 'token_in_use' };
      }
      if (player.socketId && player.socketId !== socket.id) {
        const old = this.io.sockets.sockets.get(player.socketId);
        if (old) {
          old.leave(room.code);
          old.data = {};
        }
      }
    } else {
      const cleanName = cleanText(name, NAME_MAX);
      if (!cleanName) return { ok: false, error: 'need_name' };
      if (room.players.size >= MAX_PLAYERS) return { ok: false, error: 'full' };
      player = {
        id: publicId(),
        token,
        name: cleanName,
        team: null,
        connected: false,
        socketId: null,
        tabId,
        joinedAt: Date.now(),
        disconnectedAt: null,
      };
      room.players.set(token, player);
      console.log(`[room ${room.code}] ${player.name} joined`);
    }

    player.connected = true;
    player.socketId = socket.id;
    player.tabId = tabId;
    player.disconnectedAt = null;
    room.emptySince = null;

    socket.join(room.code);
    socket.data = { code: room.code, token };
    this.ensureHost(room);
    this.broadcast(room);
    return { ok: true, playerId: player.id };
  }

  /** Called on socket disconnect: the player stays in the room so they can come back. */
  disconnect(socket) {
    const ctx = this.context(socket);
    if (!ctx) return;
    const { room, player } = ctx;
    if (player.socketId !== socket.id) return; // an older socket of a player who already reconnected
    player.connected = false;
    player.disconnectedAt = Date.now();
    if (!room.connectedPlayers().length) room.emptySince = Date.now();
    this.broadcast(room);
  }

  /** Explicit "leave room" (or kick): the player is removed right away. */
  leaveSocket(socket, notify = true) {
    const ctx = this.context(socket);
    socket.data = {};
    if (!ctx) return;
    const { room, player } = ctx;
    socket.leave(room.code);
    this.removePlayer(room, player);
    if (notify) this.broadcast(room);
  }

  removePlayer(room, player) {
    room.players.delete(player.token);
    if (room.hostToken === player.token) {
      room.hostToken = null;
      this.ensureHost(room, true);
    }
    if (!room.connectedPlayers().length && !room.emptySince) room.emptySince = Date.now();
    console.log(`[room ${room.code}] ${player.name} left`);
  }

  /**
   * Makes sure the room has a reachable host. The room creator becomes host
   * when they arrive; if the host is gone, the longest-present connected player
   * takes over.
   */
  ensureHost(room, force = false) {
    const now = Date.now();
    const creator = room.creatorToken && room.players.get(room.creatorToken);
    if (!room.hostToken && creator && creator.connected) {
      room.hostToken = creator.token;
      return true;
    }
    const host = room.host;
    const hostGone = !host || (!host.connected && now - (host.disconnectedAt || now) >= HOST_GRACE_MS);
    if (!hostGone && !force) return false;
    if (!host && !force && room.creatorToken && !creator && now - room.createdAt < CREATOR_GRACE_MS) return false;

    const candidates = room.connectedPlayers().sort((a, b) => a.joinedAt - b.joinedAt);
    const next = candidates[0];
    if (next && next.token !== room.hostToken) {
      room.hostToken = next.token;
      console.log(`[room ${room.code}] host is now ${next.name}`);
      return true;
    }
    return false;
  }

  context(socket) {
    const { code, token } = socket.data || {};
    if (!code || !token) return null;
    const room = this.rooms.get(code);
    if (!room) return null;
    const player = room.players.get(token);
    if (!player || player.socketId !== socket.id) return null;
    return { room, player, isHost: room.hostToken === player.token };
  }

  /** Same as context() but throws a friendly error when the socket is not in a room. */
  require(socket, { host = false } = {}) {
    const ctx = this.context(socket);
    if (!ctx) fail('لست داخل غرفة');
    if (host && !ctx.isHost) fail('هذا الإجراء خاص بالمضيف');
    return ctx;
  }

  // ---------- lobby actions ----------

  joinTeam(socket, team) {
    const { room, player } = this.require(socket);
    if (team !== null && team !== 0 && team !== 1) fail('فريق غير صالح');
    if (room.phase === 'lobby') {
      player.team = team;
    } else if (room.phase === 'game') {
      // During a game, a spectator may join a team, but nobody can switch sides.
      if (player.team !== null) fail('لا يمكن تغيير الفريق أثناء اللعب');
      if (team === null) return;
      player.team = team;
    } else {
      fail('انتظر العودة إلى الغرفة');
    }
    this.broadcast(room);
  }

  renameTeam(socket, team, name) {
    const { room } = this.require(socket, { host: true });
    if (team !== 0 && team !== 1) fail('فريق غير صالح');
    const clean = cleanText(name, TEAM_NAME_MAX);
    if (!clean) fail('اكتب اسماً للفريق');
    room.teams[team].name = clean;
    this.broadcast(room);
  }

  kick(socket, playerId) {
    const { room, player: host } = this.require(socket, { host: true });
    const target = room.playerById(playerId);
    if (!target) fail('اللاعب غير موجود');
    if (target.token === host.token) fail('لا يمكنك طرد نفسك');
    room.banned.add(target.token);
    const targetSocket = target.socketId && this.io.sockets.sockets.get(target.socketId);
    if (targetSocket) {
      targetSocket.emit('kicked');
      targetSocket.leave(room.code);
      targetSocket.data = {};
    }
    this.removePlayer(room, target);
    this.broadcast(room);
  }

  startGame(socket) {
    const { room } = this.require(socket, { host: true });
    if (room.phase !== 'lobby') fail('اللعبة بدأت بالفعل');
    if (!room.canStart()) fail('يجب أن يكون في كل فريق لاعب واحد على الأقل');
    game.start(room);
    this.broadcast(room);
  }

  backToLobby(socket) {
    const { room } = this.require(socket, { host: true });
    if (room.phase === 'lobby') return;
    game.reset(room);
    this.broadcast(room);
  }

  // ---------- game actions (rules live in game.js) ----------

  gameAction(socket, action, payload) {
    const ctx = this.require(socket);
    const { room } = ctx;
    if (room.phase !== 'game' || !room.game) fail('لا توجد لعبة جارية');
    switch (action) {
      case 'pick': game.pick(room, ctx, payload); break;
      case 'answer': game.answer(room, ctx, payload); break;
      case 'lifeline': game.lifeline(room, ctx, payload); break;
      case 'next': game.next(room); break;
      default: fail('إجراء غير معروف');
    }
    this.broadcast(room);
  }

  // ---------- state ----------

  /** Each player gets their own view (their id, team and host flag). */
  broadcast(room) {
    if (!this.rooms.has(room.code)) return;
    for (const player of room.players.values()) {
      if (!player.connected || !player.socketId) continue;
      const s = this.io.sockets.sockets.get(player.socketId);
      if (s) s.emit('state', this.view(room, player));
    }
  }

  view(room, me) {
    const isHost = room.hostToken === me.token;
    const host = room.host;
    return {
      code: room.code,
      phase: room.phase,
      serverNow: Date.now(),
      you: { id: me.id, name: me.name, team: me.team, isHost },
      hostId: host ? host.id : null,
      players: [...room.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({ id: p.id, name: p.name, team: p.team, connected: p.connected, isHost: p.token === room.hostToken })),
      teams: room.teams.map((t) => ({ name: t.name, score: t.score, lifelines: { ...t.lifelines } })),
      canStart: room.canStart(),
      game: game.view(room),
    };
  }

  // ---------- housekeeping ----------

  sweep() {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      let changed = false;

      if (room.phase === 'lobby') {
        for (const p of [...room.players.values()]) {
          if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > LOBBY_DROP_MS) {
            this.removePlayer(room, p);
            changed = true;
          }
        }
      }

      if (this.ensureHost(room)) changed = true;

      const anyoneConnected = room.connectedPlayers().length > 0;
      if (anyoneConnected) {
        room.emptySince = null;
      } else {
        room.emptySince = room.emptySince || now;
        if (now - room.emptySince > EMPTY_ROOM_TTL_MS) {
          this.deleteRoom(room);
          continue;
        }
      }
      if (changed) this.broadcast(room);
    }
  }
}

module.exports = { RoomManager };
