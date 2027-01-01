"""Ultron's voice: a deep Edge neural voice, clean by default.

Used by the desktop app, the HUD (/v1/ultron/speak) and Telegram voice notes.
The old metallic, layered effect added comb ringing, a late echo and 46 Hz ring
modulation; it is kept as an opt-in legacy effect because it audibly colours
speech (see tests/test_ultron_voice_fx.py).
Tune with ULTRON_VOICE / ULTRON_PITCH / ULTRON_FX (0 = clean default, 1 = legacy metallic, 2 = heavy).
"""

from __future__ import annotations

import asyncio
import io
import os
import re
import threading

import numpy as np

from ultron import languages

VOICE = os.environ.get("ULTRON_VOICE", "en-US-ChristopherNeural")
PITCH = os.environ.get("ULTRON_PITCH", "-12Hz")
RATE = os.environ.get("ULTRON_RATE", "-6%")
# Hindi (Devanagari) read by an English voice comes out mangled: it gets a Hindi voice.
HINDI_VOICE = os.environ.get("ULTRON_HINDI_VOICE", languages.get("hi")["tts_voice"])
# Hindi in Latin letters ("haan sir, koi aur baat") too: the model often writes it that
# way, and the Hindi voice reads it far better (Whisper check: 0.97 vs 0.78 match).
# ponytail: a word list, not a language model; grow it from what Ultron actually says.
_HINGLISH = set(languages.get("hi")["latin_words"])


def is_hindi(text: str) -> bool:
    """Devanagari, or mostly Hindi words written in Latin letters."""
    if re.search(languages.get("hi")["script"], text):
        return True
    words = re.findall(r"[a-z]+", text.lower())
    hits = sum(w in _HINGLISH for w in words)
    return hits >= 2 and hits >= 0.25 * len(words)


def fx(audio: np.ndarray, sr: int, amount: float | None = None) -> np.ndarray:
    """Opt-in legacy metallic effect; amount 0 (the default) returns clean audio.

    scipy is imported only when the effect is actually requested, so the clean
    phone/desktop path has no scipy import cost on the first spoken reply.
    """
    k = float(os.environ.get("ULTRON_FX", "0")) if amount is None else amount
    x = audio.mean(axis=1) if audio.ndim > 1 else audio
    x = x.astype(np.float32)
    if k <= 0:
        return x
    from scipy.signal import butter, lfilter
    d = int(sr * 0.0085)  # ~118 Hz comb = hollow metal-mask ring
    a = np.zeros(d + 1)
    a[0], a[d] = 1.0, -0.5
    comb = lfilter([1.0], a, x)
    late = np.concatenate([np.zeros(int(sr * 0.021), np.float32), x])[
        : len(x)
    ]  # layered "many voices"
    b, a2 = butter(2, 260 / (sr / 2))
    low = lfilter(b, a2, x)
    t = np.arange(len(x)) / sr
    ring = x * np.sin(2 * np.pi * 46 * t)
    y = x + k * (0.32 * comb + 0.28 * late + 0.55 * low + 0.12 * ring)
    peak = float(np.max(np.abs(y))) or 1.0
    return (y / peak * 0.9).astype(np.float32)


def warm() -> None:
    """Import the voice libraries in the background so the first reply isn't late.

    scipy.signal alone took ~40 s to import on a busy PC, and the HUD waited on
    it before speaking the first sentence after every server start.
    """

    def load() -> None:
        import edge_tts  # noqa: F401
        import soundfile  # noqa: F401
        # scipy is only needed for the opt-in legacy metallic effect. Keep it off the
        # startup path unless that effect is enabled.
        try:
            if float(os.environ.get("ULTRON_FX", "0")) > 0:
                import scipy.signal  # noqa: F401
        except ValueError:
            pass

    threading.Thread(target=load, name="ultron-voice-warm", daemon=True).start()


def synth(text: str, voice: str | None = None) -> tuple[np.ndarray, int]:
    """Text -> (mono float32 audio, sample rate). Clean unless legacy ULTRON_FX is set. Needs internet (Edge TTS)."""
    import edge_tts
    import soundfile as sf

    async def grab() -> bytes:
        buf = b""
        async for chunk in edge_tts.Communicate(
            text,
            HINDI_VOICE if is_hindi(text) else voice or VOICE,
            rate=RATE,
            pitch=PITCH,
        ).stream():
            if chunk["type"] == "audio":
                buf += chunk["data"]
        return buf

    data, sr = sf.read(io.BytesIO(asyncio.run(grab())), dtype="float32")
    return fx(data, sr), sr


def wav_bytes(
    audio: np.ndarray, sr: int, fmt: str = "WAV", subtype: str | None = None
) -> bytes:
    import soundfile as sf

    out = io.BytesIO()
    sf.write(out, audio, sr, format=fmt, subtype=subtype)
    return out.getvalue()


if __name__ == "__main__":
    import sys

    sr = 24000
    tone = np.sin(2 * np.pi * 220 * np.arange(sr) / sr).astype(np.float32) * 0.5
    assert np.allclose(fx(tone, sr), tone)
    y = fx(tone, sr, 1)
    assert (
        y.shape == tone.shape and np.max(np.abs(y)) <= 0.91 and not np.allclose(y, tone)
    )
    assert np.allclose(fx(tone, sr, 0), tone)
    assert is_hindi("Haan, sir, Vishal sir ne kiya hai. Koi aur baat?")
    assert is_hindi(
        "Aaj Hyderabad mein clear sky hai, temperature 23.7°C aur feels like 24.9°C."
    )
    assert is_hindi("नमस्ते सर")
    assert not is_hindi("It's 12:26 AM. Your latest email is from GitHub.")
    assert not is_hindi("Open my email and read the latest message to me.")
    print("ultron fx ok")
    if len(sys.argv) > 1:  # python -m ultron.ultron_voice out.wav "text"
        a, r = synth(
            sys.argv[2] if len(sys.argv) > 2 else "I am Ultron. How can I help, sir?"
        )
        open(sys.argv[1], "wb").write(wav_bytes(a, r))
        print("wrote", sys.argv[1])
