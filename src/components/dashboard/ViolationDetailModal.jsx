import React from 'react';
import { X, Download, CheckCircle2, XCircle, Trash2 } from 'lucide-react';
import {
  getViolationImageUrl,
  downloadStorageAsset,
  formatDateTime,
  updateViolationStatus,
  deleteViolation,
} from '../../services/dashboardApi';

/**
 * Lightbox modal displaying full-resolution violation evidence screenshot and metadata.
 */
export default function ViolationDetailModal({ violation, onClose, onUpdated }) {
  if (!violation) return null;

  const handleStatus = async (status) => {
    await updateViolationStatus(violation.id, status);
    await onUpdated();
    onClose();
  };

  const handleDelete = async () => {
    await deleteViolation(violation.id);
    await onUpdated();
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <h3 className="modal-title">Violation Evidence — {violation.id}</h3>
            <span className={`status-pill status-pill--${violation.status}`}>
              {violation.status}
            </span>
          </div>
          <button type="button" className="modal-close" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="evidence-modal-grid">
            <div className="evidence-modal-img-wrap">
              <img
                src={getViolationImageUrl(violation)}
                alt={`Violation ${violation.id}`}
                className="evidence-modal-img"
              />
            </div>

            <div className="evidence-modal-meta">
              <div className="model-diag-list">
                <div>
                  <span className="detail-k">Camera</span>
                  <span className="detail-v">{violation.camera_name}</span>
                </div>
                <div>
                  <span className="detail-k">Zone</span>
                  <span className="detail-v">{violation.zone}</span>
                </div>
                <div>
                  <span className="detail-k">Detected At</span>
                  <span className="detail-v">{formatDateTime(violation.detected_at)}</span>
                </div>
                <div>
                  <span className="detail-k">Confidence</span>
                  <span className="detail-v">
                    {Math.round(violation.confidence * 1000) / 10}%
                  </span>
                </div>
                <div>
                  <span className="detail-k">Track ID</span>
                  <span className="detail-v detail-v--mono">{violation.track_id}</span>
                </div>
              </div>

              <div className="evidence-modal-actions">
                <button
                  type="button"
                  className="btn btn-primary dash-btn-sm"
                  onClick={() =>
                    downloadStorageAsset(
                      getViolationImageUrl(violation, true),
                      violation.screenshot_file || `violation-${violation.id}.jpg`
                    )
                  }
                >
                  <Download size={15} />
                  Download Image
                </button>
                <button
                  type="button"
                  className="btn btn-console dash-btn-sm"
                  onClick={() => handleStatus('confirmed')}
                >
                  <CheckCircle2 size={15} />
                  Confirm Violation
                </button>
                <button
                  type="button"
                  className="btn btn-glass dash-btn-sm"
                  onClick={() => handleStatus('dismissed')}
                >
                  <XCircle size={15} />
                  Dismiss
                </button>
                <button
                  type="button"
                  className="btn btn-danger-outline dash-btn-sm"
                  onClick={handleDelete}
                >
                  <Trash2 size={15} />
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
