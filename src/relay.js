// One Conversation Relay websocket = one call with your future self.
import { buildSystemPrompt, buildOpeningLine, buildCallbackSystemPrompt, buildCallbackOpeningLine } from "./persona.js";
import { streamSentences, trimHistory } from "./llm.js";
import { config } from "./config.js";

const send = (ws, msg) => {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
};

// In-memory transcript of recent calls, for debugging the voice loop end-to-end.
const recentTranscripts = [];
export function getTranscripts() {
  return recentTranscripts;
}
function recordTranscript(session, entry) {
  let t = recentTranscripts.find((x) => x.id === session.transcriptId);
  if (!t) {
    t = { id: session.transcriptId, name: session.name, goal: session.goal, startedAt: new Date().toISOString(), entries: [] };
    recentTranscripts.unshift(t);
    if (recentTranscripts.length > 5) recentTranscripts.pop();
  }
  t.entries.push({ t: new Date().toISOString(), ...entry });
}

export class FutureSelfSession {
  constructor(ws, { name, goal, phone = "", callbackOn = false, mode = "first", step = "", highlights = "", logger = console }) {
    this.ws = ws;
    this.log = logger;
    this.name = name;
    this.goal = goal;
    this.phone = phone;
    this.callbackOn = callbackOn;
    this.mode = mode;
    this.step = step;
    this.highlights = highlights;
    // The opening line is spoken via the TwiML welcomeGreeting, so we fold it into the
    // system prompt instead of an assistant message — several providers reject histories
    // that start with anything but a user message.
    const isCallback = mode === "callback";
    const system = isCallback
      ? buildCallbackSystemPrompt({ name, goal, step, highlights })
      : buildSystemPrompt({ name, goal });
    const opening = isCallback ? buildCallbackOpeningLine({ name, step }) : buildOpeningLine({ name, goal });
    this.messages = [
      {
        role: "system",
        content: system + `\n\nYou have already opened the call by saying: "${opening}" — they heard it. Continue naturally from there.`,
      },
    ];
    this.exchangeCount = 0;
    this.busy = false;
    this.abort = null;
    this.ended = false;
    this.closing = false;
    this.transcriptId = Math.random().toString(36).slice(2, 10);
  }

  openingLine() {
    return this.mode === "callback"
      ? buildCallbackOpeningLine({ name: this.name, step: this.step })
      : buildOpeningLine({ name: this.name, goal: this.goal });
  }

  async handlePrompt(text) {
    if (this.busy || this.ended) return;
    this.busy = true;
    this.exchangeCount += 1;
    this.messages.push({ role: "user", content: text });
    recordTranscript(this, { who: "caller", text });

    // Nudge toward the close when we near the exchange cap.
    if (this.exchangeCount >= config.limits.maxExchanges - 2 && !this.closing) {
      this.closing = true;
      this.messages.push({
        role: "system",
        content: "The call is almost over. In your next response, give the one small thing they can do this week and say goodbye warmly. Keep it under 45 words.",
      });
    }

    try {
      let full = "";
      const stream = streamSentences({
        baseUrl: config.llm.baseUrl,
        apiKey: config.llm.apiKey,
        model: config.llm.model,
        messages: trimHistory(this.messages),
        maxTokens: config.llm.maxTokens,
        timeoutMs: config.llm.timeoutMs,
      });
      for await (const sentence of stream) {
        if (this.ended) return;
        full += (full ? " " : "") + sentence;
        send(this.ws, { type: "text", token: sentence + " ", last: false });
      }
      send(this.ws, { type: "text", token: "", last: true });
      this.messages.push({ role: "assistant", content: full });
      recordTranscript(this, { who: "future-self", text: full });

      if (this.exchangeCount >= config.limits.maxExchanges && !this.ended) {
        this.ended = true;
        // let the goodbye play out, then hang up
        setTimeout(() => send(this.ws, { type: "end", handoffData: JSON.stringify({ reason: "conversation-complete" }) }), 12000);
      }
    } catch (err) {
      this.log.warn?.(`[session] llm error: ${err.message}`);
      send(this.ws, { type: "text", token: "Sorry — the line crackled for a second. Say that again?", last: true });
    } finally {
      this.busy = false;
    }
  }

  handleInterrupt() {
    // Caller spoke over us: nothing to cancel server-side (tokens are already streamed),
    // the next prompt message carries what they said. Just log for the transcript.
    this.log.info?.("[session] interrupted");
  }
}

export function attachRelay(ws, logger = console, hooks = {}) {
  let session = null;
  const killTimer = setTimeout(() => {
    send(ws, { type: "end", handoffData: JSON.stringify({ reason: "max-duration" }) });
  }, config.limits.maxCallMinutes * 60_000);

  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    switch (msg.type) {
      case "setup": {
        const params = msg.customParameters || {};
        const name = String(params.name || "friend").slice(0, 60);
        const goal = String(params.goal || "something that matters to you").slice(0, 300);
        logger.info?.(`[relay] setup call=${msg.callSid} name=${name}`);
        session = new FutureSelfSession(ws, {
          name,
          goal,
          phone: String(params.phone || "").slice(0, 20),
          callbackOn: params.cb === "1",
          mode: params.mode === "callback" ? "callback" : "first",
          step: String(params.step || "").slice(0, 200),
          highlights: String(params.highlights || "").slice(0, 500),
          logger,
        });
        break;
      }
      case "prompt":
        if (session && msg.last !== false && msg.voicePrompt) {
          session.handlePrompt(String(msg.voicePrompt).slice(0, 500));
        }
        break;
      case "interrupt":
        session?.handleInterrupt(msg.utteranceUntilInterrupt || "");
        break;
      case "error":
        logger.warn?.(`[relay] error: ${msg.description || "unknown"}`);
        break;
    }
  });

  ws.on("close", () => {
    clearTimeout(killTimer);
    if (session) {
      session.ended = true;
      if (session.mode === "first" && session.exchangeCount > 0 && hooks.onCallEnd) {
        const t = recentTranscripts.find((x) => x.id === session.transcriptId);
        try {
          hooks.onCallEnd({
            name: session.name,
            goal: session.goal,
            phone: session.phone,
            callbackOn: session.callbackOn,
            transcript: t ? t.entries : [],
          });
        } catch (err) {
          logger.warn?.(`[relay] onCallEnd hook error: ${err.message}`);
        }
      }
    }
  });
}
