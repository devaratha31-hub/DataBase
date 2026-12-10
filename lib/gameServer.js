/** In-memory carrom/ludo rooms. Carrom fills at 2, ludo at 2–4. */
import { WebSocketServer } from 'ws';

export const MAX = { carrom: 2, ludo: 4 };
export const MIN = { carrom: 2, ludo: 2 };

const rooms = new Map();
const queues = { carrom: [], ludo: [] };
const online = new Map();

export function takeMatch(queue, game) {
  const need = MIN[game];
  const cap = MAX[game];
  if (queue.length < need)
    return null;
  return queue.splice(0, Math.min(cap, queue.length));
}

function code() {
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

function send(ws, msg) {
  if (ws?.readyState === 1)
    ws.send(JSON.stringify(msg));
}

function roster(room) {
  return room.players.map((p) => ({ id: p.id, name: p.name, seat: p.seat }));
}

function snapshot(room, you) {
  return { t: 'room', code: room.code, game: room.game, host: room.host, you, players: roster(room) };
}

function dropFromQueue(ws) {
  for (const game of Object.keys(queues))
    queues[game] = queues[game].filter((p) => p.ws !== ws);
}

function leaveRoom(ws) {
  const room = ws.room;
  if (!room)
    return;
  room.players = room.players.filter((p) => p.ws !== ws);
  ws.room = null;
  if (!room.players.length) {
    rooms.delete(room.code);
    return;
  }
  if (room.host === ws.playerId)
    room.host = room.players[0].id;
  for (const p of room.players) {
    send(p.ws, snapshot(room, p.id));
    send(p.ws, { t: 'gone', id: ws.playerId });
  }
}

function begin(room) {
  room.live = true;
  for (const p of room.players)
    send(p.ws, { ...snapshot(room, p.id), t: 'start' });
}

function seatPlayer(room, player) {
  const used = new Set(room.players.map((p) => p.seat));
  let seat = 0;
  while (used.has(seat))
    seat += 1;
  player.seat = seat;
  room.players.push(player);
  player.ws.room = room;
}

function makeRoom(game, host) {
  let c = code();
  while (rooms.has(c))
    c = code();
  const room = { code: c, game, host: host.id, players: [], live: false };
  rooms.set(c, room);
  seatPlayer(room, host);
  return room;
}

function tryMatch(game) {
  const taken = takeMatch(queues[game], game);
  if (!taken)
    return;
  const room = makeRoom(game, taken[0]);
  for (let i = 1; i < taken.length; i++)
    seatPlayer(room, taken[i]);
  begin(room);
}

function onMsg(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  const t = msg.t;
  if (t === 'hello') {
    ws.playerId = String(msg.playerId || '').slice(0, 24);
    ws.playerName = String(msg.name || ws.playerId || 'Player').slice(0, 24);
    if (ws.playerId)
      online.set(ws.playerId, ws);
    return;
  }
  const player = { id: ws.playerId, name: ws.playerName, ws };
  if (!player.id) {
    send(ws, { t: 'err', msg: 'Log in to play online.' });
    return;
  }
  if (t === 'find') {
    const game = msg.game === 'ludo' ? 'ludo' : 'carrom';
    dropFromQueue(ws);
    leaveRoom(ws);
    if (queues[game].some((p) => p.id === player.id))
      return;
    queues[game].push(player);
    send(ws, { t: 'search', game, max: MAX[game] });
    tryMatch(game);
    return;
  }
  if (t === 'host') {
    const game = msg.game === 'ludo' ? 'ludo' : 'carrom';
    dropFromQueue(ws);
    leaveRoom(ws);
    const room = makeRoom(game, player);
    send(ws, snapshot(room, player.id));
    return;
  }
  if (t === 'join') {
    const room = rooms.get(String(msg.code || '').toUpperCase());
    if (!room || room.live) {
      send(ws, { t: 'err', msg: 'Room not found or already started.' });
      return;
    }
    if (room.players.some((p) => p.id === player.id)) {
      send(ws, snapshot(room, player.id));
      return;
    }
    if (room.players.length >= MAX[room.game]) {
      send(ws, { t: 'err', msg: 'Room is full.' });
      return;
    }
    dropFromQueue(ws);
    leaveRoom(ws);
    seatPlayer(room, player);
    for (const p of room.players)
      send(p.ws, snapshot(room, p.id));
    if (room.game === 'carrom' && room.players.length >= 2)
      begin(room);
    return;
  }
  if (t === 'invite') {
    const room = ws.room;
    const target = online.get(String(msg.to || '').toUpperCase());
    if (!room) {
      send(ws, { t: 'err', msg: 'Host a room first.' });
      return;
    }
    if (!target) {
      send(ws, { t: 'err', msg: 'Friend is not in games right now. Share the room code.' });
      return;
    }
    send(target, { t: 'invite', from: player.id, name: player.name, game: room.game, code: room.code });
    send(ws, { t: 'ok', msg: `Invite sent to ${msg.to}.` });
    return;
  }
  if (t === 'start') {
    const room = ws.room;
    if (!room || room.host !== player.id)
      return;
    if (room.players.length < MIN[room.game]) {
      send(ws, { t: 'err', msg: `Need at least ${MIN[room.game]} players.` });
      return;
    }
    begin(room);
    return;
  }
  if (t === 'act') {
    const room = ws.room;
    if (!room?.live)
      return;
    for (const p of room.players) {
      if (p.ws !== ws)
        send(p.ws, { t: 'act', from: player.id, data: msg.data });
    }
    return;
  }
  if (t === 'leave') {
    dropFromQueue(ws);
    leaveRoom(ws);
    send(ws, { t: 'lobby' });
  }
}

export function createGameWss() {
  const wss = new WebSocketServer({ noServer: true });
  wss.on('connection', (ws) => {
    ws.playerId = '';
    ws.playerName = 'Player';
    ws.room = null;
    ws.on('message', (raw) => onMsg(ws, raw.toString()));
    ws.on('close', () => {
      dropFromQueue(ws);
      leaveRoom(ws);
      if (ws.playerId && online.get(ws.playerId) === ws)
        online.delete(ws.playerId);
    });
  });
  return wss;
}

export function runMatchSelfCheck() {
  const q = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const pair = takeMatch(q, 'carrom');
  if (!pair || pair.length !== 2 || q.length !== 1)
    throw new Error(`game match: carrom expected 2 leftover 1, got ${pair?.length} / ${q.length}`);
  const ludoQ = [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }, { id: '5' }];
  const four = takeMatch(ludoQ, 'ludo');
  if (!four || four.length !== 4 || ludoQ.length !== 1)
    throw new Error(`game match: ludo expected 4 leftover 1, got ${four?.length} / ${ludoQ.length}`);
  if (takeMatch([{ id: 'x' }], 'ludo'))
    throw new Error('game match: ludo should wait for 2');
  const fake = { code: 'AB12', game: 'carrom', host: 'a', players: [{ id: 'a', name: 'A', seat: 0 }] };
  const startMsg = { ...snapshot(fake, 'a'), t: 'start' };
  if (startMsg.t !== 'start' || startMsg.code !== 'AB12')
    throw new Error(`game start: expected t=start, got ${startMsg.t}`);
}
