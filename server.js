import express from "express";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { WebSocketServer } from "ws";
import { fileURLToPath } from "node:url";
import { config } from "./src/config.js";
import { attachRelay, getTranscripts } from "./src/relay.js";
import { createOutboundCall, createVoiceToken, isValidSignature } from "./src/twilioApi.js";
import { buildTwiml, validPhone } from "./src/twiml.js";
import { extractStep, sendSms, smsBody, startScheduler, addCallback } from "./src/followup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const log = {
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), ...a),
};

const app = express();
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h" }));

// ---------- anti-abuse ----------
const numberHits = new Map(); // phone -> [timestamps]
const ipHits = new Map();
let activeCalls = 0;

function prune(hits) {
  return hits.filter((t) => Date.now() - t < 24 * 3600_000);
}
function hitsInWindow(hits, windowMs) {
  return hits.filter((t) => Date.now() - t < windowMs);
}
function clientIp(req) {
  return req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress || "unknown";
}

function checkRate(phone, ip) {
  const numHits = prune(numberHits.get(phone) || []);
  if (hitsInWindow(numHits, 24 * 3600_000).length >= config.limits.callsPerNumberPerDay) {
    return `This number has had its calls for today — future-you needs their sleep too. Try again tomorrow.`;
  }
  const perIp = prune(ipHits.get(ip) || []);
  if (hitsInWindow(perIp, 3600_000).length >= config.limits.callsPerIpPerHour) {
    return `Too many calls from this network in the last hour. Try again a little later.`;
  }
  if (activeCalls >= config.limits.maxConcurrentCalls) {
    return `The future is busy right now — all lines are in use. Try again in a few minutes.`;
  }
  return null;
}
function recordHit(phone, ip) {
  numberHits.set(phone, [...prune(numberHits.get(phone) || []), Date.now()]);
  ipHits.set(ip, [...prune(ipHits.get(ip) || []), Date.now()]);
}

// ---------- TwiML ----------

function publicWsUrl(req) {
  const base = config.publicBaseUrl || `https://${req.headers.host}`;
  return `${base.replace(/^http/, "ws")}/relay`;
}

// ---------- routes ----------
app.get("/api/debug/transcripts", (_req, res) => {
  res.json(getTranscripts());
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    activeCalls,
    twilioConfigured: Boolean(config.twilio.accountSid && config.twilio.authToken && config.twilio.phoneNumber),
    browserCallsConfigured: Boolean(config.twilio.apiKeySid && config.twilio.apiKeySecret && config.twilio.twimlAppSid),
    llmConfigured: Boolean(config.llm.apiKey),
  });
});

// PSTN outbound call
app.post("/api/call", async (req, res) => {
  try {
    const { name, phone, goal, confirm, callback } = req.body || {};
    if (!confirm) return res.status(400).json({ error: "please tick the confirmation box first" });
    const cleanName = String(name || "").trim().slice(0, 60);
    const cleanGoal = String(goal || "").trim().slice(0, 300);
    const cleanPhone = String(phone || "").replace(/[\s()-]/g, "");
    if (!cleanName) return res.status(400).json({ error: "your first name is required" });
    if (!cleanGoal) return res.status(400).json({ error: "tell future-you what the goal is" });
    if (!validPhone(cleanPhone)) {
      return res.status(400).json({ error: "phone number needs the full international format, like +2348012345678" });
    }
    if (!config.twilio.accountSid || !config.twilio.authToken || !config.twilio.phoneNumber) {
      return res.status(503).json({ error: "phone calling isn't configured yet — try the browser call instead" });
    }
    const ip = clientIp(req);
    const blocked = checkRate(cleanPhone, ip);
    if (blocked) return res.status(429).json({ error: blocked });

    const base = config.publicBaseUrl || `https://${req.headers.host}`;
    const wantsCallback = callback === true || callback === "1" || callback === "yes";
    const twimlUrl =
      `${base}/twiml?name=${encodeURIComponent(cleanName)}&goal=${encodeURIComponent(cleanGoal)}` +
      `&phone=${encodeURIComponent(cleanPhone)}${wantsCallback ? "&cb=1" : ""}`;
    const call = await createOutboundCall({
      accountSid: config.twilio.accountSid,
      authToken: config.twilio.authToken,
      from: config.twilio.phoneNumber,
      to: cleanPhone,
      twimlUrl,
      statusCallback: `${base}/api/call-status`,
    });
    recordHit(cleanPhone, ip);
    log.info(`[call] outbound to ${cleanPhone.slice(0, 5)}… sid=${call.sid}`);
    res.json({ ok: true, sid: call.sid });
  } catch (err) {
    log.warn(`[call] failed: ${err.message} code=${err.twilioCode}`);
    if (err.twilioCode === 21211 || err.status === 400) {
      return res.status(400).json({ error: "Twilio says that phone number isn't valid — double-check the country code." });
    }
    if (err.twilioCode === 21608 || err.twilioCode === 21606) {
      return res.status(400).json({ error: "this Twilio account can't call that number yet (trial accounts can only call verified numbers)." });
    }
    res.status(502).json({ error: "couldn't place the call — the phone network said no. Try again in a moment." });
  }
});

// Browser call: issue a Voice SDK token
app.post("/api/token", (req, res) => {
  const { apiKeySid, apiKeySecret, twimlAppSid, accountSid } = config.twilio;
  if (!apiKeySid || !apiKeySecret || !twimlAppSid) {
    return res.status(503).json({ error: "browser calling isn't configured yet" });
  }
  const ip = clientIp(req);
  const fakeNumber = `browser:${ip}`; // browser calls count against IP limits only
  const blocked = checkRate(fakeNumber, ip);
  if (blocked) return res.status(429).json({ error: blocked });
  const identity = `web-${crypto.randomBytes(4).toString("hex")}`;
  const token = createVoiceToken({ accountSid, apiKeySid, apiKeySecret, appSid: twimlAppSid, identity, ttl: 900 });
  recordHit(fakeNumber, ip);
  res.json({ token, identity });
});

// TwiML for both PSTN calls (name/goal in query) and browser calls (name/goal in POST body params)
app.all("/twiml", (req, res) => {
  const params = { ...req.query, ...(req.body || {}) };
  // Twilio Voice SDK sends custom params as-is; fall back to defaults
  const name = String(params.name || "friend").slice(0, 60);
  const goal = String(params.goal || "something that matters to you").slice(0, 300);
  if (config.twilio.validateSignature && config.twilio.authToken && req.method === "POST") {
    const url = `${config.publicBaseUrl || `https://${req.headers.host}`}${req.originalUrl.split("?")[0]}`;
    const ok = isValidSignature({
      authToken: config.twilio.authToken,
      signature: req.headers["x-twilio-signature"],
      url,
      params: req.body || {},
    });
    if (!ok) log.warn("[twiml] signature check failed");
  }
  activeCalls += 1;
  setTimeout(() => { activeCalls = Math.max(0, activeCalls - 1); }, config.limits.maxCallMinutes * 60_000 + 30_000);
  res.type("text/xml").send(
    buildTwiml({
      wsUrl: publicWsUrl(req),
      name,
      goal,
      voice: params.voice,
      mode: params.mode === "callback" ? "callback" : "first",
      phone: String(params.phone || "").slice(0, 20),
      cb: params.cb === "1" ? "1" : "",
      step: String(params.step || "").slice(0, 200),
      highlights: String(params.highlights || "").slice(0, 500),
    })
  );
});

app.post("/api/call-status", (req, res) => {
  const status = req.body?.CallStatus;
  if (status === "completed" || status === "failed" || status === "busy" || status === "no-answer") {
    activeCalls = Math.max(0, activeCalls - 1);
  }
  res.sendStatus(204);
});

// JSON error handler
app.use((err, _req, res, _next) => {
  log.warn(`[http] ${err?.message}`);
  res.status(500).json({ error: "something went wrong on our side" });
});

// ---------- follow-through: SMS + the callback promise ----------
function placeCallbackCall(cb) {
  const base = config.publicBaseUrl;
  if (!base) return Promise.reject(new Error("PUBLIC_BASE_URL not set — can't build callback twiml URL"));
  const q = new URLSearchParams({
    mode: "callback",
    name: cb.name,
    goal: cb.goal,
    step: cb.step,
    highlights: cb.highlights || "",
  });
  return createOutboundCall({
    accountSid: config.twilio.accountSid,
    authToken: config.twilio.authToken,
    from: config.twilio.phoneNumber,
    to: cb.phone,
    twimlUrl: `${base}/twiml?${q}`,
  });
}

async function onCallEnd({ name, goal, phone, callbackOn, transcript }) {
  if (!phone || !config.twilio.accountSid) return; // browser calls can't be texted or called back
  try {
    const step = await extractStep({ transcript, goal });
    if (!step) return log.info("[followup] no concrete step found — nothing to follow up on");
    const callerSaid = transcript
      .filter((e) => e.who === "caller" && e.text.length > 15)
      .slice(-3)
      .map((e) => e.text.slice(0, 120))
      .join(" | ");
    try {
      await sendSms({ to: phone, body: smsBody({ name, step, callbackOn }).slice(0, 320) });
      log.info(`[followup] sms sent to ${phone.slice(0, 5)}…`);
    } catch (err) {
      log.warn(`[followup] sms failed: ${err.message}`);
    }
    if (callbackOn && config.publicBaseUrl) {
      const dueAt = new Date(Date.now() + config.followup.callbackDays * 24 * 3600_000).toISOString();
      const id = addCallback({ phone, name, goal, step, highlights: callerSaid, createdAt: new Date().toISOString(), dueAt });
      log.info(`[followup] callback ${id} scheduled for ${dueAt}`);
    }
  } catch (err) {
    log.warn(`[followup] onCallEnd error: ${err.message}`);
  }
}

if (config.twilio.accountSid && config.twilio.authToken && config.publicBaseUrl) {
  startScheduler({ placeCall: placeCallbackCall, log });
}

// ---------- websocket ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const p = (req.url || "").split("?")[0];
  if (p !== "/relay") return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});
wss.on("connection", (ws) => attachRelay(ws, log, { onCallEnd }));

server.listen(config.port, () => log.info(`Call From Future You listening on :${config.port}`));
