// TwiML generation + input validation helpers.
import { config } from "./config.js";
import { buildOpeningLine } from "./persona.js";

export function validPhone(p) {
  return /^\+[1-9]\d{6,14}$/.test(p || "");
}

const escXml = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function buildTwiml({ wsUrl, name, goal }) {
  const welcome = buildOpeningLine({ name, goal });
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay url="${escXml(wsUrl)}" welcomeGreeting="${escXml(welcome)}" ttsProvider="${escXml(config.voice.ttsProvider)}" voice="${escXml(config.voice.voiceId)}" interruptible="any" dtmfDetection="false"><Parameter name="name" value="${escXml(name)}"/><Parameter name="goal" value="${escXml(goal)}"/></ConversationRelay></Connect></Response>`;
}
