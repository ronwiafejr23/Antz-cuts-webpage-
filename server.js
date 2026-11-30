/* ==========================================================================
   server.js — Antz Cuts local server + Square (sandbox) payments

   Why I have a server: Square needs a SECRET access token to save cards and
   take payments, and a secret can never live in browser code (anyone could
   read it). So I keep it in .env here and this small Node server talks to
   Square for the page.

   I swapped PayPal deposits for free "no-show protection": the customer
   saves a card with Square when they book and is charged $0. Anthony only
   charges a fee (from admin.html) if they don't show up.

   Run:   npm start      then open http://localhost:3000
   Needs: Node 18+ (uses the built-in fetch), no npm packages.
   ========================================================================== */

// Node's built-in modules: http = web server, fs = files, path = file paths, crypto = random ids.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

/* ---------- load .env (I wrote a tiny parser so I don't need dotenv) ---------- */
const envFile = path.join(__dirname, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// Settings from .env, with defaults.
const PORT = Number(process.env.PORT) || 3000;
const SQUARE_ENV = process.env.SQUARE_ENV === "production" ? "production" : "sandbox";
// The Application ID is public by design (it goes to the browser). My sandbox one is the fallback.
const SQUARE_APP_ID = process.env.SQUARE_APPLICATION_ID || "sandbox-sq0idb-1uGYUwzOL7hxv-DyjPqexQ";
const SQUARE_TOKEN = process.env.SQUARE_ACCESS_TOKEN;   // SECRET: only ever lives in .env / Render
let SQUARE_LOCATION = process.env.SQUARE_LOCATION_ID || "";
const SQUARE_API = SQUARE_ENV === "production"
  ? "https://connect.squareup.com"
  : "https://connect.squareupsandbox.com";

// I set the amounts HERE on the server, never in the browser,
// so nobody can edit the page and change what they pay.
const NO_SHOW_FEE = "5.00";       // only charged if a customer no-shows; $0 at booking
const CURRENCY = "USD";
// Square wants money in cents: "5.00" -> 500.
const cents = v => Math.round(Number(v) * 100);

if (!SQUARE_TOKEN) {
  console.warn("⚠  SQUARE_ACCESS_TOKEN missing. Add your sandbox access token from developer.squareup.com to .env.");
}

/* ---------- Square helpers ---------- */

// One helper for every Square call: adds my secret token, sends JSON,
// and turns Square's errors into friendly messages.
async function square(method, endpoint, body) {
  if (!SQUARE_TOKEN) throw Object.assign(new Error("Square isn't set up yet (SQUARE_ACCESS_TOKEN missing in .env)."), { status: 503 });
  const res = await fetch(`${SQUARE_API}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${SQUARE_TOKEN}`,
      "Square-Version": "2024-10-17",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data.errors?.[0];
    console.error("Square error:", res.status, e?.code, e?.detail);
    // Card problems (declined, bad CVV...) are the customer's to fix, so I pass those through.
    const cardProblem = e?.category === "PAYMENT_METHOD_ERROR";
    throw Object.assign(new Error(cardProblem ? `Card problem: ${e.detail || e.code}` : "Square had a problem. Please try again."),
                        { status: cardProblem ? 402 : 502 });
  }
  return data;
}

// If I didn't put SQUARE_LOCATION_ID in .env, I use the account's first active location.
async function locationId() {
  if (SQUARE_LOCATION) return SQUARE_LOCATION;
  const { locations = [] } = await square("GET", "/v2/locations");
  const loc = locations.find(l => l.status === "ACTIVE") || locations[0];
  if (!loc) throw Object.assign(new Error("No Square location found on this account."), { status: 503 });
  SQUARE_LOCATION = loc.id;
  return SQUARE_LOCATION;
}

const key = () => crypto.randomUUID();          // idempotency key: Square ignores accidental double-sends
// "(717) 555-0123" -> "+17175550123", the phone format Square wants.
const e164 = phone => {
  const d = String(phone || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `+1${d}` : undefined;
};
// Cuts text to a max length so nobody can send huge values.
const clip = (s, n) => String(s || "").slice(0, n);

// Small helpers to read, write and add to my JSON files (holds.json).
function readLog(file) {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, file), "utf8")); } catch { return []; }
}
function writeLog(file, list) {
  fs.writeFileSync(path.join(__dirname, file), JSON.stringify(list, null, 2));
}
function appendLog(file, entry) {
  const log = readLog(file);
  log.push(entry);
  writeLog(file, log);
}

/* ---------- No-show protection (free replacement for the PayPal deposit) ----------
   The customer saves a card when they book and is charged $0. The card is
   stored by Square (I only keep Square's card ID, never the card number).
   If they no-show, Anthony taps "Charge no-show fee" on admin.html.
   Nobody pays anything, and Anthony pays no fees, unless someone no-shows. */

async function holdSpot(token, booking) {
  if (!token) throw Object.assign(new Error("Missing card token."), { status: 400 });
  const name = clip(booking.name, 60).trim();
  const [given, ...rest] = name.split(/\s+/);
  // 1. Create a Square customer for this person.
  const { customer } = await square("POST", "/v2/customers", {
    idempotency_key: key(),
    given_name: given || "Customer",
    family_name: rest.join(" ") || undefined,
    phone_number: e164(booking.phone),
    note: "Antz Cuts online booking",
  });
  // 2. Save the card (from the one-time token) on that customer. Nothing is charged.
  const { card } = await square("POST", "/v2/cards", {
    idempotency_key: key(),
    source_id: token,
    card: { customer_id: customer.id, cardholder_name: name || undefined },
  });
  // 3. Remember the hold in holds.json so Anthony can charge or release it later.
  const hold = {
    id: key(),
    status: "held",
    customerId: customer.id,
    cardId: card.id,
    brand: card.card_brand,
    last4: card.last_4,
    booking: {
      service: clip(booking.service, 60), date: clip(booking.date, 10), time: clip(booking.time, 5),
      name, phone: clip(booking.phone, 20),
    },
    heldAt: new Date().toISOString(),
  };
  appendLog("holds.json", hold);
  return { held: true, holdId: hold.id, brand: hold.brand, last4: hold.last4, fee: NO_SHOW_FEE };
}

// Anthony only: charge the no-show fee to the card on file, or release the card.
async function chargeNoShow(holdId) {
  const holds = readLog("holds.json");
  const hold = holds.find(h => h.id === holdId);
  if (!hold) throw Object.assign(new Error("Hold not found."), { status: 404 });
  if (hold.status !== "held") throw Object.assign(new Error(`This hold is already ${hold.status}.`), { status: 409 });
  const { payment } = await square("POST", "/v2/payments", {
    idempotency_key: `noshow-${hold.id}`,   // fixed key so a double-click can never charge twice
    source_id: hold.cardId,
    customer_id: hold.customerId,
    location_id: await locationId(),
    amount_money: { amount: cents(NO_SHOW_FEE), currency: CURRENCY },
    note: clip(`Antz Cuts no-show fee: ${hold.booking.service} ${hold.booking.date} ${hold.booking.time}`, 500),
  });
  hold.status = "charged";
  hold.paymentId = payment.id;
  hold.chargedAt = new Date().toISOString();
  await square("POST", `/v2/cards/${encodeURIComponent(hold.cardId)}/disable`).catch(() => {});
  writeLog("holds.json", holds);
  return hold;
}

// Anthony only: the customer showed up, so I let go of their card.
async function releaseHold(holdId) {
  const holds = readLog("holds.json");
  const hold = holds.find(h => h.id === holdId);
  if (!hold) throw Object.assign(new Error("Hold not found."), { status: 404 });
  if (hold.status !== "held") throw Object.assign(new Error(`This hold is already ${hold.status}.`), { status: 409 });
  // I disable the saved card so it can't be charged later.
  await square("POST", `/v2/cards/${encodeURIComponent(hold.cardId)}/disable`).catch(() => {});
  hold.status = "released";
  hold.releasedAt = new Date().toISOString();
  writeLog("holds.json", holds);
  return hold;
}

/* ---------- Anthony's schedule (admin.html) ----------
   Anthony changes his weekly hours, days off and blocked times on
   admin.html. I save them in schedule.json on the server so every
   customer's booking page sees the same schedule,
   not just one browser. Saving needs ADMIN_PIN from .env. */

const SCHEDULE_FILE = path.join(__dirname, "schedule.json");
const ADMIN_PIN = String(process.env.ADMIN_PIN || "");

// The hours the shop starts with before Anthony ever saves (0 = Sunday ... 6 = Saturday).
const DEFAULT_SCHEDULE = {
  weeklyHours: {
    0: { open: "08:30", close: "21:30" },
    1: { open: "08:35", close: "21:30" },
    2: { open: "16:35", close: "21:30" },
    3: { open: "14:35", close: "17:00" },
    4: { open: "16:35", close: "21:30" },
    5: { open: "14:35", close: "17:00" },
    6: null,
  },
  daysOff: [],
  blocked: [],
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const YMD = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

// I never trust what the browser sends: I rebuild the schedule from only the parts I expect.
function cleanSchedule(s) {
  if (!s || typeof s !== "object" || !s.weeklyHours || typeof s.weeklyHours !== "object") return null;
  const weeklyHours = {};
  for (let d = 0; d < 7; d++) {
    const h = s.weeklyHours[d];
    if (!h) { weeklyHours[d] = null; continue; }
    if (!HHMM.test(h.open) || !HHMM.test(h.close) || h.close <= h.open) return null;
    weeklyHours[d] = { open: h.open, close: h.close };
  }
  const list = (arr, ok, max) => [...new Set((Array.isArray(arr) ? arr : []).filter(x => typeof x === "string" && ok(x)))].sort().slice(0, max);
  const daysOff = list(s.daysOff, x => YMD.test(x), 400);
  const blocked = list(s.blocked, x => { const [d, t] = x.split(" "); return YMD.test(d) && HHMM.test(t) && x === `${d} ${t}`; }, 3000);
  return { weeklyHours, daysOff, blocked };
}

// Reads schedule.json, or uses the default hours if it doesn't exist yet.
function readSchedule() {
  try { return cleanSchedule(JSON.parse(fs.readFileSync(SCHEDULE_FILE, "utf8"))) || DEFAULT_SCHEDULE; }
  catch { return DEFAULT_SCHEDULE; }
}

function saveSchedule(s) {
  // I drop days off and blocked times from before yesterday so the file doesn't grow forever.
  const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  s.daysOff = s.daysOff.filter(d => d >= cutoff);
  s.blocked = s.blocked.filter(b => b.slice(0, 10) >= cutoff);
  s.updatedAt = new Date().toISOString();
  fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(s, null, 2));
  return s;
}

// The visitor's IP address (used to count wrong PIN tries).
function clientIp(req) {
  return req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
}

// I lock out an address for 15 minutes after 8 wrong PINs so nobody can guess it.
const pinFails = new Map();
function checkPin(req) {
  if (!ADMIN_PIN) throw Object.assign(new Error("The schedule editor is off. Add ADMIN_PIN to .env and restart the server."), { status: 503 });
  const ip = clientIp(req), now = Date.now();
  const fails = (pinFails.get(ip) || []).filter(t => now - t < 15 * 60 * 1000);
  if (fails.length >= 8) throw Object.assign(new Error("Too many wrong PINs. Try again in 15 minutes."), { status: 429 });
  const given = Buffer.from(String(req.headers["x-admin-pin"] || ""));
  const real = Buffer.from(ADMIN_PIN);
  if (given.length !== real.length || !crypto.timingSafeEqual(given, real)) {
    fails.push(now);
    pinFails.set(ip, fails);
    throw Object.assign(new Error("Wrong PIN."), { status: 401 });
  }
  pinFails.delete(ip);
}

/* ---------- tiny static file server ---------- */

// File extension -> content type, so the browser knows what kind of file it's getting.
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml", ".mp4": "video/mp4", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};
// I never serve these over the web.
const PRIVATE = new Set([".env", ".env.example", "server.js", "package.json", "deposits.json", "memberships.json", "holds.json", "start-server.bat", "render.yaml", "schedule.json"]);

// Sends a file from this folder ("/" means index.html).
// Refuses private files and any path outside the folder.
function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.normalize(path.join(__dirname, urlPath === "/" ? "index.html" : urlPath));
  const name = path.basename(file);
  if (!file.startsWith(__dirname) || PRIVATE.has(name) || name.startsWith(".")) {
    res.writeHead(404); return res.end("Not found");
  }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
}

// Collects the request body and parses it as JSON (max about 100 KB).
function readJson(req) {
  return new Promise(resolve => {
    let body = "";
    req.on("data", c => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(body || "{}")); } catch { resolve({}); } });
  });
}

// Sends a JSON answer with a status code (200 = OK, 400s = bad request, 500s = server problem).
function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

/* ---------- routes ---------- */

// Every request lands here. I check the method + URL and run the matching route.
http.createServer(async (req, res) => {
  try {
    // Public Square IDs + the no-show fee, for booking.js.
    if (req.method === "GET" && req.url === "/api/config") {
      // The application ID and location ID are public by design; the access token never leaves this file.
      let loc = null;
      try { loc = SQUARE_TOKEN ? await locationId() : null; } catch { }
      return sendJson(res, 200, { squareAppId: SQUARE_APP_ID, squareLocationId: loc, squareEnv: SQUARE_ENV,
        noShowFee: NO_SHOW_FEE, currency: CURRENCY });
    }
    // Anyone can read the schedule (the booking page needs it); only Anthony's PIN can change it.
    if (req.method === "GET" && req.url.split("?")[0] === "/api/schedule") {
      return sendJson(res, 200, readSchedule());
    }
    // Admin: check the PIN.
    if (req.method === "POST" && req.url === "/api/admin/login") {
      checkPin(req);
      return sendJson(res, 200, { ok: true });
    }
    // Admin: save new hours, days off and blocked times.
    if (req.method === "POST" && req.url === "/api/admin/schedule") {
      checkPin(req);
      const clean = cleanSchedule(await readJson(req));
      if (!clean) return sendJson(res, 400, { error: "Check the hours: every open day needs a closing time after its opening time." });
      return sendJson(res, 200, saveSchedule(clean));
    }
    // Booking page: save the customer's card for no-show protection.
    if (req.method === "POST" && req.url === "/api/hold") {
      const { token, booking = {} } = await readJson(req);
      return sendJson(res, 200, await holdSpot(token, booking));
    }
    // Anthony's no-show list on admin.html (PIN only).
    if (req.method === "GET" && req.url === "/api/admin/holds") {
      checkPin(req);
      return sendJson(res, 200, readLog("holds.json").map(({ customerId, cardId, ...h }) => h).reverse().slice(0, 200));
    }
    // Admin: charge or release one hold, e.g. /api/admin/holds/abc123/charge.
    const hold = req.url.match(/^\/api\/admin\/holds\/([A-Za-z0-9-]+)\/(charge|release)$/);
    if (req.method === "POST" && hold) {
      checkPin(req);
      const h = hold[2] === "charge" ? await chargeNoShow(hold[1]) : await releaseHold(hold[1]);
      const { customerId, cardId, ...safe } = h;
      return sendJson(res, 200, safe);
    }
    // Anything else is a normal page, image or video.
    if (req.method === "GET") return serveStatic(req, res);
    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    if (!err.status || err.status >= 500) console.error(err);   // I skip logging normal stuff like a wrong PIN
    sendJson(res, err.status || 500, { error: err.message });
  }
// Start the server on the port (3000 unless .env says otherwise).
}).listen(PORT, () => {
  console.log(`Antz Cuts running at http://localhost:${PORT}  (Square ${SQUARE_ENV.toUpperCase()}${SQUARE_TOKEN ? "" : " - add SQUARE_ACCESS_TOKEN to .env"}, schedule editor ${ADMIN_PIN ? "on at /admin.html" : "off - add ADMIN_PIN to .env"})`);
});
