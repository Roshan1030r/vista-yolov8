/**
 * Real-time in-browser YOLOv8 Helmet Detection Engine powered by onnxruntime-web.
 * Executes the actual 100-epoch trained YOLOv8 weights (hemletYoloV8_100epochs.onnx)
 * exported directly from hemletYoloV8_100epochs.pt:
 *   - Input:  images  [1, 3, 640, 640] float32 RGB letterboxed (pad 114/255)
 *   - Output: output0 [1, 7, 8400] float32 [cx, cy, w, h, head, helmet, person]
 *
 * Classes:
 *   - 0: head   -> No Helmet Detected (Red #EF4444)
 *   - 1: helmet -> Helmet Detected (Green #10B981)
 *   - 2: person -> ignored (head/helmet focus)
 *   - Borderline confidence [UNCERTAIN_FLOOR, confThreshold) -> Uncertain (Yellow #F59E0B)
 *
 * ZERO hardcoded, random, or simulated detection results. Zero external API keys needed.
 */

const MODEL_URL = '/models/hemletYoloV8_100epochs.onnx';
const ORT_WASM_PATHS = '/ort/';
const INPUT_SIZE = 640;
const NMS_IOU_THRESHOLD = 0.45;
const UNCERTAIN_FLOOR = 0.24;
const MIN_BOX_SIDE_NORM = 0.025; // Filter tiny UI/taskbar icon noise

let _ortModule = null;
let _session = null;
let _initPromise = null;
let _initError = '';
let _loadingStatus = 'idle'; // idle | loading | ready | error
let _preprocessCanvas = null;
let _preprocessCtx = null;

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function boxIou(a, b) {
  const ix1 = Math.max(a.x1, b.x1);
  const iy1 = Math.max(a.y1, b.y1);
  const ix2 = Math.min(a.x2, b.x2);
  const iy2 = Math.min(a.y2, b.y2);
  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const areaA = Math.max(1e-6, (a.x2 - a.x1) * (a.y2 - a.y1));
  const areaB = Math.max(1e-6, (b.x2 - b.x1) * (b.y2 - b.y1));
  return inter / (areaA + areaB - inter);
}

export function getYolov8EngineState() {
  return {
    status: _loadingStatus,
    ready: Boolean(_session),
    error: _initError,
    modelUrl: MODEL_URL,
  };
}

export async function ensureYolov8Ready() {
  if (_session) {
    return { ready: true, error: '' };
  }
  if (_initPromise) {
    return _initPromise;
  }

  _loadingStatus = 'loading';
  _initPromise = (async () => {
    try {
      const ort = await import('onnxruntime-web/wasm');
      _ortModule = ort;

      // Single-threaded SIMD WASM runs reliably on all browsers without COOP/COEP headers
      ort.env.wasm.wasmPaths = ORT_WASM_PATHS;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.simd = true;
      ort.env.logLevel = 'error';

      _session = await ort.InferenceSession.create(MODEL_URL, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });

      _loadingStatus = 'ready';
      _initError = '';
      return { ready: true, error: '' };
    } catch (err) {
      _initError =
        err?.message || 'Failed to load YOLOv8 ONNX helmet detection model.';
      _loadingStatus = 'error';
      _session = null;
      _initPromise = null;
      return { ready: false, error: _initError };
    }
  })();

  return _initPromise;
}

/**
 * Letterbox source canvas into a 640x640 RGB float32 CHW tensor normalized to [0, 1].
 */
function preprocessLetterbox(sourceCanvas) {
  const srcW = Math.max(1, sourceCanvas.width);
  const srcH = Math.max(1, sourceCanvas.height);

  if (!_preprocessCanvas) {
    _preprocessCanvas = document.createElement('canvas');
    _preprocessCanvas.width = INPUT_SIZE;
    _preprocessCanvas.height = INPUT_SIZE;
    _preprocessCtx = _preprocessCanvas.getContext('2d', {
      willReadFrequently: true,
    });
  }

  const ratio = Math.min(INPUT_SIZE / srcW, INPUT_SIZE / srcH);
  const newW = Math.round(srcW * ratio);
  const newH = Math.round(srcH * ratio);
  const padX = Math.floor((INPUT_SIZE - newW) / 2);
  const padY = Math.floor((INPUT_SIZE - newH) / 2);

  _preprocessCtx.fillStyle = 'rgb(114, 114, 114)';
  _preprocessCtx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  _preprocessCtx.drawImage(sourceCanvas, 0, 0, srcW, srcH, padX, padY, newW, newH);

  const imgData = _preprocessCtx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const planeSize = INPUT_SIZE * INPUT_SIZE;
  const floatData = new Float32Array(3 * planeSize);
  const inv255 = 1 / 255;

  for (let i = 0; i < planeSize; i += 1) {
    const px = i * 4;
    floatData[i] = imgData[px] * inv255; // R
    floatData[planeSize + i] = imgData[px + 1] * inv255; // G
    floatData[2 * planeSize + i] = imgData[px + 2] * inv255; // B
  }

  return {
    tensor: new _ortModule.Tensor('float32', floatData, [1, 3, INPUT_SIZE, INPUT_SIZE]),
    srcW,
    srcH,
    ratio,
    padX,
    padY,
  };
}

function applyNms(candidates, iouThreshold = NMS_IOU_THRESHOLD) {
  candidates.sort((a, b) => b.confidence - a.confidence);
  const kept = [];
  for (const cand of candidates) {
    if (!kept.some((existing) => boxIou(cand, existing) > iouThreshold)) {
      kept.push(cand);
    }
  }
  return kept;
}

/**
 * Decodes YOLOv8 [1, 7, 8400] output tensor into normalized [0, 1] bounding boxes.
 * Classes: 0=head (No Helmet), 1=helmet (Helmet), 2=person (skipped).
 */
function decodeYolov8Output(outputTensor, meta, confThreshold) {
  const data = outputTensor.data;
  const dims = outputTensor.dims; // [1, 7, 8400]
  const numChannels = dims[1] || 7;
  const numAnchors = dims[2] || 8400;
  const minAccept = Math.min(UNCERTAIN_FLOOR, confThreshold);
  const candidates = [];

  for (let i = 0; i < numAnchors; i += 1) {
    const headScore = data[4 * numAnchors + i];
    const helmetScore = data[5 * numAnchors + i];
    // Class 2 (person) at index 6 is intentionally skipped for crisp head/helmet boxes
    const clsId = helmetScore >= headScore ? 1 : 0;
    const score = clsId === 1 ? helmetScore : headScore;
    if (score < minAccept || numChannels < 6) continue;

    const cx = data[i];
    const cy = data[numAnchors + i];
    const bw = data[2 * numAnchors + i];
    const bh = data[3 * numAnchors + i];

    const x1Px = (cx - bw / 2 - meta.padX) / meta.ratio;
    const y1Px = (cy - bh / 2 - meta.padY) / meta.ratio;
    const x2Px = (cx + bw / 2 - meta.padX) / meta.ratio;
    const y2Px = (cy + bh / 2 - meta.padY) / meta.ratio;

    const x1 = clamp01(x1Px / meta.srcW);
    const y1 = clamp01(y1Px / meta.srcH);
    const x2 = clamp01(x2Px / meta.srcW);
    const y2 = clamp01(y2Px / meta.srcH);

    if (x2 - x1 < MIN_BOX_SIDE_NORM || y2 - y1 < MIN_BOX_SIDE_NORM) continue;

    const isUncertain = score < confThreshold;
    const isViolation = !isUncertain && clsId === 0;
    const status = isUncertain ? 'uncertain' : clsId === 1 ? 'helmet' : 'no_helmet';
    const label = isUncertain
      ? 'Uncertain'
      : clsId === 1
        ? 'Helmet Detected'
        : 'No Helmet Detected';

    candidates.push({
      x1: Math.round(x1 * 10000) / 10000,
      y1: Math.round(y1 * 10000) / 10000,
      x2: Math.round(x2 * 10000) / 10000,
      y2: Math.round(y2 * 10000) / 10000,
      status,
      label,
      raw_class: clsId === 1 ? 'helmet' : 'head',
      is_violation: isViolation,
      is_uncertain: isUncertain,
      confidence: Math.round(score * 10000) / 10000,
      confidence_pct: Math.round(score * 1000) / 10,
      reason: isUncertain
        ? `Borderline YOLOv8 ${clsId === 1 ? 'helmet' : 'head'} score`
        : clsId === 1
          ? 'YOLOv8 safety helmet detected'
          : 'YOLOv8 bare head (no helmet) detected',
    });
  }

  return applyNms(candidates, NMS_IOU_THRESHOLD);
}

class Yolov8CameraTracker {
  constructor(iouThreshold = 0.25, maxMissedSeconds = 2.5) {
    this.iouThreshold = iouThreshold;
    this.maxMissedSeconds = maxMissedSeconds;
    this.nextId = 1;
    this.tracks = new Map();
    this.recentViolationZones = [];
  }

  _pruneStale(nowSec) {
    for (const [tid, track] of this.tracks.entries()) {
      if (nowSec - track.lastSeen > this.maxMissedSeconds) {
        this.tracks.delete(tid);
      }
    }
  }

  _matchTrack(box, excluded) {
    let bestTid = null;
    let bestIou = 0;

    for (const [tid, track] of this.tracks.entries()) {
      if (excluded.has(tid)) continue;
      const iou = boxIou(box, track.box);
      if (iou >= this.iouThreshold && iou > bestIou) {
        bestIou = iou;
        bestTid = tid;
      }
    }

    if (!bestTid) {
      const cx = (box.x1 + box.x2) / 2;
      const cy = (box.y1 + box.y2) / 2;
      let bestDist = 0.18;
      for (const [tid, track] of this.tracks.entries()) {
        if (excluded.has(tid)) continue;
        const tcx = (track.box.x1 + track.box.x2) / 2;
        const tcy = (track.box.y1 + track.box.y2) / 2;
        const dist = Math.hypot(cx - tcx, cy - tcy);
        if (dist < bestDist) {
          bestDist = dist;
          bestTid = tid;
        }
      }
    }

    return bestTid;
  }

  update(rawDetections, nowSec, cooldownSeconds) {
    this._pruneStale(nowSec);
    this.recentViolationZones = this.recentViolationZones.filter(
      (z) => nowSec - z.ts < cooldownSeconds
    );

    const matched = new Set();
    const newEventTracks = [];

    const trackedDetections = rawDetections.map((det) => {
      const box = { x1: det.x1, y1: det.y1, x2: det.x2, y2: det.y2 };
      let tid = this._matchTrack(box, matched);

      if (!tid) {
        tid = `TRK-${this.nextId}`;
        this.nextId += 1;
        this.tracks.set(tid, {
          box,
          lastSeen: nowSec,
          consecutiveViolation: det.is_violation ? 1 : 0,
          lastViolationLogged: 0,
          countedAsPerson: false,
          countedState: null,
        });
      } else {
        const track = this.tracks.get(tid);
        track.box = box;
        track.lastSeen = nowSec;
        track.consecutiveViolation = det.is_violation
          ? (track.consecutiveViolation || 0) + 1
          : 0;
      }

      matched.add(tid);
      const track = this.tracks.get(tid);
      const out = {
        ...det,
        track_id: tid,
        consecutive_violation: track.consecutiveViolation,
      };

      if (!out.is_uncertain) {
        const stateLabel = out.is_violation ? 'no_helmet' : 'helmet';
        if (
          !track.countedAsPerson ||
          (track.countedState !== stateLabel && stateLabel === 'no_helmet')
        ) {
          track.countedAsPerson = true;
          track.countedState = stateLabel;
          newEventTracks.push(out);
        }
      }

      return out;
    });

    return { trackedDetections, newEventTracks };
  }

  canTriggerViolation(tid, box, nowSec, cooldownSeconds) {
    const track = this.tracks.get(tid);
    if (!track) return false;
    if (nowSec - track.lastViolationLogged < cooldownSeconds) return false;
    const cx = (box.x1 + box.x2) / 2;
    const cy = (box.y1 + box.y2) / 2;
    for (const prev of this.recentViolationZones) {
      if (nowSec - prev.ts >= cooldownSeconds) continue;
      const pcx = (prev.box.x1 + prev.box.x2) / 2;
      const pcy = (prev.box.y1 + prev.box.y2) / 2;
      if (boxIou(box, prev.box) > 0.28 || Math.hypot(cx - pcx, cy - pcy) < 0.2) {
        return false;
      }
    }
    return true;
  }

  markViolationLogged(tid, box, nowSec) {
    const track = this.tracks.get(tid);
    if (track) track.lastViolationLogged = nowSec;
    this.recentViolationZones.push({ ts: nowSec, box });
  }
}

const _cameraTrackers = new Map();

function getTracker(cameraKey) {
  let tracker = _cameraTrackers.get(cameraKey);
  if (!tracker) {
    tracker = new Yolov8CameraTracker();
    _cameraTrackers.set(cameraKey, tracker);
  }
  return tracker;
}

export function resetYolov8Trackers() {
  _cameraTrackers.clear();
}

async function resolveCanvasFromPayload(payload) {
  if (
    payload?.source_canvas &&
    payload.source_canvas.width > 0 &&
    payload.source_canvas.height > 0
  ) {
    return payload.source_canvas;
  }
  const dataUrl = String(payload?.image_base64 || '');
  if (!dataUrl) throw new Error('No camera frame available for YOLOv8 detection.');
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('Invalid or unreadable camera frame.'));
    img.src = dataUrl;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width || 640;
  canvas.height = img.naturalHeight || img.height || 480;
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function renderAnnotatedJpegBlob(sourceCanvas, detections, bannerText, quality = 0.92) {
  const w = Math.max(1, sourceCanvas.width);
  const h = Math.max(1, sourceCanvas.height);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const ctx = outCanvas.getContext('2d');
  ctx.drawImage(sourceCanvas, 0, 0, w, h);

  detections.forEach((det) => {
    const x1 = det.x1 * w;
    const y1 = det.y1 * h;
    const bw = Math.max(8, (det.x2 - det.x1) * w);
    const bh = Math.max(8, (det.y2 - det.y1) * h);
    const isUncertain = Boolean(det.is_uncertain) || det.status === 'uncertain';
    const isVio = !isUncertain && Boolean(det.is_violation);

    const color = isUncertain ? '#F59E0B' : isVio ? '#EF4444' : '#10B981';
    const tint = isUncertain
      ? 'rgba(245, 158, 11, 0.14)'
      : isVio
        ? 'rgba(239, 68, 68, 0.12)'
        : 'rgba(16, 185, 129, 0.10)';

    ctx.fillStyle = tint;
    ctx.fillRect(x1, y1, bw, bh);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2.5, Math.round(w / 240));
    ctx.strokeRect(x1, y1, bw, bh);

    const fontPx = Math.max(12, Math.round(w / 46));
    ctx.font = `700 ${fontPx}px Inter, system-ui, sans-serif`;
    const pct = Number(det.confidence_pct || 0);
    const labelTxt = pct > 0 ? `${det.label} ${pct.toFixed(1)}%` : det.label;
    const metrics = ctx.measureText(labelTxt);
    const padX = 7;
    const pillH = fontPx + 10;
    const pillW = Math.min(w - x1, metrics.width + padX * 2);
    const ty = y1 - pillH >= 28 ? y1 - pillH : Math.min(h - pillH, y1);

    ctx.fillStyle = color;
    ctx.fillRect(x1, ty, pillW, pillH);
    ctx.fillStyle = isUncertain ? '#111827' : '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelTxt, x1 + padX, ty + pillH / 2);
  });

  if (bannerText) {
    ctx.fillStyle = 'rgba(11, 20, 38, 0.85)';
    ctx.fillRect(0, 0, w, 28);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(bannerText, 10, 14);
  }

  return new Promise((resolve, reject) => {
    outCanvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('Failed to encode annotated JPEG frame.'));
        else resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

export async function runYolov8OnnxFrame(payload, settings, userId = 'anon') {
  const readyState = await ensureYolov8Ready();
  if (!readyState.ready || !_session) {
    throw new Error(readyState.error || 'YOLOv8 ONNX model is not ready.');
  }

  const canvas = await resolveCanvasFromPayload(payload);
  const t0 = performance.now();

  const meta = preprocessLetterbox(canvas);
  const inputName = _session.inputNames[0] || 'images';
  const results = await _session.run({ [inputName]: meta.tensor });
  const outputName = _session.outputNames[0] || 'output0';
  const outputTensor = results[outputName];

  const confThreshold = Math.max(
    0.2,
    Math.min(0.95, Number(settings?.confidence_threshold ?? 0.38))
  );
  const rawDetections = decodeYolov8Output(outputTensor, meta, confThreshold);
  const inferenceMs = Math.round((performance.now() - t0) * 10) / 10;

  // Dispose input/output tensors cleanly to keep memory flat across live webcam sessions
  meta.tensor.dispose?.();
  outputTensor.dispose?.();

  const nowSec = Date.now() / 1000;
  const tracker = getTracker(`${userId}:${payload?.camera_id || 'cam_browser_default'}`);
  const cooldownSeconds = Number(settings?.cooldown_seconds ?? 30);
  const { trackedDetections, newEventTracks } = tracker.update(
    rawDetections,
    nowSec,
    cooldownSeconds
  );

  const helmetsNow = trackedDetections.filter((d) => d.status === 'helmet').length;
  const noHelmetsNow = trackedDetections.filter((d) => d.status === 'no_helmet').length;
  const uncertainNow = trackedDetections.filter((d) => d.is_uncertain).length;

  return {
    sourceCanvas: canvas,
    tracker,
    nowSec,
    detections: trackedDetections,
    newEventTracks,
    persons: trackedDetections.length,
    helmets: helmetsNow,
    no_helmets: noHelmetsNow,
    uncertain: uncertainNow,
    inference_ms: inferenceMs,
    active_engine: 'yolov8_onnx',
  };
}
