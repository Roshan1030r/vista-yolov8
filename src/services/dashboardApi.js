import { supabase } from '../lib/supabaseClient';
import { getSupabaseAccessToken, requireSupabase } from './authApi';
import {
  ensureYolov8Ready,
  renderAnnotatedJpegBlob,
  runYolov8OnnxFrame,
} from '../lib/yolov8OnnxEngine';

const STORAGE_BUCKET = 'vista-photos';

const DEFAULT_SETTINGS = {
  detection_mode: 'auto',
  model_path: 'backend/models/hemletYoloV8_100epochs.pt',
  confidence_threshold: 0.38,
  cooldown_seconds: 30,
  confirm_frames: 2,
  notifications_enabled: true,
  sound_alerts_enabled: true,
  helmet_class_names:
    'helmet,hardhat,with_helmet,with helmet,safety_helmet,helmet detected,helmet_detected',
  no_helmet_class_names:
    'no_helmet,no-helmet,without_helmet,without helmet,no_hardhat,no helmet,no helmet detected,no_helmet_detected,head',
};

const isLocalHost =
  typeof window !== 'undefined' &&
  ['localhost', '127.0.0.1'].includes(window.location.hostname);

const rawApiBase = String(import.meta.env.VITE_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

export const AI_BASE = rawApiBase
  ? rawApiBase.endsWith('/api')
    ? rawApiBase
    : `${rawApiBase}/api`
  : isLocalHost
    ? '/api'
    : '';

const _seededUsers = new Set();
const _signedViewCache = new Map();
const _signedDownloadCache = new Map();
const _localRecordingUrlCache = new Map();
let _cachedSettings = { ...DEFAULT_SETTINGS };
let _aiServerReachable = null;

function buildBrowserModelStatus(settings = _cachedSettings) {
  const mode = String(settings?.detection_mode || 'auto');
  const configuredPath = String(
    settings?.model_path || DEFAULT_SETTINGS.model_path
  );

  if (mode === 'yolo_strict') {
    return {
      ready: false,
      status: 'strict_yolo_offline',
      yolo_status: 'offline',
      detection_mode: mode,
      active_engine: 'none',
      configured_path: configuredPath,
      loaded_path: '',
      classes: [],
      error_detail:
        'Strict Local Python YOLOv8 (.pt) Only mode is selected. Run `npm run backend` locally or switch Detection Engine Mode to Auto to run YOLOv8 (100e ONNX) directly in your browser.',
      setup_instructions: [
        'In Settings -> Detection Engine Mode, choose Auto to run the exported hemletYoloV8_100epochs.onnx model directly in Chrome.',
        'Or run the Python FastAPI backend (`npm run backend`) locally to use hemletYoloV8_100epochs.pt / hemletYoloV8_25epochs.pt.',
      ],
    };
  }

  return {
    ready: true,
    status: 'ready',
    yolo_status: 'ready',
    detection_mode: mode,
    active_engine: 'yolov8_onnx',
    configured_path: configuredPath,
    loaded_path: 'hemletYoloV8_100epochs.onnx (In-Browser ONNX Runtime)',
    classes: ['head (No Helmet)', 'helmet (Helmet)', 'person'],
    error_detail: '',
    setup_instructions: [
      'Active Model: Real 100-epoch YOLOv8 helmet detector (hemletYoloV8_100epochs.onnx) running locally in your browser via onnxruntime-web.',
      'Validation metrics from training: mAP@50 ~81%, Precision ~90%, Recall ~74%.',
      'Green = Helmet Detected • Red = No Helmet Detected • Yellow = Uncertain (borderline confidence).',
    ],
  };
}

async function getAuthContext() {
  const client = requireSupabase();
  const { data: sessionData } = await client.auth.getSession();
  const session = sessionData?.session;
  if (!session?.user?.id) {
    const err = new Error('Authentication required. Please log in.');
    err.status = 401;
    throw err;
  }
  return {
    client,
    session,
    user: session.user,
    userId: session.user.id,
    accessToken: session.access_token,
  };
}

async function ensureUserWorkspace(client, userId) {
  if (!userId || _seededUsers.has(userId)) return;

  try {
    const { data: cams } = await client.from('cameras').select('id').limit(1);
    if (Array.isArray(cams) && cams.length === 0) {
      await client.from('cameras').insert({
        user_id: userId,
        name: 'Primary Webcam',
        source_type: 'browser_webcam',
        source_uri: 'default',
        zone: 'Local Workstation',
        is_active: 1,
        status: 'disconnected',
        last_error: '',
      });
    }

    const { data: existingSettings } = await client
      .from('user_settings')
      .select('key');
    const existingKeys = new Set((existingSettings || []).map((r) => r.key));
    const missing = Object.entries(DEFAULT_SETTINGS)
      .filter(([k]) => !existingKeys.has(k))
      .map(([k, v]) => ({
        user_id: userId,
        key: k,
        value: String(v),
      }));

    if (missing.length > 0) {
      await client
        .from('user_settings')
        .upsert(missing, { onConflict: 'user_id,key' });
    }

    _seededUsers.add(userId);
  } catch {
    // Allow retries cleanly if transient Postgres error occurred
  }
}

function formatSettingsFromRows(rows = []) {
  const map = {};
  rows.forEach((r) => {
    if (r?.key in DEFAULT_SETTINGS) {
      map[r.key] = String(r.value ?? DEFAULT_SETTINGS[r.key]);
    }
  });
  return {
    detection_mode: map.detection_mode ?? DEFAULT_SETTINGS.detection_mode,
    model_path: map.model_path ?? DEFAULT_SETTINGS.model_path,
    confidence_threshold: Number(
      map.confidence_threshold ?? DEFAULT_SETTINGS.confidence_threshold
    ),
    cooldown_seconds: Number.parseInt(
      map.cooldown_seconds ?? DEFAULT_SETTINGS.cooldown_seconds,
      10
    ),
    confirm_frames: Number.parseInt(
      map.confirm_frames ?? DEFAULT_SETTINGS.confirm_frames,
      10
    ),
    notifications_enabled:
      String(map.notifications_enabled ?? DEFAULT_SETTINGS.notifications_enabled).toLowerCase() ===
      'true',
    sound_alerts_enabled:
      String(map.sound_alerts_enabled ?? DEFAULT_SETTINGS.sound_alerts_enabled).toLowerCase() ===
      'true',
    helmet_class_names:
      map.helmet_class_names ?? DEFAULT_SETTINGS.helmet_class_names,
    no_helmet_class_names:
      map.no_helmet_class_names ?? DEFAULT_SETTINGS.no_helmet_class_names,
  };
}

async function resolveStorageSignedUrls(client, paths = []) {
  const unique = Array.from(new Set(paths.filter(Boolean)));
  const viewUrls = {};
  const downloadUrls = {};
  if (unique.length === 0) return { viewUrls, downloadUrls };

  try {
    const { data } = await client.storage
      .from(STORAGE_BUCKET)
      .createSignedUrls(unique, 3600);
    if (Array.isArray(data)) {
      data.forEach((item) => {
        if (item?.path && item?.signedUrl) {
          viewUrls[item.path] = item.signedUrl;
          downloadUrls[item.path] = `${item.signedUrl}${
            item.signedUrl.includes('?') ? '&' : '?'
          }download=${encodeURIComponent(item.path.split('/').pop() || 'vista-evidence.jpg')}`;
        }
      });
    }
  } catch {
    // Fall back gracefully if a file does not exist
  }

  return { viewUrls, downloadUrls };
}

async function hydrateViolations(client, userId, rows = []) {
  if (!rows.length) return [];
  const normalized = rows.map((v) => {
    const path =
      v.storage_path ||
      (v.screenshot_file
        ? `${userId}/violations/${v.screenshot_file.split('/').pop()}`
        : '');
    return {
      ...v,
      confidence: Number(v.confidence || 0),
      storage_path: path,
    };
  });

  const { viewUrls, downloadUrls } = await resolveStorageSignedUrls(
    client,
    normalized.map((v) => v.storage_path)
  );

  return normalized.map((v) => {
    const viewUrl = viewUrls[v.storage_path] || '';
    const dlUrl = downloadUrls[v.storage_path] || viewUrl;
    if (viewUrl) _signedViewCache.set(`vio:${v.id}`, viewUrl);
    if (dlUrl) _signedDownloadCache.set(`vio:${v.id}`, dlUrl);
    return {
      ...v,
      image_url: viewUrl,
      download_url: dlUrl,
    };
  });
}

async function hydratePhotos(client, userId, rows = []) {
  if (!rows.length) return [];
  const normalized = rows.map((p) => {
    const path =
      p.storage_path ||
      (p.image_file
        ? `${userId}/photos/${p.image_file.split('/').pop()}`
        : '');
    return {
      ...p,
      storage_path: path,
    };
  });

  const { viewUrls, downloadUrls } = await resolveStorageSignedUrls(
    client,
    normalized.map((p) => p.storage_path)
  );

  return normalized.map((p) => {
    const viewUrl = viewUrls[p.storage_path] || '';
    const dlUrl = downloadUrls[p.storage_path] || viewUrl;
    if (viewUrl) _signedViewCache.set(`photo:${p.id}`, viewUrl);
    if (dlUrl) _signedDownloadCache.set(`photo:${p.id}`, dlUrl);
    return {
      ...p,
      image_url: viewUrl,
      download_url: dlUrl,
    };
  });
}

async function aiApiRequest(path, options = {}) {
  if (!AI_BASE) {
    const err = new Error('Python AI inference backend is not configured.');
    err.status = 503;
    throw err;
  }

  const token = await getSupabaseAccessToken();
  const headers = new Headers(options.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${AI_BASE}${path}`, {
    credentials: 'include',
    ...options,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  if (options.rawResponse) {
    if (!response.ok) {
      let msg = 'AI request failed.';
      if (contentType.includes('application/json')) {
        const errBody = await response.json().catch(() => null);
        msg = errBody?.detail || msg;
      }
      throw new Error(msg);
    }
    return response;
  }

  if (!contentType.includes('application/json')) {
    const err = new Error('Python AI inference backend is unreachable.');
    err.status = response.status || 503;
    throw err;
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    let message = 'Request failed.';
    if (data && typeof data.detail === 'string') {
      message = data.detail;
    } else if (data && Array.isArray(data.detail) && data.detail.length > 0) {
      message = data.detail[0]?.msg?.replace(/^Value error,\s*/i, '') || message;
    }
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }
  return data;
}

export function getDetectWsUrl(accessToken = '') {
  if (!AI_BASE || typeof window === 'undefined') return '';
  let baseUrl = '';
  if (AI_BASE.startsWith('http://') || AI_BASE.startsWith('https://')) {
    const parsed = new URL(AI_BASE);
    parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}/ws/detect`;
  } else {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    baseUrl = `${proto}//${window.location.host}${AI_BASE}/ws/detect`;
  }
  return accessToken ? `${baseUrl}?token=${encodeURIComponent(accessToken)}` : baseUrl;
}

export async function getOverview() {
  const { client, userId } = await getAuthContext();
  await ensureUserWorkspace(client, userId);

  const [eventsRes, violationsRes, camerasRes, ntfRes] = await Promise.all([
    client
      .from('detection_events')
      .select('persons_count,helmet_count,no_helmet_count'),
    client
      .from('violations')
      .select('*')
      .order('detected_at', { ascending: false }),
    client.from('cameras').select('id,status').eq('status', 'connected'),
    client.from('notifications').select('id').eq('is_read', false),
  ]);

  const events = eventsRes.data || [];
  const totalPersons = events.reduce((acc, e) => acc + Number(e.persons_count || 0), 0);
  const helmetDetected = events.reduce((acc, e) => acc + Number(e.helmet_count || 0), 0);
  const noHelmetDetected = events.reduce((acc, e) => acc + Number(e.no_helmet_count || 0), 0);
  const violations = violationsRes.data || [];
  const compliancePct =
    totalPersons > 0 ? Math.round((helmetDetected / totalPersons) * 1000) / 10 : 0;

  const recentHydrated = await hydrateViolations(client, userId, violations.slice(0, 6));

  return {
    total_persons_detected: totalPersons,
    helmet_detected: helmetDetected,
    no_helmet_detected: noHelmetDetected,
    total_violations: violations.length,
    active_cameras: (camerasRes.data || []).length,
    safety_compliance_percentage: compliancePct,
    unread_notifications: (ntfRes.data || []).length,
    recent_violations: recentHydrated,
  };
}

export async function getModelStatus() {
  if (AI_BASE && _aiServerReachable !== false) {
    try {
      const res = await aiApiRequest('/detection/model-status');
      _aiServerReachable = true;
      return res;
    } catch {
      _aiServerReachable = false;
    }
  }

  try {
    const { client, userId } = await getAuthContext();
    await ensureUserWorkspace(client, userId);
    const { data } = await client.from('user_settings').select('key,value');
    _cachedSettings = formatSettingsFromRows(data || []);
  } catch {
    // Keep cached settings if auth isn't ready yet
  }

  const statusObj = buildBrowserModelStatus(_cachedSettings);
  if (statusObj.ready && typeof window !== 'undefined') {
    ensureYolov8Ready().catch(() => {});
  }
  return statusObj;
}

export async function reloadModel() {
  _aiServerReachable = null;
  if (AI_BASE) {
    try {
      const res = await aiApiRequest('/detection/model/reload', { method: 'POST' });
      _aiServerReachable = true;
      return res;
    } catch {
      _aiServerReachable = false;
    }
  }
  await ensureYolov8Ready();
  return buildBrowserModelStatus(_cachedSettings);
}

export function uploadModelWeights(file) {
  if (!AI_BASE || _aiServerReachable === false) {
    return Promise.reject(
      new Error(
        'Custom .pt YOLO weights upload requires the Python FastAPI AI server (run `npm run backend` locally). The built-in YOLOv8 100-epoch ONNX model is already active in your browser.'
      )
    );
  }
  const form = new FormData();
  form.append('file', file);
  return aiApiRequest('/detection/model/upload', {
    method: 'POST',
    body: form,
  });
}

async function getCachedSettings(client, userId) {
  if (_cachedSettings && _seededUsers.has(userId)) {
    return _cachedSettings;
  }
  await ensureUserWorkspace(client, userId);
  const { data } = await client.from('user_settings').select('key,value');
  _cachedSettings = formatSettingsFromRows(data || []);
  return _cachedSettings;
}

function serializeFramePayload(payload) {
  let imageBase64 = payload?.image_base64 || '';
  if (!imageBase64 && payload?.source_canvas) {
    imageBase64 = payload.source_canvas.toDataURL('image/jpeg', 0.78);
  }
  return {
    camera_id: payload?.camera_id || 'cam_browser_default',
    camera_name: payload?.camera_name || 'Primary Webcam',
    zone: payload?.zone || 'Local Workstation',
    image_base64: imageBase64,
  };
}

export async function detectFrame(payload) {
  if (AI_BASE && _aiServerReachable !== false) {
    try {
      const res = await aiApiRequest('/detection/frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(serializeFramePayload(payload)),
      });
      _aiServerReachable = true;
      return res;
    } catch (err) {
      const msg = String(err?.message || '').toLowerCase();
      if (
        err?.status &&
        err.status !== 503 &&
        err.status !== 502 &&
        err.status !== 404 &&
        !msg.includes('unreachable') &&
        !msg.includes('failed to fetch')
      ) {
        throw err;
      }
      _aiServerReachable = false;
    }
  }

  const { client, userId } = await getAuthContext();
  const settings = await getCachedSettings(client, userId);
  if (settings.detection_mode === 'yolo_strict') {
    const modelStatus = buildBrowserModelStatus(settings);
    return {
      ready: false,
      model_status: modelStatus,
      detections: [],
      persons: 0,
      helmets: 0,
      no_helmets: 0,
      uncertain: 0,
      inference_ms: 0,
      new_violations: [],
      new_notifications: [],
    };
  }

  const analysis = await runYolov8OnnxFrame(payload, settings, userId);

  if (analysis.newEventTracks.length > 0) {
    const evHelmets = analysis.newEventTracks.filter((d) => d.status === 'helmet').length;
    const evNoHelmets = analysis.newEventTracks.filter((d) => d.status === 'no_helmet').length;
    const avgConf =
      analysis.newEventTracks.reduce((acc, d) => acc + Number(d.confidence || 0), 0) /
      analysis.newEventTracks.length;
    await client
      .from('detection_events')
      .insert({
        user_id: userId,
        camera_id: payload?.camera_id || 'cam_browser_default',
        camera_name: payload?.camera_name || 'Primary Webcam',
        persons_count: analysis.newEventTracks.length,
        helmet_count: evHelmets,
        no_helmet_count: evNoHelmets,
        avg_confidence: Math.round(avgConf * 10000) / 10000,
      })
      .then(() => {})
      .catch(() => {});
  }

  const confirmFrames = Math.max(1, Number(settings.confirm_frames ?? 2));
  const cooldownSeconds = Math.max(5, Number(settings.cooldown_seconds ?? 30));
  const rawViolations = [];
  const newNotifications = [];

  for (const det of analysis.detections) {
    // Never log Uncertain (Yellow) detections as violations
    if (det.is_uncertain || !det.is_violation || (det.consecutive_violation || 0) < confirmFrames) {
      continue;
    }
    const box = { x1: det.x1, y1: det.y1, x2: det.x2, y2: det.y2 };
    if (!analysis.tracker.canTriggerViolation(det.track_id, box, analysis.nowSec, cooldownSeconds)) {
      continue;
    }

    // Reserve cooldown immediately before async Storage/Postgres writes to prevent duplicates
    analysis.tracker.markViolationLogged(det.track_id, box, analysis.nowSec);

    try {
      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
      const camName = payload?.camera_name || 'Primary Webcam';
      const camZone = payload?.zone || 'Local Workstation';
      const banner = `VISTA EVIDENCE | ${camName} | ${stamp}`;
      const jpgBlob = await renderAnnotatedJpegBlob(
        analysis.sourceCanvas,
        analysis.detections,
        banner,
        0.92
      );
      const fname = `evidence_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
      const storagePath = `${userId}/evidence/${fname}`;

      const { error: uploadErr } = await client.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, jpgBlob, {
          contentType: 'image/jpeg',
          upsert: false,
        });
      if (uploadErr) continue;

      const { data: vioRow, error: vioErr } = await client
        .from('violations')
        .insert({
          user_id: userId,
          camera_id: payload?.camera_id || 'cam_browser_default',
          camera_name: camName,
          zone: camZone,
          track_id: det.track_id,
          confidence: Math.round(Number(det.confidence || 0) * 10000) / 10000,
          screenshot_file: fname,
          storage_path: storagePath,
          status: 'unreviewed',
        })
        .select('*')
        .single();
      if (vioErr || !vioRow) continue;

      rawViolations.push(vioRow);

      if (settings.notifications_enabled) {
        const { data: ntfRow } = await client
          .from('notifications')
          .insert({
            user_id: userId,
            violation_id: vioRow.id,
            camera_name: camName,
            title: 'No Helmet Detected',
            message: `Person (${det.track_id}) detected without a helmet on ${camName} (${Number(
              det.confidence_pct || 0
            ).toFixed(1)}% confidence).`,
            severity: 'critical',
            is_read: false,
          })
          .select('*')
          .single();
        if (ntfRow) newNotifications.push(ntfRow);
      }
    } catch {
      // Ignore transient evidence write error so live stream stays responsive
    }
  }

  const hydratedViolations = await hydrateViolations(client, userId, rawViolations);
  return {
    ready: true,
    active_engine: analysis.active_engine,
    detections: analysis.detections,
    persons: analysis.persons,
    helmets: analysis.helmets,
    no_helmets: analysis.no_helmets,
    uncertain: analysis.uncertain,
    inference_ms: analysis.inference_ms,
    new_violations: hydratedViolations,
    new_notifications: newNotifications,
  };
}

export async function listCameras() {
  const { client, userId } = await getAuthContext();
  await ensureUserWorkspace(client, userId);

  const { data, error } = await client
    .from('cameras')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return { cameras: data || [] };
}

export async function createCamera(payload) {
  const { client, userId } = await getAuthContext();
  await ensureUserWorkspace(client, userId);

  const { data, error } = await client
    .from('cameras')
    .insert({
      user_id: userId,
      name: String(payload.name || '').trim(),
      source_type: payload.source_type || 'rtsp_ip',
      source_uri: String(payload.source_uri || '').trim(),
      zone: String(payload.zone || '').trim(),
      is_active: 1,
      status: 'disconnected',
      last_error: '',
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return { camera: data };
}

export async function updateCamera(cameraId, payload) {
  const { client } = await getAuthContext();
  const updates = { updated_at: new Date().toISOString() };
  ['name', 'source_type', 'source_uri', 'zone'].forEach((k) => {
    if (payload[k] !== undefined) updates[k] = String(payload[k]).trim();
  });
  if (payload.is_active !== undefined) {
    updates.is_active = Number(payload.is_active);
  }

  const { data, error } = await client
    .from('cameras')
    .update(updates)
    .eq('id', cameraId)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return { camera: data };
}

export async function deleteCamera(cameraId) {
  if (AI_BASE) {
    await aiApiRequest(`/cameras/${encodeURIComponent(cameraId)}/disconnect`, {
      method: 'POST',
    }).catch(() => {});
  }
  const { client } = await getAuthContext();
  const { error } = await client.from('cameras').delete().eq('id', cameraId);
  if (error) throw new Error(error.message);
  return { deleted: true };
}

export async function connectCamera(cameraId) {
  const { client } = await getAuthContext();
  const { data: cam } = await client
    .from('cameras')
    .select('*')
    .eq('id', cameraId)
    .maybeSingle();

  if (cam && cam.source_type !== 'browser_webcam' && AI_BASE) {
    try {
      return await aiApiRequest(`/cameras/${encodeURIComponent(cameraId)}/connect`, {
        method: 'POST',
      });
    } catch (err) {
      if (err.status !== 503 && !String(err.message).includes('unreachable')) {
        throw err;
      }
    }
  }

  if (cam && cam.source_type !== 'browser_webcam' && !AI_BASE) {
    throw new Error(
      'RTSP/USB backend camera streams require a running Python AI server. Select Primary Webcam to use your browser camera.'
    );
  }

  const { error } = await client
    .from('cameras')
    .update({ status: 'connected', last_error: '', updated_at: new Date().toISOString() })
    .eq('id', cameraId);
  if (error) throw new Error(error.message);
  return { status: 'connected', message: 'Camera connected.' };
}

export async function disconnectCamera(cameraId) {
  if (AI_BASE) {
    await aiApiRequest(`/cameras/${encodeURIComponent(cameraId)}/disconnect`, {
      method: 'POST',
    }).catch(() => {});
  }
  const { client } = await getAuthContext();
  await client
    .from('cameras')
    .update({ status: 'disconnected', updated_at: new Date().toISOString() })
    .eq('id', cameraId);
  return { status: 'disconnected', message: 'Camera disconnected.' };
}

export function startCameraDetection(cameraId) {
  return aiApiRequest(`/cameras/${encodeURIComponent(cameraId)}/detection/start`, {
    method: 'POST',
  });
}

export function stopCameraDetection(cameraId) {
  if (!AI_BASE) return Promise.resolve({ status: 'stopped' });
  return aiApiRequest(`/cameras/${encodeURIComponent(cameraId)}/detection/stop`, {
    method: 'POST',
  }).catch(() => ({ status: 'stopped' }));
}

export function getCameraTelemetry(cameraId) {
  return aiApiRequest(`/cameras/${encodeURIComponent(cameraId)}/telemetry`);
}

export function getCameraStreamUrl(cameraId) {
  if (!AI_BASE) return '';
  return `${AI_BASE}/cameras/${encodeURIComponent(cameraId)}/stream`;
}

export async function listViolations(filters = {}) {
  const { client, userId } = await getAuthContext();
  let query = client
    .from('violations')
    .select('*')
    .order('detected_at', { ascending: false });

  if (filters.camera_id) query = query.eq('camera_id', filters.camera_id);
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.date_from) query = query.gte('detected_at', `${filters.date_from}T00:00:00Z`);
  if (filters.date_to) query = query.lte('detected_at', `${filters.date_to}T23:59:59Z`);

  const limit = Number(filters.limit || 200);
  query = query.limit(limit);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  let rows = data || [];
  if (filters.search && String(filters.search).trim()) {
    const q = String(filters.search).trim().toLowerCase();
    rows = rows.filter((v) =>
      [v.id, v.camera_name, v.zone, v.track_id].some((field) =>
        String(field || '')
          .toLowerCase()
          .includes(q)
      )
    );
  }

  const hydrated = await hydrateViolations(client, userId, rows);
  return { violations: hydrated };
}

export async function updateViolationStatus(violationId, status) {
  const { client } = await getAuthContext();
  const { data, error } = await client
    .from('violations')
    .update({ status })
    .eq('id', violationId)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return { violation: data };
}

export async function deleteViolation(violationId) {
  const { client, userId } = await getAuthContext();
  const { data: row } = await client
    .from('violations')
    .select('storage_path,screenshot_file')
    .eq('id', violationId)
    .maybeSingle();

  const { error } = await client.from('violations').delete().eq('id', violationId);
  if (error) throw new Error(error.message);

  const storagePath =
    row?.storage_path ||
    (row?.screenshot_file
      ? `${userId}/violations/${row.screenshot_file.split('/').pop()}`
      : '');
  if (storagePath) {
    await client.storage.from(STORAGE_BUCKET).remove([storagePath]).catch(() => {});
  }
  return { deleted: true };
}

export function getViolationImageUrl(violationOrId, download = false) {
  if (violationOrId && typeof violationOrId === 'object') {
    const cacheUrl = download
      ? violationOrId.download_url || _signedDownloadCache.get(`vio:${violationOrId.id}`)
      : violationOrId.image_url || _signedViewCache.get(`vio:${violationOrId.id}`);
    if (cacheUrl) return cacheUrl;
    if (AI_BASE) {
      return `${AI_BASE}/violations/${encodeURIComponent(violationOrId.id)}/image${
        download ? '?download=1' : ''
      }`;
    }
    return '';
  }

  const id = String(violationOrId || '');
  const cached = download
    ? _signedDownloadCache.get(`vio:${id}`) || _signedViewCache.get(`vio:${id}`)
    : _signedViewCache.get(`vio:${id}`);
  if (cached) return cached;
  return AI_BASE
    ? `${AI_BASE}/violations/${encodeURIComponent(id)}/image${download ? '?download=1' : ''}`
    : '';
}

function getBucketLabel(isoStr, period) {
  const d = new Date(isoStr || Date.now());
  if (Number.isNaN(d.getTime())) return 'unknown';
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  if (period === 'monthly') return `${y}-${m}`;
  if (period === 'weekly') {
    const startOfYear = new Date(Date.UTC(y, 0, 1));
    const weekNum = Math.floor((d - startOfYear) / (7 * 24 * 60 * 60 * 1000));
    return `${y}-W${String(weekNum).padStart(2, '0')}`;
  }
  return `${y}-${m}-${day}`;
}

export async function getAnalyticsSummary(period = 'daily') {
  const { client, userId } = await getAuthContext();
  const validPeriod = ['daily', 'weekly', 'monthly'].includes(period) ? period : 'daily';
  const daysBack = validPeriod === 'monthly' ? 365 : validPeriod === 'weekly' ? 84 : 14;
  const since = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString();

  const [eventsRes, violationsRes] = await Promise.all([
    client
      .from('detection_events')
      .select('persons_count,helmet_count,no_helmet_count,recorded_at')
      .gte('recorded_at', since),
    client
      .from('violations')
      .select('*')
      .gte('detected_at', since)
      .order('detected_at', { ascending: false })
      .limit(200),
  ]);

  const events = eventsRes.data || [];
  const violations = violationsRes.data || [];

  const totalPersons = events.reduce((acc, e) => acc + Number(e.persons_count || 0), 0);
  const helmetDetected = events.reduce((acc, e) => acc + Number(e.helmet_count || 0), 0);
  const noHelmetDetected = events.reduce((acc, e) => acc + Number(e.no_helmet_count || 0), 0);
  const compliancePct =
    totalPersons > 0 ? Math.round((helmetDetected / totalPersons) * 1000) / 10 : 0;

  const buckets = {};
  events.forEach((e) => {
    const label = getBucketLabel(e.recorded_at, validPeriod);
    if (!buckets[label]) {
      buckets[label] = { persons: 0, helmets: 0, no_helmets: 0, violations: 0 };
    }
    buckets[label].persons += Number(e.persons_count || 0);
    buckets[label].helmets += Number(e.helmet_count || 0);
    buckets[label].no_helmets += Number(e.no_helmet_count || 0);
  });

  const camAgg = {};
  violations.forEach((v) => {
    const label = getBucketLabel(v.detected_at, validPeriod);
    if (!buckets[label]) {
      buckets[label] = { persons: 0, helmets: 0, no_helmets: 0, violations: 0 };
    }
    buckets[label].violations += 1;
    if (buckets[label].persons === 0) {
      buckets[label].persons += 1;
      buckets[label].no_helmets += 1;
    }

    const cname = String(v.camera_name || 'Unknown Camera');
    if (!camAgg[cname]) camAgg[cname] = { count: 0, confSum: 0 };
    camAgg[cname].count += 1;
    camAgg[cname].confSum += Number(v.confidence || 0);
  });

  const series = Object.keys(buckets)
    .sort()
    .map((label) => {
      const b = buckets[label];
      return {
        label,
        persons: b.persons,
        helmets: b.helmets,
        no_helmets: b.no_helmets,
        violations: b.violations,
        compliance_pct: b.persons > 0 ? Math.round((b.helmets / b.persons) * 1000) / 10 : 0,
      };
    });

  const byCamera = Object.entries(camAgg)
    .map(([camera_name, info]) => ({
      camera_name,
      violations: info.count,
      avg_confidence: Math.round((info.confSum / info.count) * 1000) / 10,
    }))
    .sort((a, b) => b.violations - a.violations);

  const hydratedViolations = await hydrateViolations(client, userId, violations);

  return {
    period: validPeriod,
    since,
    totals: {
      total_persons_detected: totalPersons,
      helmet_detected: helmetDetected,
      no_helmet_detected: noHelmetDetected,
      total_violations: violations.length,
      safety_compliance_percentage: compliancePct,
    },
    series,
    by_camera: byCamera,
    violations: hydratedViolations,
  };
}

function escapeCsvCell(value) {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildCsvReportText(summary) {
  const t = summary.totals;
  const genAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const rows = [
    ['VISTA AI Helmet Detection Safety Report'],
    ['Report Period', String(summary.period || 'daily').toUpperCase()],
    ['Generated At (UTC)', genAt],
    [],
    ['Summary Metric', 'Value'],
    ['Total Persons Detected', t.total_persons_detected],
    ['Helmet Detected', t.helmet_detected],
    ['No Helmet Detected', t.no_helmet_detected],
    ['Total Violations', t.total_violations],
    ['Safety Compliance (%)', `${t.safety_compliance_percentage}%`],
    [],
    [
      'Violation ID',
      'Detected At',
      'Camera Name',
      'Zone',
      'Track ID',
      'Confidence (%)',
      'Review Status',
    ],
    ...(summary.violations || []).map((v) => [
      v.id,
      v.detected_at,
      v.camera_name,
      v.zone,
      v.track_id,
      `${Math.round(Number(v.confidence || 0) * 1000) / 10}%`,
      v.status,
    ]),
  ];
  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
}

function pdfAsciiSafe(text) {
  return String(text || '')
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildPdfReportBytes(summary, generatedBy) {
  const t = summary.totals;
  const genAt = `${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`;
  const lines = [
    'VISTA - AI HELMET DETECTION SAFETY REPORT',
    `Period: ${String(summary.period || 'daily').toUpperCase()}   |   Generated: ${genAt}`,
    `Prepared By: ${generatedBy}`,
    '-'.repeat(78),
    'DETECTION & COMPLIANCE SUMMARY',
    `  Total Persons Detected : ${t.total_persons_detected}`,
    `  Helmet Detected        : ${t.helmet_detected}`,
    `  No Helmet Detected     : ${t.no_helmet_detected}`,
    `  Total Violations       : ${t.total_violations}`,
    `  Safety Compliance Rate : ${t.safety_compliance_percentage}%`,
    '-'.repeat(78),
    'VIOLATION RECORDS',
    'ID               DATE/TIME (UTC)       CAMERA               CONF    STATUS',
  ];

  if (!summary.violations?.length) {
    lines.push('No helmet violations recorded during this period.');
  } else {
    summary.violations.forEach((v) => {
      const dtShort = String(v.detected_at || '').slice(0, 19).replace('T', ' ');
      const camShort = String(v.camera_name || '').slice(0, 18).padEnd(18, ' ');
      const confStr = `${Math.round(Number(v.confidence || 0) * 1000) / 10}%`.padStart(6, ' ');
      lines.push(
        `${String(v.id || '').slice(0, 15).padEnd(15, ' ')}  ${dtShort.padEnd(19, ' ')}  ${camShort}  ${confStr}  ${v.status}`
      );
    });
  }

  const linesPerPage = 48;
  const pagesLines = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pagesLines.push(lines.slice(i, i + linesPerPage));
  }

  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>'];
  const pageIds = [];

  pagesLines.forEach((pLines) => {
    const streamCmds = ['BT', '/F1 9.5 Tf', '45 750 Td', '14 TL'];
    pLines.forEach((line, idx) => {
      const escaped = pdfAsciiSafe(line);
      streamCmds.push(idx === 0 ? `(${escaped}) Tj` : `T* (${escaped}) Tj`);
    });
    streamCmds.push('ET');
    const streamBody = streamCmds.join('\n');
    const contentId =
      objects.push(`<< /Length ${streamBody.length} >>\nstream\n${streamBody}\nendstream`) ;
    const pageId = objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  });

  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const encoder = new TextEncoder();
  const chunks = [];
  let byteOffset = 0;
  const pushStr = (str) => {
    const bytes = encoder.encode(str);
    chunks.push(bytes);
    byteOffset += bytes.length;
  };

  pushStr('%PDF-1.4\n');
  const offsets = [];
  objects.forEach((body, idx) => {
    offsets.push(byteOffset);
    pushStr(`${idx + 1} 0 obj\n${body}\nendobj\n`);
  });

  const xrefPos = byteOffset;
  pushStr(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  offsets.forEach((off) => {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  });
  pushStr(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  );

  const out = new Uint8Array(byteOffset);
  let pos = 0;
  chunks.forEach((c) => {
    out.set(c, pos);
    pos += c.length;
  });
  return out;
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadStorageAsset(url, fallbackFilename = 'vista-evidence.jpg') {
  if (!url) return;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Download failed');
    const blob = await res.blob();
    triggerBlobDownload(blob, fallbackFilename);
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export async function downloadReportFile(format, period) {
  const { user } = await getAuthContext();
  const ext = format === 'pdf' ? 'pdf' : 'csv';
  const summary = await getAnalyticsSummary(period);

  if (ext === 'pdf') {
    const generatedBy = user.user_metadata?.full_name || user.email || 'VISTA Operator';
    const bytes = buildPdfReportBytes(summary, generatedBy);
    triggerBlobDownload(
      new Blob([bytes], { type: 'application/pdf' }),
      `vista_helmet_report_${period}.pdf`
    );
  } else {
    const csvText = buildCsvReportText(summary);
    triggerBlobDownload(
      new Blob([csvText], { type: 'text/csv;charset=utf-8' }),
      `vista_helmet_report_${period}.csv`
    );
  }
}

export async function listNotifications() {
  const { client } = await getAuthContext();
  const { data, error } = await client
    .from('notifications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  const items = data || [];
  return {
    items,
    unread_count: items.filter((n) => !n.is_read).length,
  };
}

export async function markNotificationRead(ntfId) {
  const { client } = await getAuthContext();
  const { error } = await client
    .from('notifications')
    .update({ is_read: true })
    .eq('id', ntfId);
  if (error) throw new Error(error.message);
  return { updated: true };
}

export async function markAllNotificationsRead() {
  const { client, userId } = await getAuthContext();
  const { error } = await client
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);
  if (error) throw new Error(error.message);
  return { updated: true };
}

export async function deleteNotification(ntfId) {
  const { client } = await getAuthContext();
  const { error } = await client.from('notifications').delete().eq('id', ntfId);
  if (error) throw new Error(error.message);
  return { deleted: true };
}

export async function getSettings() {
  const { client, userId } = await getAuthContext();
  await ensureUserWorkspace(client, userId);

  const { data, error } = await client
    .from('user_settings')
    .select('key,value');
  if (error) throw new Error(error.message);

  _cachedSettings = formatSettingsFromRows(data || []);
  const modelStatus = await getModelStatus();
  return {
    settings: _cachedSettings,
    model_status: modelStatus,
  };
}

export async function updateSettings(payload) {
  const { client, userId } = await getAuthContext();
  await ensureUserWorkspace(client, userId);

  const rows = Object.entries(payload || {})
    .filter(([k, v]) => k in DEFAULT_SETTINGS && v !== undefined && v !== null)
    .map(([k, v]) => ({
      user_id: userId,
      key: k,
      value: typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v),
      updated_at: new Date().toISOString(),
    }));

  if (rows.length > 0) {
    const { error } = await client
      .from('user_settings')
      .upsert(rows, { onConflict: 'user_id,key' });
    if (error) throw new Error(error.message);
  }

  const { data } = await client.from('user_settings').select('key,value');
  _cachedSettings = formatSettingsFromRows(data || []);

  let modelStatus = null;
  if (AI_BASE && _aiServerReachable !== false) {
    try {
      const res = await aiApiRequest('/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res?.model_status) modelStatus = res.model_status;
    } catch {
      _aiServerReachable = false;
    }
  }
  if (!modelStatus) {
    modelStatus = buildBrowserModelStatus(_cachedSettings);
  }

  return {
    settings: _cachedSettings,
    model_status: modelStatus,
  };
}

export async function listRecordings() {
  const { client } = await getAuthContext();
  const { data, error } = await client
    .from('recordings')
    .select('*')
    .order('recorded_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  const items = (data || []).map((rec) => ({
    ...rec,
    video_url: _localRecordingUrlCache.get(rec.id) || '',
  }));
  return { recordings: items };
}

export async function uploadRecording(formData) {
  if (AI_BASE) {
    try {
      return await aiApiRequest('/recordings/upload', {
        method: 'POST',
        body: formData,
      });
    } catch (err) {
      if (err.status !== 503 && !String(err.message).includes('unreachable')) {
        throw err;
      }
    }
  }

  const { client, userId } = await getAuthContext();
  const file = formData.get('video');
  const cameraId = String(formData.get('camera_id') || 'cam_browser_default');
  const cameraName = String(formData.get('camera_name') || 'Primary Webcam');
  const zone = String(formData.get('zone') || 'Local Workstation');
  const durationSeconds = Number(formData.get('duration_seconds') || 60);
  const personsDetected = Number(formData.get('persons_detected') || 0);
  const helmetsDetected = Number(formData.get('helmets_detected') || 0);
  const violationsCount = Number(formData.get('violations_count') || 0);
  const videoFile = `rec_${Date.now()}.webm`;

  const { data, error } = await client
    .from('recordings')
    .insert({
      user_id: userId,
      camera_id: cameraId,
      camera_name: cameraName,
      zone,
      duration_seconds: durationSeconds,
      persons_detected: personsDetected,
      helmets_detected: helmetsDetected,
      violations_count: violationsCount,
      video_file: videoFile,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  if (file instanceof Blob) {
    const objUrl = URL.createObjectURL(file);
    _localRecordingUrlCache.set(data.id, objUrl);
  }

  return {
    recording: {
      ...data,
      video_url: _localRecordingUrlCache.get(data.id) || '',
    },
  };
}

export function getRecordingVideoUrl(recordingOrId, download = false) {
  if (recordingOrId && typeof recordingOrId === 'object') {
    if (recordingOrId.video_url) return recordingOrId.video_url;
    const localUrl = _localRecordingUrlCache.get(recordingOrId.id);
    if (localUrl) return localUrl;
    return AI_BASE
      ? `${AI_BASE}/recordings/${encodeURIComponent(recordingOrId.id)}/video${
          download ? '?download=1' : ''
        }`
      : '';
  }

  const id = String(recordingOrId || '');
  const localUrl = _localRecordingUrlCache.get(id);
  if (localUrl) return localUrl;
  return AI_BASE
    ? `${AI_BASE}/recordings/${encodeURIComponent(id)}/video${download ? '?download=1' : ''}`
    : '';
}

export async function deleteRecording(recordingId) {
  const { client } = await getAuthContext();
  const { error } = await client.from('recordings').delete().eq('id', recordingId);
  if (error) throw new Error(error.message);

  const localUrl = _localRecordingUrlCache.get(recordingId);
  if (localUrl) {
    URL.revokeObjectURL(localUrl);
    _localRecordingUrlCache.delete(recordingId);
  }
  return { deleted: true };
}

export async function listPhotos() {
  const { client, userId } = await getAuthContext();
  const { data, error } = await client
    .from('photos')
    .select('*')
    .order('captured_at', { ascending: false })
    .limit(60);
  if (error) throw new Error(error.message);

  const hydrated = await hydratePhotos(client, userId, data || []);
  return { photos: hydrated };
}

function base64DataUrlToJpegBlob(dataUrl) {
  const rawB64 = String(dataUrl || '').includes(',')
    ? String(dataUrl).split(',', 2)[1]
    : String(dataUrl || '');
  const binaryStr = atob(rawB64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i += 1) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/jpeg' });
}

export async function capturePhoto(payload) {
  if (AI_BASE && _aiServerReachable !== false) {
    try {
      const res = await aiApiRequest('/photos/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(serializeFramePayload(payload)),
      });
      _aiServerReachable = true;
      if (res?.photo) {
        const { client, userId } = await getAuthContext();
        const [hydrated] = await hydratePhotos(client, userId, [res.photo]);
        return { ...res, photo: hydrated || res.photo };
      }
      return res;
    } catch (err) {
      const msg = String(err?.message || '').toLowerCase();
      if (
        err?.status &&
        err.status !== 503 &&
        err.status !== 502 &&
        err.status !== 404 &&
        !msg.includes('unreachable') &&
        !msg.includes('failed to fetch')
      ) {
        throw err;
      }
      _aiServerReachable = false;
    }
  }

  const { client, userId } = await getAuthContext();
  const settings = await getCachedSettings(client, userId);

  let personsDetected = 0;
  let helmetsDetected = 0;
  let noHelmetsDetected = 0;
  let uncertainDetected = 0;
  let inferenceMs = 0;
  let detections = [];
  let blob = null;

  try {
    if (settings.detection_mode !== 'yolo_strict') {
      const analysis = await runYolov8OnnxFrame(payload, settings, userId);
      detections = analysis.detections;
      personsDetected = analysis.persons;
      helmetsDetected = analysis.helmets;
      noHelmetsDetected = analysis.no_helmets;
      uncertainDetected = analysis.uncertain;
      inferenceMs = analysis.inference_ms;

      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
      const camName = payload?.camera_name || 'Primary Webcam';
      const camZone = payload?.zone || 'Local Workstation';
      const banner = `VISTA PHOTO | ${camName} (${camZone}) | ${stamp}`;
      blob = await renderAnnotatedJpegBlob(analysis.sourceCanvas, detections, banner, 0.94);
    }
  } catch {
    blob = null;
  }

  if (!blob) {
    blob = base64DataUrlToJpegBlob(
      payload?.image_base64 || payload?.source_canvas?.toDataURL('image/jpeg', 0.9)
    );
  }
  if (!blob.size) {
    throw new Error('Captured photo frame is empty.');
  }

  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 8);
  const filename = `photo_${stamp}_${rand}.jpg`;
  const storagePath = `${userId}/photos/${filename}`;

  const { error: uploadErr } = await client.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, blob, {
      contentType: 'image/jpeg',
      upsert: false,
    });
  if (uploadErr) {
    throw new Error(uploadErr.message || 'Failed to upload photo to Supabase Storage.');
  }

  const { data: inserted, error: dbErr } = await client
    .from('photos')
    .insert({
      user_id: userId,
      camera_id: payload.camera_id || 'cam_browser_default',
      camera_name: payload.camera_name || 'Primary Webcam',
      zone: payload.zone || 'Local Workstation',
      persons_detected: personsDetected,
      helmets_detected: helmetsDetected,
      no_helmets_detected: noHelmetsDetected,
      image_file: filename,
      storage_path: storagePath,
    })
    .select('*')
    .single();
  if (dbErr) {
    await client.storage.from(STORAGE_BUCKET).remove([storagePath]).catch(() => {});
    throw new Error(dbErr.message || 'Failed to save photo record.');
  }

  const [hydrated] = await hydratePhotos(client, userId, [inserted]);
  return {
    photo: hydrated || inserted,
    detection: {
      persons: personsDetected,
      helmets: helmetsDetected,
      no_helmets: noHelmetsDetected,
      uncertain: uncertainDetected,
      inference_ms: inferenceMs,
      detections,
    },
  };
}

export function getPhotoImageUrl(photoOrId, download = false) {
  if (photoOrId && typeof photoOrId === 'object') {
    const cacheUrl = download
      ? photoOrId.download_url || _signedDownloadCache.get(`photo:${photoOrId.id}`)
      : photoOrId.image_url || _signedViewCache.get(`photo:${photoOrId.id}`);
    if (cacheUrl) return cacheUrl;
    if (AI_BASE) {
      return `${AI_BASE}/photos/${encodeURIComponent(photoOrId.id)}/image${
        download ? '?download=1' : ''
      }`;
    }
    return '';
  }

  const id = String(photoOrId || '');
  const cached = download
    ? _signedDownloadCache.get(`photo:${id}`) || _signedViewCache.get(`photo:${id}`)
    : _signedViewCache.get(`photo:${id}`);
  if (cached) return cached;
  return AI_BASE
    ? `${AI_BASE}/photos/${encodeURIComponent(id)}/image${download ? '?download=1' : ''}`
    : '';
}

export async function deletePhoto(photoId) {
  const { client, userId } = await getAuthContext();
  const { data: row } = await client
    .from('photos')
    .select('storage_path,image_file')
    .eq('id', photoId)
    .maybeSingle();

  const { error } = await client.from('photos').delete().eq('id', photoId);
  if (error) throw new Error(error.message);

  const storagePath =
    row?.storage_path ||
    (row?.image_file ? `${userId}/photos/${row.image_file.split('/').pop()}` : '');
  if (storagePath) {
    await client.storage.from(STORAGE_BUCKET).remove([storagePath]).catch(() => {});
  }

  _signedViewCache.delete(`photo:${photoId}`);
  _signedDownloadCache.delete(`photo:${photoId}`);
  return { deleted: true };
}

/**
 * Play a short alert tone via Web Audio API when optional sound alerts are enabled.
 */
export function playAlertBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.34);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
    setTimeout(() => ctx.close().catch(() => {}), 500);
  } catch {
    // Ignore autoplay blocks gracefully
  }
}

export function formatDateTime(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
