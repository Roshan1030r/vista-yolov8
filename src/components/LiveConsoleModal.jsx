import React, { useState, useEffect, useRef } from 'react';
import { X, Camera, CameraOff, Check, ShieldAlert, Activity } from 'lucide-react';
import heroFeedImg from '../assets/vista-hero-feed.jpg';
import { CONSOLE_ACTIONS } from '../data/vistaData';
import './Modals.css';

/**
 * Interactive VISTA Live Console modal allowing simulated gesture testing,
 * optional live webcam feed preview, and human verification of suspicious alerts.
 */
export default function LiveConsoleModal({ isOpen, onClose }) {
  const [selectedAction, setSelectedAction] = useState(CONSOLE_ACTIONS[0]);
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamError, setWebcamError] = useState('');
  const [eventLog, setEventLog] = useState([
    'Pipeline initialized in browser simulation mode.',
    'Gesture mapping profile: Standard Touchless Control.',
  ]);
  const [pendingAlert, setPendingAlert] = useState(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const stopWebcam = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setWebcamActive(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopWebcam();
      return undefined;
    }
    const handleEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      stopWebcam();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toggleWebcam = async () => {
    if (webcamActive) {
      stopWebcam();
      setEventLog((prev) => ['Webcam preview paused. Returned to UI preview frame.', ...prev.slice(0, 5)]);
      return;
    }
    setWebcamError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setWebcamError('Camera API unavailable in this browser context.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      streamRef.current = stream;
      setWebcamActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 50);
      setEventLog((prev) => ['Local webcam preview active (client-side only).', ...prev.slice(0, 5)]);
    } catch {
      setWebcamError('Camera permission denied or no webcam device found.');
    }
  };

  const triggerAction = (item) => {
    setSelectedAction(item);
    const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false });
    setEventLog((prev) => [
      `[${stamp}] ${item.gesture} -> ${item.action}`,
      ...prev.slice(0, 5),
    ]);

    if (item.behavior === 'SUSPICIOUS') {
      setPendingAlert({
        id: Date.now(),
        timestamp: stamp,
        pattern: 'Persistent erratic movement sequence detected',
      });
    }
  };

  const resolveAlert = (resolution) => {
    const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false });
    setEventLog((prev) => [
      `[${stamp}] Operator verification: ${resolution}`,
      ...prev.slice(0, 5),
    ]);
    setPendingAlert(null);
    if (resolution === 'Dismissed as Normal') {
      setSelectedAction(CONSOLE_ACTIONS[0]);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-console-title"
      onClick={onClose}
    >
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Activity size={18} color="#00B4FF" />
            <h2 id="live-console-title" className="modal-title">
              VISTA Interactive Console
            </h2>
            <span className="modal-tag">FRONTEND SIMULATION</span>
          </div>
          <button type="button" className="modal-close" aria-label="Close modal" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="console-grid">
            {/* Viewport + Simulation Controls */}
            <div>
              <div className="console-stage">
                {webcamActive ? (
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="console-stage__video"
                  />
                ) : (
                  <img
                    src={heroFeedImg}
                    alt="Simulated camera input preview"
                    className="console-stage__img"
                  />
                )}

                <div
                  className="console-cursor-dot"
                  style={{
                    left: `${selectedAction.coords.x}%`,
                    top: `${selectedAction.coords.y}%`,
                    borderColor: selectedAction.behavior === 'SUSPICIOUS' ? '#ef4444' : '#00b4ff',
                  }}
                />

                <div className="console-stage__hud">
                  <span>STATUS: LIVE</span>
                  <span>GESTURE: {selectedAction.gesture}</span>
                  <span
                    style={{
                      color: selectedAction.behavior === 'SUSPICIOUS' ? '#f87171' : '#34d399',
                    }}
                  >
                    BEHAVIOR: {selectedAction.behavior}
                  </span>
                  <span>CONFIDENCE: {selectedAction.confidence}</span>
                </div>
              </div>

              {webcamError && (
                <p style={{ color: '#f87171', fontSize: '0.8rem', marginTop: '8px' }}>
                  {webcamError}
                </p>
              )}

              <div className="console-controls">
                {CONSOLE_ACTIONS.map((item) => {
                  const isActive = selectedAction.id === item.id;
                  const isSuspicious = item.behavior === 'SUSPICIOUS';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`console-btn ${isActive ? 'console-btn--active' : ''} ${
                        isSuspicious ? 'console-btn--danger' : ''
                      }`}
                      onClick={() => triggerAction(item)}
                    >
                      {item.gesture}
                    </button>
                  );
                })}
                <button type="button" className="console-btn" onClick={toggleWebcam}>
                  {webcamActive ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <CameraOff size={14} /> Stop Camera
                    </span>
                  ) : (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Camera size={14} /> Test Browser Camera
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Telemetry Sidebar + Human Alert Review */}
            <div className="console-sidebar">
              <div className="console-panel">
                <div className="console-panel__title">Mapped Touchless Action</div>
                <p style={{ fontSize: '0.9rem', fontWeight: 600, color: '#ffffff' }}>
                  {selectedAction.action}
                </p>
                <p style={{ fontSize: '0.78rem', color: '#94a3b8', marginTop: '4px' }}>
                  Click any gesture preset on the left to preview cursor mapping and behavior state
                  transitions.
                </p>
              </div>

              {pendingAlert && (
                <div className="alert-verify-card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fca5a5' }}>
                    <ShieldAlert size={16} />
                    <strong style={{ fontSize: '0.84rem' }}>
                      SUSPICIOUS PATTERN ({pendingAlert.timestamp})
                    </strong>
                  </div>
                  <p style={{ fontSize: '0.8rem', color: '#fecaca' }}>
                    {pendingAlert.pattern}. Subject to human verification:
                  </p>
                  <div className="alert-verify-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                      onClick={() => resolveAlert('Confirmed Incident Alert')}
                    >
                      <Check size={14} /> Verify Alert
                    </button>
                    <button
                      type="button"
                      className="btn btn-glass"
                      style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                      onClick={() => resolveAlert('Dismissed as Normal')}
                    >
                      Mark Normal
                    </button>
                  </div>
                </div>
              )}

              <div className="console-panel" style={{ flex: 1 }}>
                <div className="console-panel__title">Event Log (SQLite Schema Preview)</div>
                <div className="console-log-list">
                  {eventLog.map((entry, idx) => (
                    <div key={idx} className="console-log-item">
                      {entry}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
