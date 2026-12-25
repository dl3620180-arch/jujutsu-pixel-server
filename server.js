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
    origin: ['https://dl3620180-arch.github.io', 'https://kaleidoscopic-medovik-e3d8b7.netlify.app', 'http://localhost:3000', 'http://127.0.0.1:5500'],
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
// damage: dano; reach: distância máxima; wait: intervalo mínimo (ms); force: empurrão
// up: lançamento para cima; stun: prende o alvo (ms); slip: alvo desliza (ms)
const MOVES = {
  punch: { damage: 7, reach: 260, wait: 250, force: 6 },
  uppercut: { damage: 7, reach: 260, wait: 250, force: 4, up: 8 },
  kick: { damage: 10, reach: 330, wait: 400, force: 8 },
  downkick: { damage: 10, reach: 330, wait: 400, force: 10 },
  chargedpunch: { damage: 12, reach: 280, wait: 350, force: 11 },
  tojiPowerPunch: { damage: 19, reach: 450, wait: 450, force: 20, up: 10 },
  tojiStaff: { damage: 15, reach: 950, wait: 900, force: 22 },
  tojiRun: { damage: 18, reach: 450, wait: 900, force: 24, up: 4 },
  tojiSlamBig: { damage: 40, reach: 600, wait: 1500, force: 4, up: 14 },
  kokusenSolta: { damage: 0, reach: 1500, wait: 500, force: 0 },
  kokusenGrab: { damage: 0, reach: 800, wait: 5000, force: 0, stun: 2500 },
  kokusen: { damage: 5, reach: 500, wait: 300, force: 0, stun: 2500 },
  kokusenFinal: { damage: 80, reach: 500, wait: 5000, force: 14, up: 12, slip: 3000 },
  tojiSlam: { damage: 10, reach: 600, wait: 500, force: 9, up: 5 },
  tojiThrow: { damage: 18, reach: 800, wait: 500, force: 12 },
  barrage: { damage: 1, reach: 360, wait: 1500, force: 2 },
  megaFuga: { damage: 99, reach: 100000, wait: 20000, force: 24, up: 14 },
  especial: { damage: 0, reach: 100000, wait: 60, force: 0 },
  bullet: { damage: 9, reach: 1300, wait: 80, force: 6 }
};
const newPlayer = (id, name) => ({ id, name, hp: 100, safeUntil: 0, state: null, hits: new Map() });
const spawnFor = (room, id) => 240 + Math.max(0, [...room.players.keys()].indexOf(id)) * 190;
const sendHealth = room => io.to(room.code).emit('combat:update', { players: [...room.players.values()].map(p => ({ id: p.id, hp: p.hp })) });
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
    room.players.set(socket.id, newPlayer(socket.id, cleanName(name, 1)));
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
    if (room.players.size >= MAX_PLAYERS) return reply({ ok: false, error: 'A sala está cheia.' });
    leaveRoom(socket);
    room.players.set(socket.id, newPlayer(socket.id, cleanName(name, room.players.size + 1)));
    socket.join(code);
    socket.data.roomCode = code;
    reply({ ok: true, code, players: publicPlayers(room), count: room.players.size, maxPlayers: MAX_PLAYERS });
    sendRoom(room);
    // Partida em andamento: o novo jogador entra direto.
    if (room.started) {
      socket.emit('game:started', { spawnX: spawnFor(room, socket.id) });
      sendHealth(room);
    }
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
    sendHealth(room);
    reply({ ok: true });
  });

  socket.on('combat:hit', data => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !room.started || !data) return;
    const me = room.players.get(socket.id);
    const target = room.players.get(data.target);
    const move = Object.hasOwn(MOVES, data.move) ? MOVES[data.move] : null;
    if (!move || !me || !target || me === target || !me.state || !target.state) return;
    const now = Date.now();
    if (me.hp <= 0 || target.hp <= 0 || now < target.safeUntil) return;
    if (Math.abs(me.state.x - target.state.x) > move.reach) return;
    const i = Number.isInteger(data.i) && data.i >= 0 && data.i < 19 ? data.i : 0;
    const key = `${data.move}:${i}:${data.target}`;
    if (now - (me.hits.get(key) || 0) < move.wait) return;
    me.hits.set(key, now);
    const finisher = data.move === 'barrage' && i === 18;
    // Habilidades especiais informam o próprio dano (limitado a 99).
    const custom = data.move === 'especial';
    const damage = custom ? Math.max(0, Math.min(99, Number(data.damage) || 0)) : move.damage;
    target.hp = Math.max(0, target.hp - (finisher ? 4 : damage));
    io.to(data.target).emit('combat:knock', { dir: data.dir === -1 ? -1 : 1, force: finisher ? 13 : custom ? (damage >= 20 ? 14 : damage >= 8 ? 6 : 0) : move.force, up: custom && damage >= 30 ? 8 : move.up || 0, stun: move.stun || 0, slip: move.slip || 0 });
    sendHealth(room);
    if (target.hp === 0) {
      io.to(data.target).emit('combat:defeated');
      setTimeout(() => {
        if (room.players.get(data.target) !== target) return;
        target.hp = 100;
        target.safeUntil = Date.now() + 1500;
        io.to(data.target).emit('combat:respawn', { spawnX: spawnFor(room, data.target) });
        sendHealth(room);
      }, 2000);
    }
  });

  socket.on('player:state', state => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !room.started || !state || typeof state !== 'object') return;
    const safe = {
      x: Number.isFinite(state.x) ? Math.max(-100000, Math.min(100000, state.x)) : 0,
      y: Number.isFinite(state.y) ? Math.max(-10000, Math.min(10000, state.y)) : 0,
      facing: state.facing === -1 ? -1 : 1,
      character: ['toji', 'gojo', 'sukuna'].includes(state.character) ? state.character : 'divergent',
      action: typeof state.action === 'string' ? state.action.slice(0, 24) : 'idle',
      vx: Number.isFinite(state.vx) ? Math.max(-40, Math.min(40, state.vx)) : 0,
      walkTime: Number.isFinite(state.walkTime) ? state.walkTime : 0,
      hasPistol: !!state.hasPistol,
      tojiBroken: !!state.tojiBroken,
      tojiSharpened: !!state.tojiSharpened,
      tojiKnifeAmmo: Number.isFinite(state.tojiKnifeAmmo) ? Math.max(0, Math.min(20, state.tojiKnifeAmmo)) : 0
    };
    safe.as = typeof state.as === 'string' ? state.as.slice(0, 24) : '';
    safe.ha = Number.isFinite(state.ha) ? state.ha : undefined;
    safe.sa = Number.isFinite(state.sa) ? state.sa : undefined;
    safe.div = !!state.div;
    safe.lock = !!state.lock;
    safe.tx = Number.isFinite(state.tx) ? state.tx : 0;
    safe.ty = Number.isFinite(state.ty) ? state.ty : 0;
    safe.at = Number.isFinite(state.at) ? Math.max(0, Math.min(200, state.at)) : 0;
    safe.af = state.af === -1 ? -1 : 1;
    const player = room.players.get(socket.id);
    if (player) player.state = safe;
    socket.to(room.code).volatile.emit('player:state', { id: socket.id, ...safe });
  });

  // Repassa os efeitos visuais aos outros jogadores da sala.
  socket.on('fx', list => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !room.started || !Array.isArray(list) || list.length > 60) return;
    if (JSON.stringify(list).length > 70000 || !list.every(e => Array.isArray(e) && typeof e[0] === 'string')) return;
    // Só os quadros contínuos podem ser descartados; cutscenes sempre chegam.
    const out = list.every(e => e[0] === 'gojoVis') ? socket.to(room.code).volatile : socket.to(room.code);
    out.emit('fx', list);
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
