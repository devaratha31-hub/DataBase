import http from 'http';
import path from 'path';
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import connectDB from './config/connectDB.js';
import logRouter from './routes/log.router.js';
import Pdf from './models/Pdf.model.js';
import pdfRouter from './routes/pdf.router.js';
import chatRouter from './routes/chat.router.js';
import pushRouter from './routes/push.router.js';
import { activityRouter, adminRouter } from './routes/admin.router.js';
import { purgeExpiredChatMessages } from './lib/purgePublicMessages.js';
import { createGameWss, runMatchSelfCheck } from './lib/gameServer.js';
import { createChatWss } from './lib/chatServer.js';
import { runChatRoomSelfCheck } from './lib/chatRooms.js';
import { attachWsUpgrade } from './lib/wsUpgrade.js';
const app = express();
const port = process.env.port || 8000;
const server = http.createServer(app);

dotenv.config();
// app.use(cors({
//   credentials: true,
//   origin: ["https://attendancetracker-six.vercel.app",
//            "https://www.attendancetracker.co.in",
//     "https://logs-meter.vercel.app"
    

//   ],
// }));
app.use(cors());
app.use(express.json());

// Update popup config read by the app on launch. Raise latestVersion in public/app-version.json and redeploy to show the popup.
const appVersionPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public', 'app-version.json');
app.get('/app-version', async (req, res, next) => {
  try {
    const config = JSON.parse(await readFile(appVersionPath, 'utf8'));
    res.set('Cache-Control', 'no-store').json(config);
  } catch (err) {
    next(err);
  }
});

const privacyPolicyPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public', 'privacy-policy.html');
app.get(['/privacy', '/privacy-policy'], async (req, res, next) => {
  try {
    const html = await readFile(privacyPolicyPath, 'utf8');
    const email = (process.env.PRIVACY_CONTACT_EMAIL || '').trim() || 'support@example.com';
    res.type('html').send(html.replaceAll('{{CONTACT_EMAIL}}', email));
  } catch (err) {
    next(err);
  }
});
app.use('/', logRouter);
app.use('/pdf', pdfRouter);
app.use('/chat', chatRouter);
app.use('/push', pushRouter);
app.use('/activity', activityRouter);
app.use('/admin', adminRouter);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ success: false, message: err?.message ?? 'Server error' });
});

async function startServer() {
  try {
    await connectDB();
    await purgeExpiredChatMessages();
    setInterval(() => {
      purgeExpiredChatMessages().catch((err) => {
        console.error('Chat purge failed:', err.message);
      });
    }, 60 * 60 * 1000);
    runMatchSelfCheck();
    runChatRoomSelfCheck();
    attachWsUpgrade(server, {
      '/games': createGameWss(),
      '/chat': createChatWss(),
    });
    server.listen(port, () => {
      console.log(`Server running on port ${port}`);
    });
    // Attendance watcher (pushes "attendance posted"). Off unless WATCHER_ENABLED=true.
    if (process.env.WATCHER_ENABLED === 'true') {
      import('./scripts/attendance-watcher.js')
        .then(({ startWatcher }) => startWatcher())
        .catch((err) => console.error('[watcher] failed to start:', err.message));
    } else {
      console.log('[watcher] disabled (set WATCHER_ENABLED=true to run it)');
    }
  } catch (err) {
    console.error("Server failed to start", err);
    process.exit(1);
  }
}

startServer();
