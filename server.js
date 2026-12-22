const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');

const app = express();
const rooms = new Map();
app.get('/', (_req, res) => res.send('Jujutsu Pixel multiplayer server is online.'));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: ['https://dl3620180-arch.github.io', 'http://localhost:3000', 'http://127.0.0.1:5500'],
    methods: ['GET', 'POST']
  }
});

const MAX_PLAYERS = 5;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => {
  let code;
  do { code = Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join(''); }
  while (rooms.has(code));
  return code;
};
const publicPlayers = room => [...room.players.values()].map(p => ({ id: p.id, name: p.name }));
function sendRoom(room) {
  io.to(room.code).emit('room:update', { code: room.code, players: publicPlayers(room), count: room.players.size, maxPlayers: MAX_PLAYERS });
}
function leaveRoom(socket) {
  const code = socket.data.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  socket.leave(code);
  socket.data.roomCode = null;
  if (!room) return;
  const leaving = room.players.get(socket.id);
  room.players.delete(socket.id);
  if (room.players.size) {
    io.to(room.code).emit('player:left', { id: socket.id, name: leaving?.name || 'Jogador' });
    sendRoom(room);
  } else rooms.delete(code);
}

io.on('connection', socket => {
  socket.on('room:create', ({ name } = {}, reply = () => {}) => {
    leaveRoom(socket);
    const code = makeCode();
    const room = { code, players: new Map(), started: false };
    room.players.set(socket.id, { id: socket.id, name: cleanName(name, 1) });
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    reply({ ok: true, code, players: publicPlayers(room), count: 1, maxPlayers: MAX_PLAYERS });
    sendRoom(room);
  });

  socket.on('room:join', ({ code, name } = {}, reply = () => {}) => {
    code = String(code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return reply({ ok: false, error: 'Sala não encontrada. Confira o código.' });
    if (room.started) return reply({ ok: false, error: 'Essa partida já começou.' });
    if (room.players.size >= MAX_PLAYERS) return reply({ ok: false, error: 'A sala está cheia.' });
    leaveRoom(socket);
    room.players.set(socket.id, { id: socket.id, name: cleanName(name, room.players.size + 1) });
    socket.join(code);
    socket.data.roomCode = code;
    reply({ ok: true, code, players: publicPlayers(room), count: room.players.size, maxPlayers: MAX_PLAYERS });
    sendRoom(room);
  });

  socket.on('game:start', (_data, reply = () => {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return reply({ ok: false, error: 'Você não está em uma sala.' });
    if (room.started) return reply({ ok: false, error: 'A partida já começou.' });
    room.started = true;
    [...room.players.keys()].forEach((id, index) => {
      // Cada participante nasce em um ponto separado para não sobrepor os sprites.
      io.to(id).emit('game:started', { spawnX: 240 + index * 190 });
    });
    reply({ ok: true });
  });

  socket.on('player:state', state => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !room.started || !state || typeof state !== 'object') return;
    const safe = {
      x: Number.isFinite(state.x) ? Math.max(-100000, Math.min(100000, state.x)) : 0,
      y: Number.isFinite(state.y) ? Math.max(-10000, Math.min(10000, state.y)) : 0,
      facing: state.facing === -1 ? -1 : 1,
      character: state.character === 'toji' ? 'toji' : 'divergent',
      action: typeof state.action === 'string' ? state.action.slice(0, 24) : 'idle',
      vx: Number.isFinite(state.vx) ? Math.max(-40, Math.min(40, state.vx)) : 0,
      walkTime: Number.isFinite(state.walkTime) ? state.walkTime : 0,
      hasPistol: !!state.hasPistol,
      tojiBroken: !!state.tojiBroken,
      tojiSharpened: !!state.tojiSharpened,
      tojiKnifeAmmo: Number.isFinite(state.tojiKnifeAmmo) ? Math.max(0, Math.min(20, state.tojiKnifeAmmo)) : 0
    };
    socket.to(room.code).volatile.emit('player:state', { id: socket.id, ...safe });
  });

  socket.on('room:leave', (_data, reply = () => {}) => {
    leaveRoom(socket);
    reply({ ok: true });
  });
  socket.on('disconnect', () => leaveRoom(socket));
});
function cleanName(value, fallbackNumber = 1) {
  const raw = String(value || '').replace(/[<>]/g, '').trim().slice(0, 16);
  return !raw || raw === 'Jogador' ? `Jogador ${fallbackNumber}` : raw;
}
const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => console.log(`Jujutsu Pixel server listening on ${port}`));
