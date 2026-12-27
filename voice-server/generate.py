#!/usr/bin/env python3
"""Generate one AURA anime-voice WAV sample with VoxCPM2."""

import os
from pathlib import Path

VOICE_DESCRIPTION = (
    "A distinctive feminine anime-inspired AI voice, bright medium-high pitch, "
    "soft natural resonance, playful and intelligent personality, subtle "
    "futuristic electronic texture, expressive emotional intonation, lively "
    "but controlled rhythm, clear native-sounding Vietnamese and English pronunciation."
)
MAX_TEXT_CHARS = 2000


def main():
    text = os.environ.get(
        "AURA_TEST_TEXT",
        "Xin chào! Mình là AURA. Hôm nay chúng ta cùng khám phá một điều thú vị nhé. "
        "Hello! I'm AURA, your friendly AI companion.",
    ).strip()
    if not text or len(text) > MAX_TEXT_CHARS:
        raise SystemExit("AURA_TEST_TEXT must contain 1 to 2,000 characters.")

    from voxcpm import VoxCPM
    import soundfile as sf

    print("Loading openbmb/VoxCPM2 on the available runner device...")
    model = VoxCPM.from_pretrained("openbmb/VoxCPM2", load_denoiser=False)
    prompt = f"({VOICE_DESCRIPTION}){text}"
    print("Generating AURA voice sample...")
    audio = model.generate(
        text=prompt,
        cfg_value=2.0,
        inference_timesteps=10,
        seed=42,
    )

    output = Path("artifacts/aura-voice-test.wav")
    output.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(output), audio, model.tts_model.sample_rate, subtype="PCM_16")
    info = sf.info(str(output))
    if info.frames <= 0 or info.samplerate <= 0:
        raise RuntimeError("Generated WAV failed validation.")
    print(f"Saved {output} ({info.duration:.2f}s, {info.samplerate} Hz)")


if __name__ == "__main__":
    main()
