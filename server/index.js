const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const {
  createRoomState,
  reorderSeats,
  startHand,
  handleAction,
  resolveShowdown,
  undoLastAction,
  resetTable,
  getPublicRoomState,
} = require('./pokerEngine');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, '..', 'public')));

// In-memory rooms keyed by normalized room name (lowercase)
const rooms = new Map();
// Track active turn timeout timers per roomKey
const turnTimers = new Map();

function normalizeRoomKey(name) {
  return String(name || '').trim().toLowerCase();
}

function makeId() {
  return crypto.randomBytes(8).toString('hex');
}

function broadcastRoom(roomKey) {
  const room = rooms.get(roomKey);
  if (!room) return;
  io.to(roomKey).emit('room:state', getPublicRoomState(room));
  scheduleTurnTimer(roomKey, room);
}

function clearTurnTimer(roomKey) {
  const existing = turnTimers.get(roomKey);
  if (existing) {
    clearTimeout(existing);
    turnTimers.delete(roomKey);
  }
}

function scheduleTurnTimer(roomKey, room) {
  clearTurnTimer(roomKey);
  if (!room.turnDeadline || room.turnIndex < 0) return;

  const delay = Math.max(0, room.turnDeadline - Date.now());
  const activePlayer = room.players[room.turnIndex];
  if (!activePlayer) return;

  const timer = setTimeout(() => {
    const currentRoom = rooms.get(roomKey);
    if (!currentRoom || currentRoom.turnIndex < 0) return;
    const player = currentRoom.players[currentRoom.turnIndex];
    if (!player || player.id !== activePlayer.id) return;

    // Auto-check if possible, otherwise auto-fold
    const canCheck = player.currentBet === currentRoom.currentHighestBet;
    handleAction(currentRoom, player.id, { type: canCheck ? 'check' : 'fold' });
    broadcastRoom(roomKey);
  }, delay + 50);

  turnTimers.set(roomKey, timer);
}

io.on('connection', (socket) => {
  let currentRoomKey = null;
  let currentPlayerId = null;

  socket.on('room:create', (payload, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const playerName = String(payload?.playerName || '').trim();
    const roomName = String(payload?.roomName || '').trim();
    const password = String(payload?.password || '');
    const settings = payload?.settings || {};

    if (!playerName || !roomName || !password) {
      return ack({ error: 'Name, room name, and password are required.' });
    }

    const roomKey = normalizeRoomKey(roomName);
    if (rooms.has(roomKey)) {
      return ack({ error: 'A room with that name already exists. Try joining it instead.' });
    }

    const hostPlayer = {
      id: makeId(),
      name: playerName,
      token: makeId(),
    };

    const room = createRoomState({
      roomName,
      password,
      hostPlayer,
      settings,
    });
    rooms.set(roomKey, room);

    currentRoomKey = roomKey;
    currentPlayerId = hostPlayer.id;
    socket.join(roomKey);

    ack({
      ok: true,
      playerId: hostPlayer.id,
      token: hostPlayer.token,
      roomName: room.roomName,
    });
    broadcastRoom(roomKey);
  });

  socket.on('room:join', (payload, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const playerName = String(payload?.playerName || '').trim();
    const roomName = String(payload?.roomName || '').trim();
    const password = String(payload?.password || '');
    const token = payload?.token ? String(payload.token) : null;

    if (!roomName || !password) {
      return ack({ error: 'Room name and password are required.' });
    }

    const roomKey = normalizeRoomKey(roomName);
    const room = rooms.get(roomKey);
    if (!room) {
      return ack({ error: 'Room not found. Check the room name or create a new one.' });
    }
    if (room.password !== password) {
      return ack({ error: 'Incorrect room password.' });
    }

    // Reconnect existing player by token
    if (token) {
      const existing = room.players.find((p) => p.token === token);
      if (existing) {
        existing.connected = true;
        currentRoomKey = roomKey;
        currentPlayerId = existing.id;
        socket.join(roomKey);
        ack({
          ok: true,
          playerId: existing.id,
          token: existing.token,
          roomName: room.roomName,
        });
        broadcastRoom(roomKey);
        return;
      }
    }

    if (!playerName) {
      return ack({ error: 'Please enter your name.' });
    }

    // Check duplicate name
    const nameTaken = room.players.some(
      (p) => p.name.toLowerCase() === playerName.toLowerCase()
    );
    if (nameTaken) {
      return ack({ error: 'That name is already taken in this room.' });
    }

    if (room.phase !== 'lobby') {
      return ack({ error: 'Game has already started in this room.' });
    }
    if (room.players.length >= 10) {
      return ack({ error: 'Room is full (max 10 players).' });
    }

    const newPlayer = {
      id: makeId(),
      name: playerName,
      token: makeId(),
      points: room.settings.startingPoints,
      totalWon: 0,
      handsWon: 0,
      connected: true,
      isHost: false,
      busted: false,
      folded: false,
      allIn: false,
      currentBet: 0,
      totalBetThisHand: 0,
      hasActedThisRound: false,
    };

    room.players.push(newPlayer);
    room.logs.unshift(`${newPlayer.name} joined the table`);

    currentRoomKey = roomKey;
    currentPlayerId = newPlayer.id;
    socket.join(roomKey);

    ack({
      ok: true,
      playerId: newPlayer.id,
      token: newPlayer.token,
      roomName: room.roomName,
    });
    broadcastRoom(roomKey);
  });

  socket.on('dealer:reorder', (orderedIds, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const room = rooms.get(currentRoomKey);
    if (!room || room.hostId !== currentPlayerId) {
      return ack({ error: 'Only the Dealer can reorder seats.' });
    }
    const res = reorderSeats(room, orderedIds);
    if (res.error) return ack(res);
    ack({ ok: true });
    broadcastRoom(currentRoomKey);
  });

  socket.on('dealer:start_hand', (_, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const room = rooms.get(currentRoomKey);
    if (!room || room.hostId !== currentPlayerId) {
      return ack({ error: 'Only the Dealer can start a hand.' });
    }
    const res = startHand(room);
    if (res.error) return ack(res);
    ack({ ok: true });
    broadcastRoom(currentRoomKey);
  });

  socket.on('dealer:resolve_showdown', (potWinnersMap, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const room = rooms.get(currentRoomKey);
    if (!room || room.hostId !== currentPlayerId) {
      return ack({ error: 'Only the Dealer can select showdown winners.' });
    }
    const res = resolveShowdown(room, potWinnersMap);
    if (res.error) return ack(res);
    ack({ ok: true });
    broadcastRoom(currentRoomKey);
  });

  socket.on('dealer:undo', (_, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const room = rooms.get(currentRoomKey);
    if (!room || room.hostId !== currentPlayerId) {
      return ack({ error: 'Only the Dealer can undo actions.' });
    }
    const res = undoLastAction(room);
    if (res.error) return ack(res);
    ack({ ok: true });
    broadcastRoom(currentRoomKey);
  });

  socket.on('dealer:reset_table', (_, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const room = rooms.get(currentRoomKey);
    if (!room || room.hostId !== currentPlayerId) {
      return ack({ error: 'Only the Dealer can reset the table.' });
    }
    const res = resetTable(room);
    if (res.error) return ack(res);
    ack({ ok: true });
    broadcastRoom(currentRoomKey);
  });

  socket.on('player:action', (action, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const room = rooms.get(currentRoomKey);
    if (!room) return ack({ error: 'Room not found.' });
    const res = handleAction(room, currentPlayerId, action || {});
    if (res.error) return ack(res);
    ack({ ok: true });
    broadcastRoom(currentRoomKey);
  });

  socket.on('disconnect', () => {
    if (!currentRoomKey || !currentPlayerId) return;
    const room = rooms.get(currentRoomKey);
    if (!room) return;
    const player = room.players.find((p) => p.id === currentPlayerId);
    if (player) {
      player.connected = false;
      broadcastRoom(currentRoomKey);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Felt & Points server running at http://localhost:${PORT}`);
});
