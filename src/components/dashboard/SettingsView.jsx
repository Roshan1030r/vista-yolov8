import React, { useState, useEffect } from 'react';
import { Cpu, Upload, RefreshCw, Save, User, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  updateSettings,
  reloadModel,
  uploadModelWeights,
  formatDateTime,
} from '../../services/dashboardApi';

/**
 * System & AI Model Settings view managing YOLO weights, tracking cooldown, alerts, and user profile.
 */
export default function SettingsView({
  user,
  settings,
  modelStatus,
  onSettingsUpdated,
  onModelUpdated,
}) {
  const [form, setForm] = useState({
    detection_mode: settings?.detection_mode || 'auto',
    model_path: settings?.model_path || 'backend/models/hemletYoloV8_100epochs.pt',
    confidence_threshold: settings?.confidence_threshold ?? 0.38,
    cooldown_seconds: settings?.cooldown_seconds ?? 30,
    confirm_frames: settings?.confirm_frames ?? 2,
    notifications_enabled: settings?.notifications_enabled ?? true,
    sound_alerts_enabled: settings?.sound_alerts_enabled ?? true,
    helmet_class_names: settings?.helmet_class_names || '',
    no_helmet_class_names: settings?.no_helmet_class_names || '',
  });
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  useEffect(() => {
    if (settings) {
      setForm({
        detection_mode: settings.detection_mode || 'auto',
        model_path: settings.model_path,
        confidence_threshold: settings.confidence_threshold,
        cooldown_seconds: settings.cooldown_seconds,
        confirm_frames: settings.confirm_frames,
        notifications_enabled: settings.notifications_enabled,
        sound_alerts_enabled: settings.sound_alerts_enabled,
        helmet_class_names: settings.helmet_class_names,
        no_helmet_class_names: settings.no_helmet_class_names,
      });
    }
  }, [settings]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await updateSettings({
        ...form,
        confidence_threshold: Number(form.confidence_threshold),
        cooldown_seconds: Number(form.cooldown_seconds),
        confirm_frames: Number(form.confirm_frames),
      });
      onSettingsUpdated(res.settings);
      onModelUpdated(res.model_status);
      setFeedback({ type: 'ok', text: 'Settings saved to Supabase Postgres database.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to save settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handleReload = async () => {
    setReloading(true);
    setFeedback({ type: '', text: '' });
    try {
      const nextStatus = await reloadModel();
      onModelUpdated(nextStatus);
      setFeedback({
        type: nextStatus.ready ? 'ok' : 'error',
        text: nextStatus.ready
          ? `Model reloaded cleanly from ${nextStatus.loaded_path}.`
          : nextStatus.error_detail,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Model reload failed.' });
    } finally {
      setReloading(false);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await uploadModelWeights(file);
      onModelUpdated(res.model_status);
      setForm((prev) => ({ ...prev, model_path: res.uploaded_file }));
      setFeedback({
        type: res.model_status.ready ? 'ok' : 'error',
        text: res.model_status.ready
          ? `Uploaded and activated '${res.uploaded_file}'.`
          : res.model_status.error_detail,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Model upload failed.' });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="dash-section">
      {feedback.text && (
        <div
          className={`dash-banner ${
            feedback.type === 'error' ? 'dash-banner--error' : 'dash-banner--ok'
          }`}
        >
          <div className="dash-banner__left">
            {feedback.type === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
            <span>{feedback.text}</span>
          </div>
        </div>
      )}

      <div className="settings-grid">
        {/* YOLO Model Diagnostics & Upload */}
        <div className="dash-card dash-panel">
          <div className="dash-panel__head">
            <div>
              <h3 className="dash-panel__title">YOLO Helmet Model Diagnostics</h3>
              <p className="dash-panel__sub">
                Real Ultralytics YOLO model inference configuration and weight file management
              </p>
            </div>
            <span
              className={`cam-status-pill ${
                modelStatus?.active_engine === 'yolo' ||
                modelStatus?.active_engine === 'yolov8_onnx'
                  ? 'cam-status-pill--detecting'
                  : 'cam-status-pill--error'
              }`}
            >
              <span className="cam-status-dot" />
              {modelStatus?.active_engine === 'yolo'
                ? 'YOLOv8 (.pt) Ready'
                : modelStatus?.active_engine === 'yolov8_onnx'
                  ? 'YOLOv8 (100e ONNX) Ready'
                  : modelStatus?.status || 'Unavailable'}
            </span>
          </div>

          <div className="model-diag-list">
            <div>
              <span className="detail-k">Active Engine</span>
              <span className="detail-v detail-v--mono">
                {modelStatus?.active_engine === 'yolo'
                  ? 'Trained YOLOv8 PyTorch (.pt)'
                  : modelStatus?.active_engine === 'yolov8_onnx'
                    ? 'Trained YOLOv8 100-Epoch (ONNX Browser Runtime)'
                    : 'None (Waiting for Model)'}
              </span>
            </div>
            <div>
              <span className="detail-k">Trained Validation Metrics</span>
              <span className="detail-v detail-v--mono">
                mAP@50: ~81% • Precision: ~90% • Recall: ~74%
              </span>
            </div>
            <div>
              <span className="detail-k">Loaded Weights</span>
              <span className="detail-v detail-v--mono">
                {modelStatus?.loaded_path || 'hemletYoloV8_100epochs.onnx'}
              </span>
            </div>
            <div>
              <span className="detail-k">Detected Classes</span>
              <span className="detail-v detail-v--mono">
                {modelStatus?.classes?.length
                  ? modelStatus.classes.join(', ')
                  : 'head (No Helmet), helmet (Helmet), person'}
              </span>
            </div>
          </div>

          {modelStatus?.yolo_status !== 'ready' && (
            <div className="model-setup-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#7dd3fc', fontWeight: 600 }}>
                <Cpu size={16} />
                <span>
                  {modelStatus?.active_engine === 'yolov8_onnx'
                    ? 'YOLOv8 100-Epoch Model Active — Optional Local .pt Backend'
                    : 'Model Setup Instructions'}
                </span>
              </div>
              <p style={{ fontSize: '0.84rem', color: '#cbd5e1', marginTop: 6 }}>
                {modelStatus?.error_detail}
              </p>
              <ul className="model-setup-card__steps" style={{ marginTop: 8 }}>
                {(modelStatus?.setup_instructions || []).map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 18 }}>
            <label className="btn btn-primary dash-btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={15} />
              {uploading ? 'Uploading .pt...' : 'Upload Trained .pt Model'}
              <input
                type="file"
                accept=".pt"
                style={{ display: 'none' }}
                onChange={handleFileUpload}
                disabled={uploading}
              />
            </label>
            <button
              type="button"
              className="btn btn-glass dash-btn-sm"
              onClick={handleReload}
              disabled={reloading}
            >
              <RefreshCw size={15} />
              {reloading ? 'Reloading...' : 'Reload Model'}
            </button>
          </div>
        </div>

        {/* User Profile Summary */}
        <div className="dash-card dash-panel">
          <div className="dash-panel__head">
            <div>
              <h3 className="dash-panel__title">Operator Profile</h3>
              <p className="dash-panel__sub">Authenticated local VISTA account details</p>
            </div>
            <User size={20} color="#00B4FF" />
          </div>

          <div className="model-diag-list">
            <div>
              <span className="detail-k">Full Name</span>
              <span className="detail-v">{user.full_name}</span>
            </div>
            <div>
              <span className="detail-k">Gmail Address</span>
              <span className="detail-v">{user.email}</span>
            </div>
            <div>
              <span className="detail-k">User ID</span>
              <span className="detail-v detail-v--mono">{user.id}</span>
            </div>
            <div>
              <span className="detail-k">Account Created</span>
              <span className="detail-v">{formatDateTime(user.created_at)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Detection & Alert Parameters Form */}
      <form className="dash-card dash-panel" onSubmit={handleSave}>
        <div className="dash-panel__head">
          <div>
            <h3 className="dash-panel__title">Detection, Tracking &amp; Alert Parameters</h3>
            <p className="dash-panel__sub">
              Configure inference sensitivity, duplicate violation cooldown, and notification options
            </p>
          </div>
          <button type="submit" className="btn btn-primary dash-btn-sm" disabled={saving}>
            <Save size={15} />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>

        <div className="settings-form-grid">
          <div className="form-field">
            <label className="form-label" htmlFor="set-detection-mode">
              Detection Engine Mode
            </label>
            <select
              id="set-detection-mode"
              className="dash-select"
              value={form.detection_mode}
              onChange={(e) => setForm({ ...form, detection_mode: e.target.value })}
            >
              <option value="auto">
                Auto (YOLOv8 .pt if Python backend running, else YOLOv8 ONNX in browser)
              </option>
              <option value="yolo_strict">
                Strict Local Python YOLOv8 (.pt) Only
              </option>
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="set-model-path">
              Model Weights Path
            </label>
            <input
              id="set-model-path"
              className="dash-input"
              value={form.model_path}
              onChange={(e) => setForm({ ...form, model_path: e.target.value })}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="set-conf">
              Confidence Threshold ({Math.round(form.confidence_threshold * 100)}%)
            </label>
            <input
              id="set-conf"
              type="range"
              min="0.15"
              max="0.90"
              step="0.05"
              value={form.confidence_threshold}
              onChange={(e) =>
                setForm({ ...form, confidence_threshold: parseFloat(e.target.value) })
              }
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="set-cooldown">
              Duplicate Violation Cooldown (Seconds)
            </label>
            <input
              id="set-cooldown"
              type="number"
              min="1"
              max="600"
              className="dash-input"
              value={form.cooldown_seconds}
              onChange={(e) => setForm({ ...form, cooldown_seconds: e.target.value })}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="set-confirm">
              Confirmation Frames Required
            </label>
            <input
              id="set-confirm"
              type="number"
              min="1"
              max="20"
              className="dash-input"
              value={form.confirm_frames}
              onChange={(e) => setForm({ ...form, confirm_frames: e.target.value })}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="set-helmet-cls">
              Helmet Class Labels (comma-separated)
            </label>
            <input
              id="set-helmet-cls"
              className="dash-input"
              value={form.helmet_class_names}
              onChange={(e) => setForm({ ...form, helmet_class_names: e.target.value })}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="set-nohelmet-cls">
              No-Helmet Class Labels (comma-separated)
            </label>
            <input
              id="set-nohelmet-cls"
              className="dash-input"
              value={form.no_helmet_class_names}
              onChange={(e) => setForm({ ...form, no_helmet_class_names: e.target.value })}
            />
          </div>
        </div>

        <div className="settings-toggles">
          <label className="auth-remember">
            <input
              type="checkbox"
              checked={form.notifications_enabled}
              onChange={(e) => setForm({ ...form, notifications_enabled: e.target.checked })}
            />
            <span>Enable Real-Time Violation Notifications</span>
          </label>
          <label className="auth-remember">
            <input
              type="checkbox"
              checked={form.sound_alerts_enabled}
              onChange={(e) => setForm({ ...form, sound_alerts_enabled: e.target.checked })}
            />
            <span>Enable Optional Sound Alert Chime</span>
          </label>
        </div>
      </form>
    </div>
  );
}
