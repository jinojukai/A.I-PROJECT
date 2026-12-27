#!/usr/bin/env python3
"""Loopback-only VoxCPM2 TTS service for the AURA desktop shell."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import logging
import threading

HOST = "127.0.0.1"
PORT = 8765
MODEL_ID = "openbmb/VoxCPM2"
MAX_REQUEST_BYTES = 16 * 1024
MAX_TEXT_CHARS = 2000
MAX_AUDIO_BYTES = 24 * 1024 * 1024
VOICE_DESCRIPTION = (
    "A distinctive feminine anime-inspired AI voice, bright medium-high pitch, "
    "soft natural resonance, playful and intelligent personality, subtle "
    "futuristic electronic texture, expressive emotional intonation, lively "
    "but controlled rhythm, clear native-sounding Vietnamese and English pronunciation."
)

logging.basicConfig(level=logging.INFO, format="[AURA VoxCPM2] %(message)s")
inference_lock = threading.Lock()


def load_model():
    from voxcpm import VoxCPM

    logging.info("Loading %s. The first run may download model weights.", MODEL_ID)
    model = VoxCPM.from_pretrained(MODEL_ID, load_denoiser=False)
    logging.info("Model ready.")
    return model


class AuraVoiceHandler(BaseHTTPRequestHandler):
    server_version = "AURA-Voice/1.0"

    def _send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/health":
            self._send_json(404, {"error": "Not found"})
            return
        self._send_json(200, {"ready": True, "model": MODEL_ID})

    def do_POST(self):
        if self.path != "/synthesize":
            self._send_json(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid content length"})
            return
        if length < 1 or length > MAX_REQUEST_BYTES:
            self._send_json(413, {"error": "Request body too large"})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "Invalid JSON"})
            return
        text = payload.get("text") if isinstance(payload, dict) else None
        prefix = f"({VOICE_DESCRIPTION})"
        if (not isinstance(text, str) or not text.startswith(prefix)
                or not text[len(prefix):].strip()
                or len(text[len(prefix):]) > MAX_TEXT_CHARS):
            self._send_json(400, {"error": "Text must use the AURA voice design and contain 1 to 2,000 characters"})
            return

        try:
            import soundfile as sf

            with inference_lock:
                audio = self.server.model.generate(
                    text=text,
                    cfg_value=2.0,
                    inference_timesteps=10,
                )
            output = BytesIO()
            sf.write(output, audio, self.server.model.tts_model.sample_rate,
                     format="WAV", subtype="PCM_16")
            wav_bytes = output.getvalue()
            if not wav_bytes or len(wav_bytes) > MAX_AUDIO_BYTES:
                self._send_json(413, {"error": "Generated audio exceeds the response limit"})
                return
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav_bytes)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(wav_bytes)
        except (BrokenPipeError, ConnectionResetError):
            logging.info("Client disconnected during synthesis.")
        except Exception:
            logging.exception("Speech synthesis failed.")
            try:
                self._send_json(500, {"error": "Speech synthesis failed"})
            except (BrokenPipeError, ConnectionResetError):
                pass

    def log_message(self, fmt, *args):
        logging.info("%s - %s", self.address_string(), fmt % args)


def main():
    model = load_model()
    server = ThreadingHTTPServer((HOST, PORT), AuraVoiceHandler)
    server.daemon_threads = True
    server.model = model
    logging.info("Listening only on http://%s:%d", HOST, PORT)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logging.info("Stopping.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
