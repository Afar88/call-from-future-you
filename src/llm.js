// Streaming chat completions against any OpenAI-compatible endpoint.
// Yields sentences as they complete so the caller hears speech early.
export async function* streamSentences({ baseUrl, apiKey, model, messages, maxTokens, timeoutMs }) {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.8, stream: true }),
    signal: AbortSignal.timeout(timeoutMs * 4),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`LLM error ${res.status}: ${text.slice(0, 200)}`);
  }
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    const text = decoder.decode(chunk, { stream: true });
    for (const line of text.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") break;
      let delta;
      try {
        delta = JSON.parse(data).choices?.[0]?.delta?.content || "";
      } catch { continue; }
      buffer += delta;
      // emit at sentence boundaries
      let m;
      while ((m = buffer.match(/^(.+?[.!?]["']?)\s+/s))) {
        yield m[1].trim();
        buffer = buffer.slice(m[0].length);
      }
    }
  }
  if (buffer.trim()) yield buffer.trim();
}

// Non-streaming single call (tests, fallback).
export async function chatOnce({ baseUrl, apiKey, model, messages, maxTokens, timeoutMs }) {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.8 }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`LLM error ${res.status}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content?.trim() || "";
}

export function trimHistory(messages, keep = 12) {
  // Keep the system prompt plus the last `keep` messages — caps token growth on long calls.
  const system = messages.filter((m) => m.role === "system");
  const rest = messages.filter((m) => m.role !== "system");
  return [...system, ...rest.slice(-keep)];
}
