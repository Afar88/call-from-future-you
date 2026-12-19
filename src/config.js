const env = process.env;
const num = (v, d) => (v === undefined || v === "" ? d : Number(v));
const bool = (v, d) => (v === undefined || v === "" ? d : /^(1|true|yes|on)$/i.test(v));

export const config = {
  port: num(env.PORT, 3000),
  publicBaseUrl: (env.PUBLIC_BASE_URL || "").replace(/\/$/, ""),

  twilio: {
    accountSid: env.TWILIO_ACCOUNT_SID || "",
    authToken: env.TWILIO_AUTH_TOKEN || "",
    phoneNumber: env.TWILIO_PHONE_NUMBER || "",
    apiKeySid: env.TWILIO_API_KEY_SID || "",
    apiKeySecret: env.TWILIO_API_KEY_SECRET || "",
    twimlAppSid: env.TWILIO_TWIML_APP_SID || "",
    validateSignature: bool(env.VALIDATE_SIGNATURE, true),
  },

  voice: {
    ttsProvider: env.TTS_PROVIDER || "ElevenLabs",
    voiceId: env.TTS_VOICE || "UgBBYS2sOqTuMpoF3BR0",
    language: env.TTS_LANGUAGE || "en-US",
  },

  llm: {
    baseUrl: env.LLM_BASE_URL || "https://api.otari.ai/api/v1",
    apiKey: env.LLM_API_KEY || env.OTARI_API_KEY || "",
    model: env.LLM_MODEL || "google/gemini-3.1-flash-lite",
    timeoutMs: num(env.LLM_TIMEOUT_MS, 8000),
    maxTokens: num(env.LLM_MAX_TOKENS, 220),
  },

  followup: {
    callbackDays: num(env.CALLBACK_DAYS, 7),
  },

  limits: {
    maxCallMinutes: num(env.MAX_CALL_MINUTES, 3),
    callsPerNumberPerDay: num(env.CALLS_PER_NUMBER_PER_DAY, 2),
    callsPerIpPerHour: num(env.CALLS_PER_IP_PER_HOUR, 5),
    maxConcurrentCalls: num(env.MAX_CONCURRENT_CALLS, 4),
    maxExchanges: num(env.MAX_EXCHANGES, 10),
  },
};
