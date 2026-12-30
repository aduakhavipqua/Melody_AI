from pathlib import Path
import numpy as np
import joblib
import librosa

MODEL_DIR = Path("model")
MODEL_PATH = MODEL_DIR / "music_classifier.pkl"
SCALER_PATH = MODEL_DIR / "scaler.pkl"
ENCODER_PATH = MODEL_DIR / "label_encoder.pkl"

_clf = None
_scaler = None
_le = None


def load():
    global _clf, _scaler, _le
    if not (MODEL_PATH.exists() and SCALER_PATH.exists() and ENCODER_PATH.exists()):
        print("[adapter] Chưa tìm thấy đủ file model trong thư mục model/.")
        return
    try:
        _clf = joblib.load(MODEL_PATH)
        _scaler = joblib.load(SCALER_PATH)
        _le = joblib.load(ENCODER_PATH)
        print("[adapter] Đã nạp mô hình phân loại thể loại nhạc thành công.")
    except Exception as e:
        _clf = None
        print(f"[adapter] Lỗi khi nạp model: {e}")


def is_ready() -> bool:
    return _clf is not None and _scaler is not None and _le is not None


def extract_features(wav: np.ndarray, sr: int) -> np.ndarray:
    """
    Trích xuất đúng 57 đặc trưng âm thanh theo thứ tự cột của features_3_sec.csv.
    """
    # Đảm bảo không có NaN/Inf trước khi trích xuất
    wav = np.nan_to_num(wav, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)

    features = []

    # 1. chroma_stft (mean, var)
    chroma = librosa.feature.chroma_stft(y=wav, sr=sr)
    features.extend([np.mean(chroma), np.var(chroma)])

    # 2. rms (mean, var)
    rms = librosa.feature.rms(y=wav)
    features.extend([np.mean(rms), np.var(rms)])

    # 3. spectral_centroid (mean, var)
    spec_cent = librosa.feature.spectral_centroid(y=wav, sr=sr)
    features.extend([np.mean(spec_cent), np.var(spec_cent)])

    # 4. spectral_bandwidth (mean, var)
    spec_bw = librosa.feature.spectral_bandwidth(y=wav, sr=sr)
    features.extend([np.mean(spec_bw), np.var(spec_bw)])

    # 5. rolloff (mean, var)
    rolloff = librosa.feature.spectral_rolloff(y=wav, sr=sr)
    features.extend([np.mean(rolloff), np.var(rolloff)])

    # 6. zero_crossing_rate (mean, var)
    zcr = librosa.feature.zero_crossing_rate(y=wav)
    features.extend([np.mean(zcr), np.var(zcr)])

    # 7. harmony & perceptr (mean, var)
    harmony, perceptr = librosa.effects.hpss(wav)
    features.extend([np.mean(harmony), np.var(harmony)])
    features.extend([np.mean(perceptr), np.var(perceptr)])

    # 8. tempo
    tempo, _ = librosa.beat.beat_track(y=wav, sr=sr)
    features.append(float(np.atleast_1d(tempo)[0]))

    # 9. mfcc1..mfcc20 (mean, var mỗi hệ số -> 40 cột)
    mfccs = librosa.feature.mfcc(y=wav, sr=sr, n_mfcc=20)
    for i in range(20):
        features.extend([np.mean(mfccs[i]), np.var(mfccs[i])])

    return np.array(features, dtype=np.float32).reshape(1, -1)


def predict(wav: np.ndarray, sr: int) -> dict:
    """
    Dự đoán xác suất thuộc từng thể loại nhạc từ sóng âm đầu vào.
    """
    feats = extract_features(wav, sr)
    feats_scaled = _scaler.transform(feats)

    probs = _clf.predict_proba(feats_scaled)[0]
    classes = _le.classes_

    results = []
    for genre, prob in zip(classes, probs):
        results.append({
            "genre": str(genre),
            "confidence": float(prob),
        })

    results.sort(key=lambda x: x["confidence"], reverse=True)
    return {
        "predicted_genre": results[0]["genre"],
        "confidence": results[0]["confidence"],
        "results": results,
    }
import pandas as pd

def predict_dataframe(df: pd.DataFrame, limit: int = 200) -> dict:
    """Dự đoán thể loại nhạc trực tiếp từ bảng đặc trưng CSV (57 cột âm thanh)."""
    drop_cols = {"filename", "length", "label", "track_id"}
    if hasattr(_scaler, "feature_names_in_"):
        feature_cols = list(_scaler.feature_names_in_)
        missing = [c for c in feature_cols if c not in df.columns]
        if missing:
            raise ValueError(f"Thiếu các cột đặc trưng: {missing[:5]}")
        X = df[feature_cols]
    else:
        X = df[[c for c in df.columns if c not in drop_cols]]

    X_scaled = _scaler.transform(X)
    probs = _clf.predict_proba(X_scaled)
    pred_idx = probs.argmax(axis=1)
    pred_genres = _le.inverse_transform(pred_idx)
    confidences = probs.max(axis=1)

    has_label = "label" in df.columns
    accuracy = None
    if has_label:
        accuracy = round(float((pred_genres == df["label"].astype(str).values).mean() * 100), 2)

    rows = []
    for i in range(min(len(df), limit)):
        item = {
            "row": i,
            "filename": str(df["filename"].iloc[i]) if "filename" in df.columns else f"row_{i}",
            "predicted_genre": str(pred_genres[i]),
            "confidence": round(float(confidences[i] * 100), 2),
        }
        if has_label:
            item["true_label"] = str(df["label"].iloc[i])
        rows.append(item)

    return {
        "total_rows": len(df),
        "accuracy_pct": accuracy,
        "results": rows,
    }
