import test from "node:test";
import assert from "node:assert/strict";
import voiceModule from "../desktop/voice-synthesis.cjs";

test("VoxCPM2 voice design uses the AURA anime bilingual style prompt", () => {
  const text = voiceModule.buildVoxCPMText("Xin chào! Hello!");
  assert.match(text, /^\\(A distinctive feminine anime-inspired AI voice,/);
  assert.match(text, /Vietnamese and English pronunciation/);
  assert.ok(text.endsWith("Xin chào! Hello!"));
});

test("VoxCPM2 speech text is trimmed and validated", () => {
  assert.equal(voiceModule.validateSpeechText("  Hello  "), "Hello");
  assert.throws(() => voiceModule.buildVoxCPMText(" "), /1 to 2,000/);
  assert.throws(() => voiceModule.buildVoxCPMText("x".repeat(2001)), /1 to 2,000/);
  assert.throws(() => voiceModule.buildVoxCPMText(null), /1 to 2,000/);
});

test("Azure Speech config uses a multilingual feminine default voice", () => {
  assert.deepEqual(voiceModule.getAzureSpeechConfig({
    AZURE_SPEECH_KEY: "secret-key",
    AZURE_SPEECH_REGION: "southeastasia"
  }), {
    key: "secret-key",
    region: "southeastasia",
    voice: "en-US-AvaMultilingualNeural"
  });
});

test("Azure Speech stays optional when credentials are not configured", () => {
  assert.equal(voiceModule.getAzureSpeechConfig({}), null);
  assert.equal(voiceModule.getAzureSpeechConfig({ AZURE_SPEECH_KEY: "key" }), null);
});

test("Azure Speech config rejects invalid region and voice values", () => {
  assert.throws(() => voiceModule.getAzureSpeechConfig({
    AZURE_SPEECH_KEY: "key", AZURE_SPEECH_REGION: "bad/region"
  }), /region không hợp lệ/);
  assert.throws(() => voiceModule.getAzureSpeechConfig({
    AZURE_SPEECH_KEY: "key", AZURE_SPEECH_REGION: "eastus",
    AURA_AZURE_TTS_VOICE: "bad voice"
  }), /Tên giọng/);
});

test("Azure SSML escapes user text and applies anime-inspired prosody", () => {
  const ssml = voiceModule.buildAzureSsml("Xin chào & hello <AURA>", "en-US-AvaMultilingualNeural");
  assert.match(ssml, /AvaMultilingualNeural/);
  assert.match(ssml, /pitch="\+18%"/);
  assert.match(ssml, /rate="\+5%"/);
  assert.match(ssml, /Xin chào &amp; hello &lt;AURA&gt;/);
});

test("Azure SSML rejects empty, oversized, and invalid voice input", () => {
  assert.throws(() => voiceModule.buildAzureSsml(" "));
  assert.throws(() => voiceModule.buildAzureSsml("x".repeat(2001)));
  assert.throws(() => voiceModule.buildAzureSsml("hello", "invalid voice"));
});
