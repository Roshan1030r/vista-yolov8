import React from 'react';
import {
  Users,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Camera,
  Gauge,
  Video,
  Download,
  Eye,
  Cpu,
  ArrowRight,
} from 'lucide-react';
import {
  formatDateTime,
  getViolationImageUrl,
  downloadReportFile,
} from '../../services/dashboardApi';

/**
 * Dashboard Overview displaying the 6 live KPI cards, AI model status, and recent violations.
 */
export default function OverviewView({
  overview,
  modelStatus,
  onNavigate,
  onInspectViolation,
}) {
  const stats = overview || {
    total_persons_detected: 0,
    helmet_detected: 0,
    no_helmet_detected: 0,
    total_violations: 0,
    active_cameras: 0,
    safety_compliance_percentage: 0,
    recent_violations: [],
  };

  const kpiCards = [
    {
      label: 'Total Persons Detected',
      value: stats.total_persons_detected,
      sub: 'Tracked across active sessions',
      icon: Users,
      tone: 'blue',
    },
    {
      label: 'Helmet Detected',
      value: stats.helmet_detected,
      sub: 'Compliant head protection',
      icon: ShieldCheck,
      tone: 'green',
    },
    {
      label: 'No Helmet Detected',
      value: stats.no_helmet_detected,
      sub: 'Non-compliant detections',
      icon: ShieldAlert,
      tone: 'red',
    },
    {
      label: 'Total Violations',
      value: stats.total_violations,
      sub: 'Captured evidence events',
      icon: AlertTriangle,
      tone: 'amber',
    },
    {
      label: 'Active Cameras',
      value: stats.active_cameras,
      sub: 'Currently connected feeds',
      icon: Camera,
      tone: 'cyan',
    },
    {
      label: 'Safety Compliance',
      value: `${stats.safety_compliance_percentage}%`,
      sub:
        stats.total_persons_detected > 0
          ? `${stats.helmet_detected} of ${stats.total_persons_detected} compliant`
          : 'Awaiting live detections',
      icon: Gauge,
      tone: stats.safety_compliance_percentage >= 80 || stats.total_persons_detected === 0 ? 'green' : 'red',
    },
  ];

  return (
    <div className="dash-section">
      {/* Model / Engine Readiness Banner */}
      {modelStatus && !modelStatus.ready && (
        <div className="dash-banner dash-banner--warn">
          <div className="dash-banner__left">
            <Cpu size={20} className="dash-banner__icon" />
            <div>
              <div className="dash-banner__title">
                {modelStatus.status === 'strict_yolo_offline'
                  ? 'Strict Python (.pt) Mode Active — Switch to Auto for YOLOv8 ONNX'
                  : `YOLO Helmet Model Weights Required (${modelStatus.status.toUpperCase()})`}
              </div>
              <p className="dash-banner__text">{modelStatus.error_detail}</p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary dash-btn-sm"
            onClick={() => onNavigate('settings')}
          >
            Configure Model
          </button>
        </div>
      )}

      {/* 6 KPI Metric Cards */}
      <div className="kpi-grid">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <article key={card.label} className={`dash-card kpi-card kpi-card--${card.tone}`}>
              <div className="kpi-card__top">
                <span className="kpi-card__label">{card.label}</span>
                <div className={`kpi-card__icon kpi-card__icon--${card.tone}`}>
                  <Icon size={17} />
                </div>
              </div>
              <div className="kpi-card__value">{card.value}</div>
              <div className="kpi-card__sub">{card.sub}</div>
            </article>
          );
        })}
      </div>

      {/* Quick Actions & System Summary Row */}
      <div className="overview-actions-bar dash-card">
        <div>
          <h3 className="overview-actions-bar__title">Live Helmet Monitoring &amp; Reporting</h3>
          <p className="overview-actions-bar__sub">
            Connect a laptop webcam, USB camera, or RTSP IP stream for real-time YOLO helmet
            compliance monitoring.
          </p>
        </div>
        <div className="overview-actions-bar__btns">
          <button
            type="button"
            className="btn btn-primary dash-btn-sm"
            onClick={() => onNavigate('live')}
          >
            <Video size={15} />
            Open Live Detection
          </button>
          <button
            type="button"
            className="btn btn-glass dash-btn-sm"
            onClick={() => downloadReportFile('csv', 'daily')}
          >
            <Download size={15} />
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn-glass dash-btn-sm"
            onClick={() => downloadReportFile('pdf', 'daily')}
          >
            <Download size={15} />
            Export PDF
          </button>
        </div>
      </div>

      {/* Recent Violations Panel */}
      <div className="dash-card dash-panel">
        <div className="dash-panel__head">
          <div>
            <h3 className="dash-panel__title">Recent Violations</h3>
            <p className="dash-panel__sub">
              Confirmed &ldquo;No Helmet Detected&rdquo; evidence snapshots stored in SQLite
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline dash-btn-sm"
            onClick={() => onNavigate('violations')}
          >
            View All Violations
            <ArrowRight size={14} />
          </button>
        </div>

        {stats.recent_violations.length === 0 ? (
          <div className="dash-empty-box">
            <ShieldCheck size={32} color="#10b981" />
            <h4>No Helmet Violations Recorded</h4>
            <p>
              Violations captured during live camera detection will appear here with evidence
              screenshots, camera metadata, and confidence scores.
            </p>
          </div>
        ) : (
          <div className="recent-violations-grid">
            {stats.recent_violations.map((v) => (
              <div key={v.id} className="violation-mini-card">
                <div className="violation-mini-card__thumb">
                  <img
                    src={getViolationImageUrl(v)}
                    alt={`Violation ${v.id} on ${v.camera_name}`}
                  />
                  <span className={`status-pill status-pill--${v.status}`}>{v.status}</span>
                </div>
                <div className="violation-mini-card__body">
                  <div className="violation-mini-card__cam">{v.camera_name}</div>
                  <div className="violation-mini-card__meta">
                    <span>{formatDateTime(v.detected_at)}</span>
                    <span>{Math.round(v.confidence * 1000) / 10}%</span>
                  </div>
                  <div className="violation-mini-card__actions">
                    <button
                      type="button"
                      className="btn btn-glass dash-btn-xs"
                      onClick={() => onInspectViolation(v)}
                    >
                      <Eye size={13} />
                      Inspect Evidence
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
