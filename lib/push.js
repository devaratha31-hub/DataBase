// Firebase Admin push helper (SETUP ONLY — no attendance logic here).
//
// Sends to the native FCM/APNs device tokens the app stores in students.pushTokens
// (the app uses expo-notifications getDevicePushTokenAsync, so these are real FCM
// tokens — send with Firebase Admin, NOT Expo).
//
// Setup:
//   1. npm i firebase-admin
//   2. Put a Firebase service account JSON somewhere private and set either
//        FIREBASE_SERVICE_ACCOUNT=/abs/path/to/serviceAccount.json
//      or paste the JSON itself into that env var.
//
// Until configured, sendToTokens() logs a warning and no-ops, so importing this
// file never crashes the server.

let messaging = null;
let initTried = false;

async function getMessaging() {
  if (initTried) return messaging;
  initTried = true;
  try {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) {
      console.warn("[push] FIREBASE_SERVICE_ACCOUNT not set — push disabled.");
      return null;
    }
    const { initializeApp, getApps, cert } = await import("firebase-admin/app");
    const { getMessaging: getFcm } = await import("firebase-admin/messaging");
    const { readFile } = await import("fs/promises");
    const cred = raw.trim().startsWith("{") ? JSON.parse(raw) : JSON.parse(await readFile(raw, "utf8"));
    const app = getApps().length ? getApps()[0] : initializeApp({ credential: cert(cred) });
    messaging = getFcm(app);
    console.log("[push] Firebase Admin ready.");
  } catch (err) {
    console.warn("[push] Firebase Admin init failed — push disabled:", err?.message);
    messaging = null;
  }
  return messaging;
}

/**
 * Send one notification to many device tokens.
 * @param {string[]} tokens
 * @param {{title:string, body:string, data?:Record<string,string>}} msg
 * @returns {Promise<{sent:number, failed:number, invalidTokens:string[]}>}
 */
export async function sendToTokens(tokens, { title, body, data = {} }) {
  const list = [...new Set((tokens || []).filter(Boolean))];
  if (!list.length) return { sent: 0, failed: 0, invalidTokens: [] };
  const m = await getMessaging();
  if (!m) return { sent: 0, failed: list.length, invalidTokens: [] };

  const invalidTokens = [];
  let sent = 0, failed = 0;
  // FCM multicast caps at 500 tokens per call
  for (let i = 0; i < list.length; i += 500) {
    const batch = list.slice(i, i + 500);
    const res = await m.sendEachForMulticast({
      tokens: batch,
      notification: { title, body },
      data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])),
      android: { priority: "high" },
      apns: { payload: { aps: { sound: "default" } } },
    });
    res.responses.forEach((r, j) => {
      if (r.success) sent++;
      else {
        failed++;
        const code = r.error?.code || "";
        if (code.includes("registration-token-not-registered") || code.includes("invalid-argument")) {
          invalidTokens.push(batch[j]);
        }
      }
    });
  }
  return { sent, failed, invalidTokens };
}
