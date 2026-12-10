/** Chat WebSocket: send/receive messages here. REST is only for file uploads. */
import { WebSocketServer } from 'ws';
import UsersModel from '../models/UsersModel.js';
import {
  createPublicPost,
  createPublicReply,
  deletePublicMessageFor,
  loadPublicFeed,
  togglePublicLikeFor,
} from '../controllers/publicChat.controller.js';
import {
  createFriendDm,
  loadFriendThread,
  markFriendReadFor,
  setChatPresence,
  touchLastSeen,
} from '../controllers/friendsChat.controller.js';
import {
  bindUser,
  isUserConnected,
  joinChatRoom,
  leaveAllChatRooms,
  leaveChatRoom,
  unbindUser,
} from './chatRooms.js';

function send(ws, msg) {
  if (ws?.readyState === 1)
    ws.send(JSON.stringify(msg));
}

function otherInFriendRoom(room, me) {
  const parts = String(room || '').split(':');
  if (parts[0] !== 'friend' || parts.length < 3)
    return '';
  return parts[1] === me ? parts[2] : parts[1];
}

async function authStudent(redgNo, password) {
  const number = String(redgNo || '').trim().toUpperCase();
  const pwd = password ?? '';
  if (!number || !pwd)
    return null;
  const student = await UsersModel.findOne({ number, password: pwd });
  return student ? number : null;
}

async function onMsg(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  const t = msg.t;
  try {
    if (t === 'hello') {
      ws.redgNo = await authStudent(msg.redgNo, msg.password);
      if (!ws.redgNo) {
        send(ws, { t: 'err', msg: 'Invalid login.' });
        return;
      }
      bindUser(ws, ws.redgNo);
      await setChatPresence(ws.redgNo, true);
      return;
    }
    if (t === 'join') {
      joinChatRoom(ws, msg.room);
      if (msg.room === 'public') {
        const data = await loadPublicFeed(ws.redgNo);
        send(ws, { t: 'feed', messages: data.messages });
      } else if (String(msg.room).startsWith('friend:') && ws.redgNo) {
        const other = otherInFriendRoom(msg.room, ws.redgNo);
        const data = await loadFriendThread(ws.redgNo, other);
        send(ws, { t: 'thread', ...data });
        await markFriendReadFor(ws.redgNo, other);
      }
      return;
    }
    if (t === 'leave') {
      leaveChatRoom(ws, msg.room);
      return;
    }
    if (t === 'feed') {
      const data = await loadPublicFeed(ws.redgNo);
      send(ws, { t: 'feed', messages: data.messages });
      return;
    }
    if (!ws.redgNo) {
      send(ws, { t: 'err', msg: 'Log in to chat.' });
      return;
    }
    if (t === 'ping') {
      await touchLastSeen(ws.redgNo);
      return;
    }
    if (t === 'back') {
      await setChatPresence(ws.redgNo, true);
      return;
    }
    if (t === 'away') {
      await setChatPresence(ws.redgNo, false);
      return;
    }
    if (t === 'post') {
      await createPublicPost(ws.redgNo, msg);
      return;
    }
    if (t === 'reply') {
      await createPublicReply(ws.redgNo, msg.parentId, msg.text);
      return;
    }
    if (t === 'like') {
      await togglePublicLikeFor(ws.redgNo, msg.messageId);
      return;
    }
    if (t === 'delete') {
      await deletePublicMessageFor(ws.redgNo, msg.messageId);
      return;
    }
    if (t === 'dm') {
      await createFriendDm(ws.redgNo, msg.to, msg);
      return;
    }
    if (t === 'read') {
      await markFriendReadFor(ws.redgNo, msg.with);
    }
  } catch (err) {
    send(ws, { t: 'err', msg: err.message || 'Chat error' });
  }
}

export function createChatWss() {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  wss.on('connection', (ws) => {
    ws.redgNo = null;
    ws.rooms = new Set();
    joinChatRoom(ws, 'public');
    ws.on('message', (raw) => {
      ws.chain = (ws.chain || Promise.resolve()).then(() => onMsg(ws, raw.toString()));
    });
    ws.on('close', () => {
      const n = ws.redgNo;
      leaveAllChatRooms(ws);
      unbindUser(ws);
      if (n && !isUserConnected(n))
        setChatPresence(n, false).catch(() => {});
    });
  });
  return wss;
}
