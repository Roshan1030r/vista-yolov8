import React, { useState } from 'react';
import { Plus, Trash2, Edit3, Plug, PlugZap, Camera, AlertCircle, X } from 'lucide-react';
import {
  createCamera,
  updateCamera,
  deleteCamera,
  connectCamera,
  disconnectCamera,
} from '../../services/dashboardApi';

/**
 * Camera Management CRUD & connection verification view for Browser Webcams, USB indices, and RTSP/IP streams.
 */
export default function CameraManagementView({ cameras, onCamerasChanged }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCam, setEditingCam] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    source_type: 'rtsp_ip',
    source_uri: '',
    zone: '',
  });
  const [busyId, setBusyId] = useState('');
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  const openAddModal = () => {
    setEditingCam(null);
    setFormData({
      name: '',
      source_type: 'rtsp_ip',
      source_uri: '',
      zone: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (cam) => {
    setEditingCam(cam);
    setFormData({
      name: cam.name,
      source_type: cam.source_type,
      source_uri: cam.source_uri,
      zone: cam.zone,
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFeedback({ type: '', text: '' });
    if (!formData.name.trim() || !formData.source_uri.trim() || !formData.zone.trim()) {
      setFeedback({ type: 'error', text: 'Please fill in Camera Name, Source URI/Index, and Zone.' });
      return;
    }

    try {
      if (editingCam) {
        await updateCamera(editingCam.id, formData);
        setFeedback({ type: 'ok', text: `Updated camera '${formData.name}'.` });
      } else {
        await createCamera(formData);
        setFeedback({ type: 'ok', text: `Added camera '${formData.name}'.` });
      }
      setModalOpen(false);
      await onCamerasChanged();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to save camera.' });
    }
  };

  const handleTestConnect = async (cam) => {
    setBusyId(cam.id);
    setFeedback({ type: '', text: '' });
    try {
      if (cam.status === 'connected') {
        await disconnectCamera(cam.id);
        setFeedback({ type: 'ok', text: `Disconnected '${cam.name}'.` });
      } else {
        if (cam.source_type === 'browser_webcam') {
          if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            throw new Error('Browser camera access unavailable.');
          }
          const testStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          testStream.getTracks().forEach((t) => t.stop());
        }
        const res = await connectCamera(cam.id);
        setFeedback({ type: 'ok', text: `${cam.name}: ${res.message}` });
      }
      await onCamerasChanged();
    } catch (err) {
      setFeedback({ type: 'error', text: `${cam.name}: ${err.message}` });
      await onCamerasChanged();
    } finally {
      setBusyId('');
    }
  };

  const handleDelete = async (cam) => {
    setBusyId(cam.id);
    setFeedback({ type: '', text: '' });
    try {
      await deleteCamera(cam.id);
      setFeedback({ type: 'ok', text: `Deleted '${cam.name}'.` });
      await onCamerasChanged();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Unable to delete camera.' });
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="dash-section">
      <div className="dash-card dash-panel__head-card">
        <div>
          <h3 className="dash-panel__title">Camera Management</h3>
          <p className="dash-panel__sub">
            Configure laptop webcams, local USB cameras (OpenCV index), and IP / RTSP camera streams.
          </p>
        </div>
        <button type="button" className="btn btn-primary dash-btn-sm" onClick={openAddModal}>
          <Plus size={15} />
          Add Camera
        </button>
      </div>

      {feedback.text && (
        <div
          className={`dash-banner ${
            feedback.type === 'error' ? 'dash-banner--error' : 'dash-banner--ok'
          }`}
        >
          <div className="dash-banner__left">
            <AlertCircle size={17} />
            <span>{feedback.text}</span>
          </div>
        </div>
      )}

      <div className="camera-cards-grid">
        {cameras.map((cam) => (
          <article key={cam.id} className="dash-card camera-item-card">
            <div className="camera-item-card__head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div className="camera-item-card__icon">
                  <Camera size={18} />
                </div>
                <div>
                  <h4 className="camera-item-card__name">{cam.name}</h4>
                  <span className="camera-item-card__zone">{cam.zone}</span>
                </div>
              </div>
              <span className={`cam-status-pill cam-status-pill--${cam.status}`}>
                <span className="cam-status-dot" />
                {cam.status}
              </span>
            </div>

            <div className="camera-item-card__details">
              <div>
                <span className="detail-k">Type</span>
                <span className="detail-v">
                  {cam.source_type === 'browser_webcam'
                    ? 'Browser Webcam / USB'
                    : cam.source_type === 'opencv_usb'
                      ? 'OpenCV USB Camera'
                      : 'IP / RTSP / HTTP Stream'}
                </span>
              </div>
              <div>
                <span className="detail-k">Source</span>
                <span className="detail-v detail-v--mono">{cam.source_uri}</span>
              </div>
            </div>

            {cam.last_error && (
              <p className="camera-item-card__err">{cam.last_error}</p>
            )}

            <div className="camera-item-card__actions">
              <button
                type="button"
                className="btn btn-console dash-btn-xs"
                onClick={() => handleTestConnect(cam)}
                disabled={busyId === cam.id}
              >
                {cam.status === 'connected' ? (
                  <>
                    <Plug size={13} /> Disconnect
                  </>
                ) : (
                  <>
                    <PlugZap size={13} /> {busyId === cam.id ? 'Testing...' : 'Test / Connect'}
                  </>
                )}
              </button>
              <button
                type="button"
                className="btn btn-glass dash-btn-xs"
                onClick={() => openEditModal(cam)}
              >
                <Edit3 size={13} /> Edit
              </button>
              <button
                type="button"
                className="btn btn-danger-outline dash-btn-xs"
                onClick={() => handleDelete(cam)}
                disabled={busyId === cam.id}
              >
                <Trash2 size={13} /> Delete
              </button>
            </div>
          </article>
        ))}
      </div>

      {modalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setModalOpen(false)}>
          <div className="modal-box modal-box--narrow" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">{editingCam ? 'Edit Camera' : 'Add New Camera'}</h3>
              <button type="button" className="modal-close" onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <form className="contact__form" onSubmit={handleSave}>
                <div className="form-field">
                  <label className="form-label" htmlFor="cam-name">
                    Camera Name
                  </label>
                  <input
                    id="cam-name"
                    className="form-input"
                    placeholder="e.g., Assembly Gate IP Cam"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  />
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="cam-type">
                    Camera Source Type
                  </label>
                  <select
                    id="cam-type"
                    className="form-select"
                    value={formData.source_type}
                    onChange={(e) => {
                      const nextType = e.target.value;
                      setFormData({
                        ...formData,
                        source_type: nextType,
                        source_uri:
                          nextType === 'browser_webcam'
                            ? 'default'
                            : nextType === 'opencv_usb'
                              ? '0'
                              : '',
                      });
                    }}
                  >
                    <option value="browser_webcam">Browser Webcam / Laptop / USB (WebRTC)</option>
                    <option value="opencv_usb">USB Camera (OpenCV Device Index)</option>
                    <option value="rtsp_ip">IP Camera (RTSP / HTTP Stream URL)</option>
                  </select>
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="cam-uri">
                    {formData.source_type === 'opencv_usb'
                      ? 'Device Index (e.g. 0 or 1)'
                      : formData.source_type === 'rtsp_ip'
                        ? 'RTSP / HTTP Stream URL'
                        : 'Browser Device Identifier'}
                  </label>
                  <input
                    id="cam-uri"
                    className="form-input"
                    placeholder={
                      formData.source_type === 'opencv_usb'
                        ? '0'
                        : formData.source_type === 'rtsp_ip'
                          ? 'rtsp://admin:password@192.168.1.50:554/stream1'
                          : 'default'
                    }
                    value={formData.source_uri}
                    onChange={(e) => setFormData({ ...formData, source_uri: e.target.value })}
                  />
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="cam-zone">
                    Location / Zone
                  </label>
                  <input
                    id="cam-zone"
                    className="form-input"
                    placeholder="e.g., Workshop Bay A"
                    value={formData.zone}
                    onChange={(e) => setFormData({ ...formData, zone: e.target.value })}
                  />
                </div>

                <button type="submit" className="btn btn-primary">
                  {editingCam ? 'Save Changes' : 'Create Camera'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
