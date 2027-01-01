"""The shared PC/phone voice is clean by default.

The old metallic chain (comb resonance + late echo + 46 Hz ring modulation)
measurably colours the signal, so it stays available as an opt-in via
ULTRON_FX=1 (or an explicit amount) instead of being applied to every reply.
"""

import builtins

import numpy as np
import pytest

from ultron import ultron_voice

SR = 24000


def _tone(seconds: float = 0.5, hz: int = 220) -> np.ndarray:
    t = np.arange(int(SR * seconds)) / SR
    return (0.5 * np.sin(2 * np.pi * hz * t)).astype(np.float32)


def test_default_voice_processing_is_clean(monkeypatch):
    monkeypatch.delenv("ULTRON_FX", raising=False)
    x = _tone()
    y = ultron_voice.fx(x, SR)
    assert y.dtype == np.float32
    assert y.shape == x.shape
    assert np.array_equal(y, x)


def test_explicit_zero_is_clean_even_when_legacy_env_is_set(monkeypatch):
    monkeypatch.setenv("ULTRON_FX", "1")
    x = _tone()
    assert np.array_equal(ultron_voice.fx(x, SR, 0), x)


def test_stereo_is_mixed_down_cleanly(monkeypatch):
    monkeypatch.delenv("ULTRON_FX", raising=False)
    left = _tone(hz=220)
    right = _tone(hz=440)
    stereo = np.stack([left, right], axis=1)
    clean = ultron_voice.fx(stereo, SR)
    assert clean.ndim == 1
    assert clean.shape == left.shape
    assert np.allclose(clean, (left + right) / 2)


def test_clean_path_does_not_import_scipy(monkeypatch):
    monkeypatch.delenv("ULTRON_FX", raising=False)
    real_import = builtins.__import__

    def guarded(name, *args, **kwargs):
        if name == "scipy" or name.startswith("scipy."):
            raise AssertionError("clean voice path imported scipy")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", guarded)
    x = _tone(0.05)
    assert np.array_equal(ultron_voice.fx(x, SR), x)


def test_legacy_effect_is_opt_in_via_env_and_keeps_headroom(monkeypatch):
    pytest.importorskip("scipy.signal")
    monkeypatch.delenv("ULTRON_FX", raising=False)
    x = _tone()
    clean = ultron_voice.fx(x, SR)
    monkeypatch.setenv("ULTRON_FX", "1")
    metal = ultron_voice.fx(x, SR)
    assert metal.shape == x.shape
    assert np.max(np.abs(metal)) <= 0.91
    assert not np.allclose(metal, clean)


def test_legacy_effect_measurably_colours_a_pure_tone():
    """Objective evidence for keeping the old effect off by default."""
    pytest.importorskip("scipy.signal")
    x = _tone()  # 0.5 s, so 220/174/266 Hz land on exact FFT bins (2 Hz spacing)
    clean = ultron_voice.fx(x, SR, 0)
    metal = ultron_voice.fx(x, SR, 1)

    corr = float(np.dot(x, metal) / (np.linalg.norm(x) * np.linalg.norm(metal)))
    # The effect keeps the dry voice, so correlation stays high, but it is measurably coloured.
    assert corr < 0.998

    clean_fft = np.abs(np.fft.rfft(clean))
    metal_fft = np.abs(np.fft.rfft(metal))
    # Ring modulation at 46 Hz around 220 Hz adds 174 Hz and 266 Hz sidebands.
    side_clean = max(clean_fft[87], clean_fft[133])
    side_metal = max(metal_fft[87], metal_fft[133])
    assert side_clean < 0.001 * clean_fft[110]
    assert side_metal > 0.005 * metal_fft[110]
