const rooms = new Map();
const users = new Map();

export function joinChatRoom(ws, room) {
  const name = String(room || '').slice(0, 80);
  if (!name)
    return;
  if (!ws.rooms)
    ws.rooms = new Set();
  ws.rooms.add(name);
  if (!rooms.has(name))
    rooms.set(name, new Set());
  rooms.get(name).add(ws);
}

export function leaveChatRoom(ws, room) {
  const name = String(room || '');
  ws.rooms?.delete(name);
  const set = rooms.get(name);
  set?.delete(ws);
  if (set && set.size === 0)
    rooms.delete(name);
}

export function leaveAllChatRooms(ws) {
  for (const name of ws.rooms ?? []) {
    const set = rooms.get(name);
    set?.delete(ws);
    if (set && set.size === 0)
      rooms.delete(name);
  }
  ws.rooms = new Set();
}

export function bindUser(ws, redgNo) {
  const n = String(redgNo || '').toUpperCase();
  if (!n)
    return;
  if (ws.boundUser && ws.boundUser !== n)
    unbindUser(ws);
  ws.boundUser = n;
  if (!users.has(n))
    users.set(n, new Set());
  users.get(n).add(ws);
  joinChatRoom(ws, `me:${n}`);
}

export function unbindUser(ws) {
  const n = ws.boundUser;
  if (!n)
    return;
  users.get(n)?.delete(ws);
  if (users.get(n)?.size === 0)
    users.delete(n);
  ws.boundUser = null;
}

export function isUserConnected(redgNo) {
  const set = users.get(String(redgNo || '').toUpperCase());
  if (!set)
    return false;
  for (const sock of set) {
    if (sock.readyState === 1)
      return true;
  }
  return false;
}

export function isUserInRoom(room, redgNo) {
  const n = String(redgNo || '').toUpperCase();
  const set = rooms.get(room);
  if (!set)
    return false;
  for (const sock of set) {
    if ((sock.redgNo === n || sock.boundUser === n) && sock.readyState === 1)
      return true;
  }
  return false;
}

export function broadcastChat(room, event) {
  const set = rooms.get(room);
  if (!set)
    return 0;
  const raw = JSON.stringify(event);
  let n = 0;
  for (const ws of set) {
    if (ws.readyState === 1) {
      ws.send(raw);
      n += 1;
    }
  }
  return n;
}

export function sendToUser(redgNo, event) {
  return broadcastChat(`me:${String(redgNo || '').toUpperCase()}`, event);
}

export function runChatRoomSelfCheck() {
  const fake = { readyState: 1, sent: [], send(s) { this.sent.push(s); }, redgNo: 'A' };
  joinChatRoom(fake, 'public');
  const n = broadcastChat('public', { t: 'post', message: { _id: '1' } });
  bindUser(fake, 'A');
  if (!isUserConnected('A') || !isUserInRoom('me:A', 'A'))
    throw new Error('chat ws: bindUser failed');
  leaveAllChatRooms(fake);
  unbindUser(fake);
  if (n !== 1 || !fake.sent[0].includes('"post"'))
    throw new Error(`chat ws: expected 1 post broadcast, got ${n} ${fake.sent[0]}`);
}
