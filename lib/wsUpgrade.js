function upgradePath(url) {
  const raw = decodeURIComponent((url || '').split('?')[0]);
  try {
    if (/^(https?|wss?):\/\//i.test(raw))
      return new URL(raw).pathname.replace(/\/$/, '') || '/';
  } catch {
    // fall through
  }
  return raw.replace(/\/$/, '') || '/';
}

/** One upgrade listener so /chat and /games don't abort each other. */
export function attachWsUpgrade(server, map) {
  server.on('upgrade', (req, socket, head) => {
    const path = upgradePath(req.url);
    const wss = map[path];
    if (!wss) {
      console.warn('ws upgrade ignored', path);
      socket.destroy();
      return;
    }
    console.log('ws upgrade', path);
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });
}
