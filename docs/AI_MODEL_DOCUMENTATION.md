# Ecoserve AI Service — Food Classifier Documentation

## Overview

The Ecoserve AI Service is a **FastAPI-based microservice** that performs **food image classification** using a fine-tuned **EfficientNet-B0** convolutional neural network. It recognizes **20 Indian food classes** with approximately **79.3% test accuracy**.

> **Purpose**: Auto-label food donations by identifying the dish type from a photo.
> **Scope**: Food classification only — freshness scoring is handled separately by the backend's rule-based service.

---

## Model Specification

| Attribute | Value |
|-----------|-------|
| **Architecture** | EfficientNet-B0 (Compound Scaling CNN) |
| **Training Approach** | Transfer Learning (ImageNet pre-trained → fine-tuned on custom dataset) |
| **Framework** | PyTorch |
| **Model Size** | ~16 MB (`best_food_classifier_v2.pth`) |
| **Input Resolution** | 224 × 224 pixels (RGB) |
| **Number of Classes** | 20 |
| **Test Accuracy** | ~79.3% |
| **Confidence Threshold (τ)** | 0.70 |
| **Model Version** | v2 |

### Supported Food Classes

```json
[
  "Aloo_matar", "Besan_cheela", "Biryani", "Chapathi", "Chole_bature",
  "Dahl", "Dhokla", "Dosa", "Gulab_jamun", "Idli",
  "Jalebi", "Kadai_paneer", "Naan", "Paani_puri", "Pakoda",
  "Pav_bhaji", "Poha", "Rolls", "Samosa", "Vada_pav"
]
```

---

## Inference Algorithm (Step-by-Step)

### Pipeline Flow

```
┌─────────────┐    ┌──────────────┐    ┌────────────────┐    ┌─────────────┐    ┌──────────────────┐    ┌────────────┐
│   INPUT     │───▶│  QUALITY     │───▶│  PREPROCESSING │───▶│  FORWARD    │───▶│  SOFTMAX +      │───▶│  THRESHOLD │
│   IMAGE     │    │  CHECK       │    │  (224×224)     │    │  PASS       │    │  TOP-5          │    │  (τ=0.70)  │
└─────────────┘    └──────────────┘    └────────────────┘    └─────────────┘    └──────────────────┘    └────────────┘
                                                                                                              │
                                                                                                              ▼
                                                                                                    ┌─────────────────────┐
                                                                                                    │  OUTPUT JSON        │
                                                                                                    │  (class, confidence,│
                                                                                                    │   uncertain, top-5) │
                                                                                                    └─────────────────────┘
```

### Detailed Steps

#### 1️⃣ Quality Check (`src/quality_check.py`)
Validates the input image before model inference:
- **Format**: JPEG, PNG, WebP only
- **Minimum dimensions**: 100 × 100 pixels
- **Brightness**: Not too dark / not over-exposed
- **Integrity**: Not corrupted, readable by PIL
- **Failure**: Returns HTTP 400 with descriptive error

#### 2️⃣ Preprocessing (`src/preprocessing.py`)
Standard ImageNet preprocessing pipeline:
```python
transforms.Compose([
    Resize(256)              # Shorter edge → 256px
    CenterCrop(224)          # Center crop to 224×224
    ToTensor()               # [0, 255] → [0, 1] tensor
    Normalize(               # ImageNet statistics
        mean=[0.485, 0.456, 0.406],
        std=[0.229, 0.224, 0.225]
    )
])
```
Output shape: `[1, 3, 224, 224]` (batch=1, channels=3, height=224, width=224)

#### 3️⃣ Forward Pass (`src/model.py` → `FoodClassifier`)
```python
# EfficientNet-B0 backbone (pre-trained on ImageNet)
backbone = models.efficientnet_b0(weights=EfficientNet_B0_Weights.DEFAULT)

# Custom classification head (replaces original 1000-class head)
backbone.classifier = nn.Sequential(
    nn.Dropout(p=0.3, inplace=True),
    nn.Linear(in_features=1280, out_features=20)  # 20 food classes
)
```
- Model loaded once at startup (FastAPI lifespan)
- Runs in `eval()` mode (no dropout/batchnorm updates)
- Device: CUDA → MPS → CPU (auto-detected)

#### 4️⃣ Softmax + Top-K (`src/predict.py`)
```python
with torch.no_grad():
    logits = model(input_tensor)           # [1, 20] raw scores
    probs = torch.softmax(logits, dim=1)   # [1, 20] probabilities (sum=1)

top_probs, top_indices = torch.topk(probs, k=5)
```

#### 5️⃣ Confidence Thresholding (τ = 0.70)
```python
top_prob = top_probs[0].item()
top_class = class_names[top_indices[0]]

if top_prob >= 0.70:
    food_class = top_class
    uncertain = False
else:
    food_class = "Unknown"
    uncertain = True
```

---

## API Endpoints

### Base URL
```
http://localhost:8000   # Development
https://ai-service.yourdomain.com  # Production
```

### Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/health` | GET | Health check + model load status |
| `/predict` | POST | Upload image file (multipart/form-data) |
| `/predict-url` | POST | Provide hosted image URL (JSON) |

---

### GET `/health`

**Response**:
```json
{
  "status": "healthy",
  "model_loaded": true,
  "model_version": "v2"
}
```

---

### POST `/predict`

**Request**: `multipart/form-data`
- Field: `image` (file) — JPEG/PNG/WEBP, ≥100×100px, max ~8MB

**Success Response** (200):
```json
{
  "success": true,
  "model_version": "v2",
  "food_class": "Dosa",
  "predicted_class_raw": "Dosa",
  "confidence": 0.9609,
  "uncertain": false,
  "top_predictions": [
    { "class": "Dosa", "probability": 0.9609 },
    { "class": "Pav_bhaji", "probability": 0.0180 },
    { "class": "Idli", "probability": 0.0065 },
    { "class": "Vada_pav", "probability": 0.0042 },
    { "class": "Chapathi", "probability": 0.0031 }
  ]
}
```

**Low Confidence Response** (200, but `uncertain=true`):
```json
{
  "success": true,
  "model_version": "v2",
  "food_class": "Unknown",
  "predicted_class_raw": "Samosa",
  "confidence": 0.42,
  "uncertain": true,
  "top_predictions": [...]
}
```

**Error Response** (400):
```json
{
  "success": false,
  "error": "Image quality insufficient: Image too dark (mean brightness: 12.3)"
}
```

---

### POST `/predict-url`

**Request**: `application/json`
```json
{ "imageUrl": "https://ik.imagekit.io/.../donation_photo.jpg" }
```

**Constraints**:
- Max file size: 8 MB
- Timeout: 10 seconds
- Same validation/pipeline as `/predict`

**Response**: Identical to `/predict`

---

## Configuration

### `config.yaml`
```yaml
model:
  name: "efficientnet_b0"
  num_classes: 20
  dropout_rate: 0.3
  checkpoint_path: "models/best_food_classifier_v2.pth"

inference:
  image_size: 224
  confidence_threshold: 0.70
  top_k: 5
  device: "auto"  # cuda / mps / cpu / auto

quality_check:
  min_dimension: 100
  max_dimension: 4096
  brightness_min: 20
  brightness_max: 235
  allowed_formats: ["JPEG", "PNG", "WEBP"]

api:
  host: "0.0.0.0"
  port: 8000
  max_file_size_mb: 8
  fetch_timeout_seconds: 10
```

### `models/model_metadata_v2.json`
```json
{
  "model_version": "v2",
  "model_name": "efficientnet_b0",
  "num_classes": 20,
  "class_names": [...],
  "image_size": 224,
  "normalization": {
    "mean": [0.485, 0.456, 0.406],
    "std": [0.229, 0.224, 0.225]
  },
  "confidence_threshold": 0.70
}
```

---

## Running the Service

### Local Development
```bash
cd ai-service
python -m venv .venv
# Windows:
.venv\Scripts\activate
# Linux/macOS:
source .venv/bin/activate

pip install -r requirements.txt
uvicorn api.main:app --reload --port 8000
```

### Docker
```bash
cd ai-service
docker build -t ecoserve-ai-service .
docker run -p 8000:8000 ecoserve-ai-service
```

### Test with Sample Image
```bash
python -m src.predict --image test_image.jpg --model v2 --json
```

---

## Integration with Backend

The Ecoserve backend calls this service **server-to-server** when a donation is created:

```typescript
// backend/src/services/foodClassifier.ts
async function classifyFoodImage(imageUrl: string): Promise<FoodClassificationResult> {
  const response = await fetch(`${process.env.AI_SERVICE_URL}/predict-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageUrl })
  });
  return response.json();
}
```

> **Note**: No browser CORS needed — communication is backend → AI service only.

---

## Model Training (Reference)

The v2 model was trained in a separate repository (`ECOSERVE_Food_AI`):

| Detail | Value |
|--------|-------|
| Dataset | Custom Indian food dataset (~20 classes) |
| Train/Val/Test Split | 70/15/15 |
| Augmentation | Random crop, horizontal flip, color jitter, rotation |
| Optimizer | AdamW (lr=3e-4, weight_decay=1e-4) |
| Scheduler | Cosine Annealing |
| Epochs | ~30 (early stopping) |
| Best Val Accuracy | ~82% |
| Test Accuracy | ~79.3% |

Training config: `models/training_config_v2.yaml`

---

## Known Limitations & Gaps

| Limitation | Status |
|------------|--------|
| **Freshness scoring** | Out of scope — backend uses rule-based `scoreDonation()` |
| **Class coverage** | Only 20 Indian dishes; unknown foods return `"Unknown"` |
| **Confidence calibration** | Threshold 0.70 is heuristic; not probabilistically calibrated |
| **Multi-food images** | Single-label classification; dominant food wins |
| **Non-Indian cuisine** | Will likely return `"Unknown"` or misclassify |

See `docs/ai-food-classifier.md` for detailed gap analysis.

---

## Testing

```bash
cd ai-service
pytest                    # Full test suite
pytest tests/test_api.py  # API endpoint tests
pytest tests/test_model.py # Model loading/forward tests
pytest tests/test_quality_check.py # Quality validation tests
```

---

## File Structure

```
ai-service/
├── api/
│   └── main.py              # FastAPI app (lifespan, /health, /predict, /predict-url)
├── src/
│   ├── config.py            # YAML config loader
│   ├── model.py             # FoodClassifier (EfficientNet-B0/B2, MobileNetV3)
│   ├── preprocessing.py     # Image transforms (resize, crop, normalize)
│   ├── quality_check.py     # Image validation (format, size, brightness)
│   ├── predict.py           # Inference pipeline + CLI + Grad-CAM
│   └── gradcam.py           # Explainability heatmaps (optional)
├── models/
│   ├── best_food_classifier_v2.pth   # Trained weights (16 MB)
│   ├── class_names_v2.json           # 20-class label mapping
│   ├── model_metadata_v2.json        # Version, mean/std, threshold
│   └── training_config_v2.yaml       # Training hyperparameters
├── tests/                     # Pytest suite
├── config.yaml                # Runtime configuration
├── requirements.txt           # Python dependencies
└── test_image.jpg             # Smoke test sample
```

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| v2 | 2025 | EfficientNet-B0, 20 classes, 79.3% accuracy, `/predict-url` added |
| v1 | 2024 | Initial prototype (different architecture, fewer classes) |

---

## Contact / Maintainers

- **Repository**: `ecoserve/ai-service`
- **Model Source**: `ECOSERVE_Food_AI` (friend's standalone repo)
- **Issues**: Report via Ecoserve main repo issue tracker

---

*Document generated for Ecoserve AI Service v2 — Food Classification Microservice*