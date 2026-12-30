import io
import time
from unittest.mock import MagicMock, patch
import numpy as np
import pytest
import soundfile as sf

import joblib
joblib.load = MagicMock(return_value=MagicMock())

from fastapi.testclient import TestClient
from server import app, adapter

client = TestClient(app)


def make_wav_bytes(duration: float = 3.0, sr: int = 22050, channels: int = 1, freq: float = 440.0) -> bytes:
    """Tạo file WAV chuẩn trong bộ nhớ RAM để kiểm thử."""
    t = np.linspace(0, duration, int(sr * duration), endpoint=False)
    wave = 0.5 * np.sin(2 * np.pi * freq * t).astype(np.float32)
    if channels == 2:
        wave = np.column_stack([wave, wave * 0.8])
    buf = io.BytesIO()
    sf.write(buf, wave, sr, format="WAV")
    return buf.getvalue()


@pytest.fixture
def mock_ready_adapter():
    mock_output = {
        "predicted_genre": "rock",
        "confidence": 0.65,
        "results": [
            {"genre": "metal", "confidence": 0.25},
            {"genre": "rock", "confidence": 0.65},
            {"genre": "blues", "confidence": 0.10},
        ],
    }
    with patch.object(adapter, "is_ready", return_value=True), \
         patch.object(adapter, "predict", return_value=mock_output) as mock_pred:
        yield mock_pred


def test_qa_01_automation_api_health():
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert isinstance(body["model_ready"], bool)


def test_qa_02_automation_api_predict_genre(mock_ready_adapter):
    wav_bytes = make_wav_bytes(duration=3.0, sr=22050)
    res = client.post(
        "/api/predict",
        files={"file": ("sample.wav", wav_bytes, "audio/wav")},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["predicted_genre"] == "rock"
    assert body["confidence"] == 65.0
    assert "results" in body


def test_qa_03_automation_system_stereo_resampling(mock_ready_adapter):
    stereo_wav = make_wav_bytes(duration=1.0, sr=44100, channels=2)
    res = client.post(
        "/api/predict",
        files={"file": ("stereo_44k.wav", stereo_wav, "audio/wav")},
    )
    assert res.status_code == 200
    called_wav, called_sr = mock_ready_adapter.call_args[0]
    assert called_wav.ndim == 1
    assert called_sr == 22050
    assert abs(len(called_wav) - 22050) <= 5


def test_qa_04_ai_ranking_order(mock_ready_adapter):
    wav_bytes = make_wav_bytes()
    res = client.post(
        "/api/predict",
        files={"file": ("query.wav", wav_bytes, "audio/wav")},
    )
    scores = [item["confidence"] for item in res.json()["results"]]
    assert scores == sorted(scores, reverse=True)


def test_qa_05_ai_latency_sla(mock_ready_adapter):
    wav_bytes = make_wav_bytes(duration=3.0)
    t0 = time.perf_counter()
    res = client.post(
        "/api/predict",
        files={"file": ("query.wav", wav_bytes, "audio/wav")},
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert res.status_code == 200
    assert "latency_ms" in res.json()
    assert elapsed_ms < 2000


def test_qa_06_mock_model_unavailable_503():
    with patch.object(adapter, "is_ready", return_value=False):
        res = client.post(
            "/api/predict",
            files={"file": ("query.wav", b"dummy", "audio/wav")},
        )
    assert res.status_code == 503


def test_qa_07_mock_missing_required_file():
    res = client.post("/api/predict")
    assert res.status_code == 422


def test_sec_01_file_header_spoofing(mock_ready_adapter):
    fake_header = b"NOT_A_REAL_AUDIO_HEADER_1234567890"
    res = client.post(
        "/api/predict",
        files={"file": ("spoofed.wav", fake_header, "audio/wav")},
    )
    assert res.status_code == 400
    assert "Không đọc được file âm thanh" in res.json()["detail"]


def test_sec_02_zero_byte_empty_file(mock_ready_adapter):
    res = client.post(
        "/api/predict",
        files={"file": ("empty.wav", b"", "audio/wav")},
    )
    assert res.status_code == 400


def test_sec_03_score_boundary_tampering():
    wav_bytes = make_wav_bytes()
    tampered_out = {
        "predicted_genre": "jazz",
        "confidence": 1.2,
        "results": [
            {"genre": "jazz", "confidence": 1.2},
            {"genre": "pop", "confidence": -0.1},
        ],
    }
    with patch.object(adapter, "is_ready", return_value=True), \
         patch.object(adapter, "predict", return_value=tampered_out):
        res = client.post(
            "/api/predict",
            files={"file": ("query.wav", wav_bytes, "audio/wav")},
        )
    assert res.status_code == 200
    for item in res.json()["results"]:
        assert 0.0 <= item["confidence"] <= 100.0


def test_sec_04_unauthorized_http_methods():
    assert client.delete("/api/predict").status_code == 405
    assert client.put("/api/health").status_code == 405


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
