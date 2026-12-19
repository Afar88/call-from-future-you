const $ = (id) => document.getElementById(id);
const errBox = $("form-error");
const btnHTML = {};
function setBtn(btn, html) {
  if (!(btn.id in btnHTML)) btnHTML[btn.id] = btn.innerHTML;
  btn.innerHTML = html;
}
function resetBtn(btn) {
  if (btn.id in btnHTML) btn.innerHTML = btnHTML[btn.id];
}

function showError(msg) {
  errBox.textContent = msg || "";
  if (msg) window.scrollTo({ top: 0, behavior: "smooth" });
}

function readForm() {
  return {
    name: $("name").value.trim(),
    goal: $("goal").value.trim(),
    phone: $("phone").value.trim(),
    confirm: $("confirm").checked,
    callback: $("callback") ? $("callback").checked : false,
  };
}

function validate({ name, goal, confirm }) {
  if (!name) return "your first name is required";
  if (!goal) return "tell future-you what the goal is";
  if (!confirm) return "please tick the confirmation box first";
  return null;
}

// ---------- PSTN call ----------
$("phone-call-btn").addEventListener("click", async () => {
  showError("");
  const form = readForm();
  const bad = validate(form);
  if (bad) return showError(bad);
  if (!form.phone) return showError("your phone number is required for a phone call");
  const btn = $("phone-call-btn");
  btn.disabled = true;
  setBtn(btn, "Ringing the future…");
  try {
    const res = await fetch("/api/call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "couldn't place the call");
    $("form-card").classList.add("hidden");
    $("call-card").classList.remove("hidden");
    $("call-state").textContent = "Your phone is ringing!";
    $("call-hint").textContent = "Answer it — it's you, ten years from now. Speak naturally and interrupt any time.";
    setBtn($("hangup-btn"), "Done — back to the form");
    $("hangup-btn").onclick = () => location.reload();
  } catch (e) {
    showError(e.message);
  } finally {
    btn.disabled = false;
    resetBtn(btn);
  }
});

// ---------- browser call ----------
// Dev/test hook: ?voice=<elevenlabs-voice-id> overrides the TTS voice for auditioning.
function getVoiceParam() {
  const v = new URLSearchParams(location.search).get("voice") || "";
  return /^[A-Za-z0-9]{20}$/.test(v) ? v : "";
}
let device = null;
let activeCall = null;

$("browser-call-btn").addEventListener("click", async () => {
  showError("");
  const form = readForm();
  const bad = validate(form);
  if (bad) return showError(bad);
  const btn = $("browser-call-btn");
  btn.disabled = true;
  setBtn(btn, "Connecting…");
  try {
    const res = await fetch("/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: form.name }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "browser calling unavailable");
    device = new Twilio.Device(data.token, { codecPreferences: ["opus", "pcmu"] });
    device.on("error", (e) => {
      showError("browser call error: " + (e.message || e));
      backToForm();
    });
    await device.register();
    activeCall = await device.connect({ params: { name: form.name, goal: form.goal, voice: getVoiceParam() } });
    activeCall.on("accept", () => {
      $("form-card").classList.add("hidden");
      $("call-card").classList.remove("hidden");
      $("call-state").textContent = `You're talking to future-${form.name || "you"}`;
      setBtn($("hangup-btn"), "Hang up");
      $("hangup-btn").onclick = hangup;
    });
    activeCall.on("disconnect", () => {
      $("call-state").textContent = "Call ended — go do the thing.";
      setBtn($("hangup-btn"), "Back to the form");
      $("hangup-btn").onclick = () => location.reload();
    });
  } catch (e) {
    showError(e.message);
  } finally {
    btn.disabled = false;
    resetBtn(btn);
  }
});

function hangup() {
  try { activeCall?.disconnect(); } catch {}
  try { device?.destroy(); } catch {}
  backToForm();
}
function backToForm() {
  $("call-card").classList.add("hidden");
  $("form-card").classList.remove("hidden");
}
