'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { RoomManager } = require('./rooms');
const { GameError } = require('./errors');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 16 * 1024 });
const rooms = new RoomManager(io);

app.disable('x-powered-by');
app.use(express.json({ limit: '4kb' }));
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.rooms.size }));

app.post('/api/rooms', (req, res) => {
  try {
    const room = rooms.createRoom(req.body && req.body.token);
    res.json({ ok: true, code: room.code });
  } catch (err) {
    res.status(503).json({ ok: false, error: err instanceof GameError ? err.message : 'خطأ في الخادم' });
  }
});

app.get('/api/rooms/:code', (req, res) => {
  const room = rooms.getRoom(req.params.code);
  res.json({ exists: Boolean(room) });
});

app.get('/room/:code', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'room.html')));

// ---------- sockets ----------

/** Wraps a handler: validates the payload shape, catches errors and always answers the ack. */
function on(socket, eventName, handler) {
  socket.on(eventName, (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    try {
      const result = handler(data);
      reply(result || { ok: true });
    } catch (err) {
      if (!(err instanceof GameError)) console.error(`[socket ${eventName}]`, err);
      reply({ ok: false, error: err instanceof GameError ? err.message : 'حدث خطأ، حاول مرة أخرى' });
    }
  });
}

io.on('connection', (socket) => {
  socket.data = {};

  on(socket, 'join', (d) => rooms.join(socket, d));
  on(socket, 'leave', () => rooms.leaveSocket(socket));
  on(socket, 'team:join', (d) => rooms.joinTeam(socket, d.team === undefined ? null : d.team));
  on(socket, 'team:rename', (d) => rooms.renameTeam(socket, d.team, d.name));
  on(socket, 'player:kick', (d) => rooms.kick(socket, d.playerId));
  on(socket, 'game:start', () => rooms.startGame(socket));
  on(socket, 'game:pick', (d) => rooms.gameAction(socket, 'pick', d));
  on(socket, 'game:answer', (d) => rooms.gameAction(socket, 'answer', d));
  on(socket, 'game:lifeline', (d) => rooms.gameAction(socket, 'lifeline', d));
  on(socket, 'game:next', () => rooms.gameAction(socket, 'next'));
  on(socket, 'game:lobby', () => rooms.backToLobby(socket));

  socket.on('disconnect', () => rooms.disconnect(socket));
});

server.listen(PORT, () => {
  console.log(`سين جيم running on http://localhost:${PORT}`);
});
