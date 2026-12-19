// TwiML generation + input validation helpers.
import { config } from "./config.js";
import { buildOpeningLine, buildCallbackOpeningLine } from "./persona.js";

export function validPhone(p) {
  return /^\+[1-9]\d{6,14}$/.test(p || "");
}

const escXml = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ElevenLabs voice ids are 20-char alphanumeric strings.
export function validVoiceId(v) {
  return typeof v === "string" && /^[A-Za-z0-9]{20}$/.test(v);
}

export function buildTwiml({ wsUrl, name, goal, voice, mode = "first", phone = "", cb = "", step = "", highlights = "" }) {
  const isCallback = mode === "callback";
  const welcome = isCallback ? buildCallbackOpeningLine({ name, step }) : buildOpeningLine({ name, goal });
  const voiceId = validVoiceId(voice) ? voice : config.voice.voiceId;
  const params = [
    `<Parameter name="name" value="${escXml(name)}"/>`,
    `<Parameter name="goal" value="${escXml(goal)}"/>`,
  ];
  if (phone) params.push(`<Parameter name="phone" value="${escXml(phone)}"/>`);
  if (cb) params.push(`<Parameter name="cb" value="${escXml(cb)}"/>`);
  if (isCallback) {
    params.push(`<Parameter name="mode" value="callback"/>`);
    params.push(`<Parameter name="step" value="${escXml(step)}"/>`);
    if (highlights) params.push(`<Parameter name="highlights" value="${escXml(highlights)}"/>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay url="${escXml(wsUrl)}" welcomeGreeting="${escXml(welcome)}" ttsProvider="${escXml(config.voice.ttsProvider)}" voice="${escXml(voiceId)}" interruptible="any" dtmfDetection="false">${params.join("")}</ConversationRelay></Connect></Response>`;
}
