# VISTA YOLOv8 — Real-Time AI Helmet Detection

Separate YOLOv8 edition of **VISTA (Vision-Based Interaction for Smart Touchless Action)** using the trained 100-epoch helmet detection model from `helmet-detection-yolov8-main`.

## Model Summary
- **Weights (PyTorch / FastAPI):** `backend/models/hemletYoloV8_100epochs.pt`
- **Weights (ONNX / Browser Vercel):** `public/models/hemletYoloV8_100epochs.onnx` (opset 12, input `[1, 3, 640, 640]`, output `[1, 7, 8400]`)
- **Classes:**
  - `0: head` → **No Helmet Detected** (Red `#EF4444`)
  - `1: helmet` → **Helmet Detected** (Green `#10B981`)
  - `2: person` → ignored (focus on head/helmet detections)
  - Borderline confidence `[0.24, threshold)` → **Uncertain** (Yellow `#F59E0B`)
- **Reported Training Metrics (100 epochs):** mAP@50 ~`0.81`, Precision ~`0.90`, Recall ~`0.74`.
- **Zero External Vision API Keys Required:** Runs 100% locally in-browser via `onnxruntime-web` SIMD WASM on Vercel, or via Ultralytics `.pt` on the local FastAPI backend.

## Environment Variables
Create `.env` from `.env.example` (never commit `.env`):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

## Local Development
```bash
npm install
npm run dev
```

Optional local FastAPI backend using `.pt` weights:
```bash
npm run backend
```

## Build & Tests
```bash
npm run build
python -m unittest discover -s backend/tests -v
```
