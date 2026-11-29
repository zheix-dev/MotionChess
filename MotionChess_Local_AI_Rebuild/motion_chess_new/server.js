require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
const PORT = process.env.PORT || 3000;
app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/health', (_req, res) => res.json({ ok: true, ai: 'browser-local', apiKeyRequired: false }));

const rooms = new Map();
function makeRoom() {
  let code;
  do { code = crypto.randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(code));
  const room = { code, players: [], state: null, createdAt: Date.now() };
  rooms.set(code, room);
  return room;
}
function publicRoom(room) {
  return { code: room.code, players: room.players.map(p => ({ id: p.id, name: p.name, color: p.color })), state: room.state };
}
io.on('connection', socket => {
  socket.on('room:create', ({ name } = {}, cb = () => {}) => {
    const room = makeRoom();
    const player = { id: socket.id, name: String(name || 'Player 1').slice(0, 24), color: 'w' };
    room.players.push(player); socket.join(room.code);
    cb({ ok: true, room: publicRoom(room), color: 'w' });
    io.to(room.code).emit('room:update', publicRoom(room));
  });
  socket.on('room:join', ({ code, name } = {}, cb = () => {}) => {
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room) return cb({ ok: false, error: 'Room not found.' });
    if (room.players.length >= 2) return cb({ ok: false, error: 'That room is full.' });
    if (room.players.some(p => p.id === socket.id)) return cb({ ok: true, room: publicRoom(room), color: 'w' });
    const player = { id: socket.id, name: String(name || 'Player 2').slice(0, 24), color: 'b' };
    room.players.push(player); socket.join(room.code);
    cb({ ok: true, room: publicRoom(room), color: 'b' });
    io.to(room.code).emit('room:update', publicRoom(room));
  });
  socket.on('game:state', ({ code, state } = {}) => {
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room || !room.players.some(p => p.id === socket.id)) return;
    room.state = state; socket.to(room.code).emit('game:state', state);
  });
  socket.on('game:event', ({ code, event } = {}) => {
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room || !room.players.some(p => p.id === socket.id)) return;
    socket.to(room.code).emit('game:event', event);
  });
  socket.on('disconnect', () => {
    for (const [code, room] of rooms) {
      const before = room.players.length;
      room.players = room.players.filter(p => p.id !== socket.id);
      if (room.players.length !== before) {
        io.to(code).emit('room:update', publicRoom(room));
        io.to(code).emit('opponent:disconnected');
      }
      if (!room.players.length) rooms.delete(code);
    }
  });
});
server.listen(PORT, () => console.log(`Motion Chess running on port ${PORT}`));
