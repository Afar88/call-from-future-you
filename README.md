# 📞 Call From Future You

![The landing page — the phone rings, it's you ten years from now](docs/screenshots/landing.png)

![The call experience — browser or real phone, your future self picks up](docs/screenshots/app.png)

## How to test in 2 minutes

**Live link:** https://call-from-future-you.onrender.com

1. Open the live link on your phone or laptop.
2. Enter your **first name** and **one goal** you're working towards — make it real, the call is better that way.
3. **Fastest path — browser call:** tap **"Talk in browser"** (no phone number needed). Your browser becomes the phone. Allow microphone access when asked.
4. **Full experience — phone call:** enter your number in international format (`+234…`, `+1…`), tick the confirmation box, tap **"Call my phone"**. Your phone rings within seconds.
5. The caller is you, ten years from now. Talk naturally. Interrupt them any time. The call ends with one concrete thing to do this week — and hangs itself up after at most 3 minutes.

Test notes:
- The confirmation checkbox is required for both call types.
- Rate limits are part of the demo: max 2 calls per phone number per day, 5 per network per hour.

## What it is

An entry for the **Twilio Voice AI Hackathon, Track 2: The Voice-First NPC**.

A user opens a simple web page and enters their first name, their phone number, and one goal they're working towards. Their phone rings — and the caller is their future self, ten years on. Future-them is warm, proud and specific: the goal is already achieved, they react to whatever you say, answer questions about your (their) life, and never break character. The call always ends with one concrete thing to do this week.

## The callback promise (new)

Most voice AI demos end when the call ends. This one doesn't — that's the point:

- **Future-you makes a promise.** If the caller leaves the callback opt-in on (it's on by default, with the consent text next to it), the call ends the way the persona always ended it — "I'll call you back next week to check" — except now it's *true*.
- **The step lands as a text.** Seconds after the call, the server extracts the one concrete weekly step from the transcript (one cheap LLM pass) and sends it by SMS: the thing you promised yourself, in writing, in your pocket.
- **Seven days later the phone rings.** A scheduler scans due callbacks every minute (and catches up on overdue ones after any restart). The callback is a second ConversationRelay session with a different persona: *"So — did you do it?"* It knows the original goal, the step, and what the caller said last week. Did it → genuine pride plus the next step. Didn't → zero guilt, the step gets smaller until it's trivially easy. Either way it ends with a promise to call again.

Privacy shape: phone numbers and call notes live in a JSON file in `data/` (gitignored, server-side only, never in the browser). Callbacks only ever go to numbers that ticked the box on a call they themselves placed. `CALLBACK_DAYS` env var controls the delay (default 7).

## How it's built

```
Browser / PSTN phone
        │           Twilio Voice SDK (browser) ──► TwiML App ──┐
        ▼                                                      ▼
  Express server ── POST /api/call ──► Twilio REST API ──► outbound call
        │                                                      │
        └────────────── POST /twiml ◄──────────────────────────┘
        │              <Connect><ConversationRelay url=wss://…/relay>
        ▼
  WebSocket /relay ◄── transcripts in (prompt msgs), text tokens out (streamed TTS)
        │
        ▼
  LLM (OpenAI-compatible streaming) ── persona prompt: "you are them, 10 years older"
```

- **Twilio Conversation Relay** handles speech-to-text, text-to-speech, barge-in (interruptions) and the call itself. Our server just streams text back and forth over a WebSocket.
- **Streaming LLM tokens**: sentences are forwarded to the caller the moment the model finishes them, so the voice starts replying in about a second instead of waiting for the whole response.
- **Interruptions**: Conversation Relay's built-in turn detection — speak over future-you and they stop and listen.
- **Voice**: ElevenLabs voice via Conversation Relay configuration, chosen to sound warm and slightly older.
- **Persona**: the system prompt in `src/persona.js` is the whole character — same person, ten years older, goal achieved, one small step at the end.

## Anti-abuse (it calls real phones — this matters)

- Confirmation checkbox required before any call is placed.
- Max **2 calls per phone number per day**, **5 per IP per hour**, **4 concurrent calls**.
- Hard 3-minute cap enforced server-side (`end` message to the relay).
- Phone numbers validated to international format; Twilio errors (invalid number, unverified trial destination) surface as friendly messages.
- Twilio-side: a usage trigger caps spending inside the hackathon credit (console setup — see below).

## Setup (operator)

1. `npm install`, copy `.env.example` to `.env` and fill it in.
2. **Twilio**: create account, buy a number, set env vars. For browser calling: create an **API key** (Account → API keys) and a **TwiML App** (Voice → TwiML Apps) whose Voice URL is `https://your-host/twiml` (POST).
3. **Usage trigger**: Console → Billing → Usage triggers — set one below your credit amount so spending stops before the money runs out.
4. `npm start`. Tests: `npm test`.

## Security

No secrets in the repo — everything is env vars. Twilio webhook signature validation is supported. The LLM key is server-side only; the browser only ever receives a short-lived (15-minute) Voice SDK token.

## Changelog

- **2026-12-19** — The callback promise: post-call SMS with the extracted weekly step, plus a scheduler that actually calls back 7 days later with a check-in persona ("did you do it?"). Consent checkbox in the call form, opt-out by unticking. 14/14 tests.
- **2026-12-10** — Voice audition hook: `?voice=<elevenlabs-voice-id>` URL param overrides the TTS voice for a browser call.
- **2026-12-10** — Added in-memory transcript capture of recent calls at `/api/debug/transcripts` for end-to-end voice-loop verification.
- **2026-12-10** — Fixed browser calling: Voice SDK v2 `device.connect()` returns a Promise and the device must register first; found via live test call.
- **2026-12-10** — Deployed to Render: https://call-from-future-you.onrender.com (auto-deploys from main).
- **2026-12-10** — Fixed conversation history shape rejected by strict providers; default model `google/gemini-3.1-flash-lite` (≈1.3 s to first spoken sentence).
- **2026-12-10** — Initial build: PSTN outbound calls, browser calling via Voice SDK, Conversation Relay session with streaming LLM persona, anti-abuse rate limits, 3-minute call cap, 8/8 tests passing.
