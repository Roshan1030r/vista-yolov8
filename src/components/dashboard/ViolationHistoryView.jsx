import React, { useState, useEffect, useCallback } from 'react';
import {
  Search,
  Eye,
  Download,
  Trash2,
  CheckCircle2,
  XCircle,
  ShieldCheck,
} from 'lucide-react';
import {
  listViolations,
  updateViolationStatus,
  deleteViolation,
  getViolationImageUrl,
  downloadStorageAsset,
  formatDateTime,
} from '../../services/dashboardApi';

/**
 * Violation History management with search, multi-filter controls, evidence inspection, download, and deletion.
 */
export default function ViolationHistoryView({
  cameras,
  initialSearch = '',
  onInspectViolation,
  onStatsMutated,
}) {
  const [search, setSearch] = useState(initialSearch);
  const [cameraFilter, setCameraFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [violations, setViolations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setSearch(initialSearch);
  }, [initialSearch]);

  const loadViolations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await listViolations({
        search,
        camera_id: cameraFilter,
        status: statusFilter,
        date_from: dateFrom,
        date_to: dateTo,
      });
      setViolations(res.violations || []);
    } catch (err) {
      setError(err.message || 'Unable to load violation records.');
    } finally {
      setLoading(false);
    }
  }, [search, cameraFilter, statusFilter, dateFrom, dateTo]);

  useEffect(() => {
    loadViolations();
  }, [loadViolations]);

  const handleStatusChange = async (id, nextStatus) => {
    try {
      await updateViolationStatus(id, nextStatus);
      await loadViolations();
      onStatsMutated();
    } catch (err) {
      setError(err.message || 'Failed to update status.');
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteViolation(id);
      await loadViolations();
      onStatsMutated();
    } catch (err) {
      setError(err.message || 'Failed to delete violation record.');
    }
  };

  return (
    <div className="dash-section">
      {/* Filter Toolbar */}
      <div className="dash-card filter-bar">
        <div className="filter-search">
          <Search size={15} className="filter-search__icon" />
          <input
            type="text"
            className="dash-input filter-search__input"
            placeholder="Search by ID, camera, zone, or track ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          className="dash-select"
          value={cameraFilter}
          onChange={(e) => setCameraFilter(e.target.value)}
          aria-label="Filter by camera"
        >
          <option value="">All Cameras</option>
          {cameras.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          className="dash-select"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
        >
          <option value="">All Statuses</option>
          <option value="unreviewed">Unreviewed</option>
          <option value="confirmed">Confirmed</option>
          <option value="dismissed">Dismissed</option>
        </select>

        <input
          type="date"
          className="dash-input"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          title="From date"
        />
        <input
          type="date"
          className="dash-input"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          title="To date"
        />
      </div>

      {error && <div className="dash-banner dash-banner--error">{error}</div>}

      <div className="dash-card dash-panel">
        <div className="dash-panel__head">
          <div>
            <h3 className="dash-panel__title">Violation Evidence Archive</h3>
            <p className="dash-panel__sub">
              {violations.length} matching record{violations.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>

        {loading ? (
          <div className="dash-empty-box">
            <p>Loading violation history...</p>
          </div>
        ) : violations.length === 0 ? (
          <div className="dash-empty-box">
            <ShieldCheck size={32} color="#10b981" />
            <h4>No Violations Found</h4>
            <p>
              No captured violations match your active filters. Confirmed &ldquo;No Helmet
              Detected&rdquo; events appear here automatically with evidence screenshots.
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Evidence</th>
                  <th>Date &amp; Time</th>
                  <th>Camera / Zone</th>
                  <th>Confidence</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {violations.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <img
                        src={getViolationImageUrl(v)}
                        alt={`Evidence ${v.id}`}
                        className="table-thumb"
                        onClick={() => onInspectViolation(v)}
                      />
                    </td>
                    <td>
                      <div className="table-main">{formatDateTime(v.detected_at)}</div>
                      <div className="table-sub">
                        {v.id} • {v.track_id}
                      </div>
                    </td>
                    <td>
                      <div className="table-main">{v.camera_name}</div>
                      <div className="table-sub">{v.zone}</div>
                    </td>
                    <td>
                      <span className="conf-badge">
                        {Math.round(v.confidence * 1000) / 10}%
                      </span>
                    </td>
                    <td>
                      <span className={`status-pill status-pill--${v.status}`}>{v.status}</span>
                    </td>
                    <td>
                      <div className="table-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          title="View Evidence"
                          onClick={() => onInspectViolation(v)}
                        >
                          <Eye size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn--green"
                          title="Confirm Violation"
                          onClick={() => handleStatusChange(v.id, 'confirmed')}
                        >
                          <CheckCircle2 size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Dismiss"
                          onClick={() => handleStatusChange(v.id, 'dismissed')}
                        >
                          <XCircle size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Download Screenshot"
                          onClick={() =>
                            downloadStorageAsset(
                              getViolationImageUrl(v, true),
                              v.screenshot_file || `violation-${v.id}.jpg`
                            )
                          }
                        >
                          <Download size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn--red"
                          title="Delete Violation"
                          onClick={() => handleDelete(v.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
