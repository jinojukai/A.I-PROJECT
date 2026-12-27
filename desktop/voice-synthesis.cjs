const DEFAULT_VOICE = "en-US-AvaMultilingualNeural";

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[character]);
}

function getAzureSpeechConfig(env = {}) {
  const key = typeof env.AZURE_SPEECH_KEY === "string" ? env.AZURE_SPEECH_KEY.trim() : "";
  const region = typeof env.AZURE_SPEECH_REGION === "string" ? env.AZURE_SPEECH_REGION.trim().toLowerCase() : "";
  if (!key || !region) return null;
  if (!/^[a-z0-9-]{2,40}$/.test(region)) throw new Error("Azure Speech region không hợp lệ.");
  const voice = typeof env.AURA_AZURE_TTS_VOICE === "string" && env.AURA_AZURE_TTS_VOICE.trim()
    ? env.AURA_AZURE_TTS_VOICE.trim()
    : DEFAULT_VOICE;
  if (!/^[A-Za-z0-9:-]{3,100}$/.test(voice)) throw new Error("Tên giọng Azure Speech không hợp lệ.");
  return { key, region, voice };
}

function buildAzureSsml(text, voice = DEFAULT_VOICE) {
  if (typeof text !== "string" || !text.trim() || text.length > 2000) {
    throw new TypeError("Speech text must contain 1 to 2,000 characters.");
  }
  if (typeof voice !== "string" || !/^[A-Za-z0-9:-]{3,100}$/.test(voice)) {
    throw new TypeError("Invalid Azure Speech voice name.");
  }
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US"><voice name="${voice}"><prosody rate="+5%" pitch="+18%">${escapeXml(text.trim())}</prosody></voice></speak>`;
}

module.exports = { DEFAULT_VOICE, escapeXml, getAzureSpeechConfig, buildAzureSsml };
