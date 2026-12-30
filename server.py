"""
MelodyFind AI: server FastAPI phân loại thể loại nhạc.

  GET  /              -> giao diện tĩnh (static/index.html)
  GET  /api/health    -> {"status": "ok", "model_ready": bool}
  POST /api/predict   -> nhận file âm thanh, trả về thể loại dự đoán và xác suất các thể loại

Chạy:  uvicorn server:app --reload --port 8000
"""
import io
import time
from math import gcd
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from scipy.signal import resample_poly

import model_adapter as adapter

ROOT = Path(__file__).parent
TARGET_SR = 22050  # Khớp với sample rate gốc của bộ dữ liệu GTZAN

app = FastAPI(title="Music Genre Classifier AI")
adapter.load()

# Gắn thư mục static để FastAPI phục vụ file HTML, CSS, JS
if (ROOT / "static").exists():
    app.mount("/static", StaticFiles(directory=str(ROOT / "static")), name="static")


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/api/health")
def health():
    return {"status": "ok", "model_ready": adapter.is_ready()}


@app.post("/api/predict")
async def predict(file: UploadFile = File(...)):
    if not adapter.is_ready():
        raise HTTPException(503, "Chưa gắn model đã xuất (xem model_adapter.py).")

    raw = await file.read()
    try:
        wav, sr = sf.read(io.BytesIO(raw), dtype="float32", always_2d=False)
    except Exception:
        raise HTTPException(400, "Không đọc được file âm thanh.")

    if wav.size == 0:
        raise HTTPException(400, "File âm thanh rỗng.")

    if wav.ndim > 1:
        wav = wav.mean(axis=1)

    if sr != TARGET_SR:
        g = gcd(int(sr), TARGET_SR)
        wav = resample_poly(wav, TARGET_SR // g, int(sr) // g).astype(np.float32)

    t0 = time.perf_counter()
    out = adapter.predict(wav, TARGET_SR)
    latency = int((time.perf_counter() - t0) * 1000)

    results = []
    for r in out["results"]:
        conf = float(r["confidence"])
        # Giới hạn biên [0, 100] tránh lỗi điểm số âm hoặc vượt 100%
        pct = round(max(0.0, min(100.0, conf * 100 if conf <= 1 else conf)), 2)
        results.append({
            "genre": r["genre"],
            "confidence": pct,
        })
    results.sort(key=lambda x: x["confidence"], reverse=True)

    return {
        "predicted_genre": results[0]["genre"] if results else None,
        "confidence": results[0]["confidence"] if results else 0.0,
        "results": results,
        "latency_ms": latency,
    }
import pandas as pd

@app.post("/api/predict-csv")
async def predict_csv(file: UploadFile = File(...)):
    if not adapter.is_ready():
        raise HTTPException(503, "Chưa nạp mô hình (kiểm tra thư mục model/).")
    if not (file.filename or "").lower().endswith(".csv"):
        raise HTTPException(400, "Vui lòng tải lên file định dạng .csv.")

    raw = await file.read()
    try:
        df = pd.read_csv(io.BytesIO(raw))
    except Exception:
        raise HTTPException(400, "Không đọc được file CSV.")

    try:
        t0 = time.perf_counter()
        out = adapter.predict_dataframe(df)
        out["latency_ms"] = int((time.perf_counter() - t0) * 1000)
        return out
    except ValueError as e:
        raise HTTPException(400, str(e))
