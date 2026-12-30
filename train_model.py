import pandas as pd
import numpy as np
from sklearn.model_selection import GroupShuffleSplit
from sklearn.preprocessing import StandardScaler, LabelEncoder
from sklearn.ensemble import RandomForestClassifier
import joblib
from pathlib import Path

DATA_PATH = r'C:\abcxyz123\btl\CD\Melody_AI\data\features_3_sec.csv'
print(f"Đang tải dữ liệu từ {DATA_PATH}...")
df = pd.read_csv(DATA_PATH)

# Tạo track_id từ filename để chia tập train/test không bị rò rỉ dữ liệu (Data Leakage)
df['track_id'] = df['filename'].apply(lambda x: '.'.join(x.split('.')[:2]))

feature_cols = [c for c in df.columns if c not in ('filename', 'length', 'label', 'track_id')]
X = df[feature_cols]
y = df['label']
groups = df['track_id']

# Mã hóa nhãn thể loại nhạc (10 thể loại)
le = LabelEncoder()
y_encoded = le.fit_transform(y)

# Chia tập Train/Test theo bài hát (Group Split) trước khi scale để tránh data leakage
gss = GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=42)
train_idx, test_idx = next(gss.split(X, y_encoded, groups))

X_train, X_test = X.iloc[train_idx], X.iloc[test_idx]
y_train, y_test = y_encoded[train_idx], y_encoded[test_idx]

# Chuẩn hóa đặc trưng (chỉ fit trên tập Train)
scaler = StandardScaler()
X_train_scaled = scaler.fit_transform(X_train)
X_test_scaled = scaler.transform(X_test)

print(f"Đang huấn luyện mô hình trên {len(X_train)} mẫu...")
clf = RandomForestClassifier(n_estimators=200, random_state=42)
clf.fit(X_train_scaled, y_train)

acc = clf.score(X_test_scaled, y_test)
print(f"Độ chính xác trên tập Test: {acc * 100:.2f}%")
print("Danh sách thể loại:", list(le.classes_))

# Lưu mô hình, scaler và encoder vào thư mục model/
Path("model").mkdir(exist_ok=True)
joblib.dump(clf, 'model/music_classifier.pkl')
joblib.dump(scaler, 'model/scaler.pkl')
joblib.dump(le, 'model/label_encoder.pkl')

print("Huấn luyện và lưu trữ hoàn tất trong thư mục model/!")
