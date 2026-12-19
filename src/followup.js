// Post-call follow-through: extract the weekly step, text it to the caller,
// and schedule the callback where future-you rings to check how it went.
import { chatOnce } from "./llm.js";
import { config } from "./config.js";
import { addCallback, dueCallbacks, updateCallback } from "./store.js";

// ---- step extraction: one cheap non-streaming call over the transcript ----
export async function extractStep({ transcript, goal, llm = config.llm, chat = chatOnce }) {
  const convo = transcript
    .filter((e) => e.who && e.text)
    .map((e) => `${e.who === "caller" ? "Them" : "Future-self"}: ${e.text}`)
    .join("\n")
    .slice(-3500);
  const out = await chat({
    baseUrl: llm.baseUrl,
    apiKey: llm.apiKey,
    model: llm.model,
    timeoutMs: llm.timeoutMs,
    maxTokens: 60,
    messages: [
      {
        role: "system",
        content:
          "You extract one thing only: the single concrete action the future-self told their younger self to do this week. Reply with ONLY the action as a short phrase (max 12 words, no punctuation at the end, no quotes). If no concrete action was given, reply with exactly: none",
      },
      { role: "user", content: `Goal: ${goal}\n\nTranscript:\n${convo}` },
    ],
  });
  const step = String(out || "").trim().replace(/^["']|["'.]+$/g, "");
  if (!step || /^none$/i.test(step) || step.length > 140) return null;
  return step;
}

// ---- SMS ----
export async function sendSms({ to, body, twilio = config.twilio, fetchImpl = fetch }) {
  const params = new URLSearchParams({ To: to, From: twilio.phoneNumber, Body: body });
  const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${twilio.accountSid}/Messages.json`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: params,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || `Twilio SMS error ${res.status}`), { twilioCode: data.code });
  return data;
}

export function smsBody({ name, step, callbackOn }) {
  const base = `${name}, it's you — ten years on. This week: ${step}.`;
  return callbackOn ? `${base} I'm calling in 7 days to check. Pick up.` : `${base} Go do it. — you`;
}

// ---- scheduler: scan for due callbacks, place them ----
export async function runDueCallbacks({ placeCall, now = Date.now(), log = console, maxAttempts = 3 }) {
  const due = dueCallbacks(now);
  const results = [];
  for (const cb of due) {
    try {
      await placeCall(cb);
      updateCallback(cb.id, { status: "done", doneAt: new Date().toISOString() });
      results.push({ id: cb.id, ok: true });
      log.info?.(`[followup] callback ${cb.id} placed`);
    } catch (err) {
      const attempts = (cb.attempts || 0) + 1;
      updateCallback(cb.id, {
        attempts,
        lastError: String(err.message || err).slice(0, 200),
        status: attempts >= maxAttempts ? "failed" : "pending",
        // retry in an hour while attempts remain
        dueAt: attempts >= maxAttempts ? cb.dueAt : new Date(Date.now() + 3600_000).toISOString(),
      });
      results.push({ id: cb.id, ok: false, attempts });
      log.warn?.(`[followup] callback ${cb.id} failed (${attempts}): ${err.message}`);
    }
  }
  return results;
}

export function startScheduler({ placeCall, intervalMs = 60_000, log = console }) {
  const tick = () => runDueCallbacks({ placeCall, log }).catch((e) => log.warn?.(`[followup] tick error: ${e.message}`));
  tick(); // catch up on anything overdue from a restart
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return timer;
}

export { addCallback };
