import React, { useState, useEffect, useCallback } from 'react';
import { Download, BarChart3, ShieldCheck } from 'lucide-react';
import { getAnalyticsSummary, downloadReportFile } from '../../services/dashboardApi';

/**
 * Reports and Analytics view with Daily/Weekly/Monthly SQLite stats, SVG compliance charts, and PDF/CSV downloads.
 */
export default function ReportsAnalyticsView() {
  const [period, setPeriod] = useState('daily');
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState('');
  const [error, setError] = useState('');

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getAnalyticsSummary(period);
      setSummary(data);
    } catch (err) {
      setError(err.message || 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const handleExport = async (format) => {
    setDownloading(format);
    setError('');
    try {
      await downloadReportFile(format, period);
    } catch (err) {
      setError(err.message || `Unable to export ${format.toUpperCase()} report.`);
    } finally {
      setDownloading('');
    }
  };

  const totals = summary?.totals || {
    total_persons_detected: 0,
    helmet_detected: 0,
    no_helmet_detected: 0,
    total_violations: 0,
    safety_compliance_percentage: 0,
  };
  const series = summary?.series || [];
  const byCamera = summary?.by_camera || [];

  const maxBucketTotal = Math.max(
    1,
    ...series.map((d) => (d.helmets || 0) + (d.no_helmets || 0))
  );

  // Compliance gauge math
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const pct = Math.max(0, Math.min(100, totals.safety_compliance_percentage || 0));
  const strokeDashoffset = circumference - (pct / 100) * circumference;

  return (
    <div className="dash-section">
      {/* Toolbar */}
      <div className="dash-card live-toolbar">
        <div className="period-tabs" role="tablist" aria-label="Analytics Period">
          {['daily', 'weekly', 'monthly'].map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={period === p}
              className={`period-tab ${period === p ? 'is-active' : ''}`}
              onClick={() => setPeriod(p)}
            >
              {p.charAt(0).toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>

        <div className="live-toolbar__actions">
          <button
            type="button"
            className="btn btn-glass dash-btn-sm"
            onClick={() => handleExport('csv')}
            disabled={downloading === 'csv'}
          >
            <Download size={15} />
            {downloading === 'csv' ? 'Exporting CSV...' : 'Download CSV'}
          </button>
          <button
            type="button"
            className="btn btn-primary dash-btn-sm"
            onClick={() => handleExport('pdf')}
            disabled={downloading === 'pdf'}
          >
            <Download size={15} />
            {downloading === 'pdf' ? 'Generating PDF...' : 'Download PDF'}
          </button>
        </div>
      </div>

      {error && <div className="dash-banner dash-banner--error">{error}</div>}

      {/* Period Totals */}
      <div className="analytics-kpi-row">
        <div className="dash-card analytics-stat">
          <span className="kpi-card__label">Persons Detected ({period})</span>
          <span className="kpi-card__value">{totals.total_persons_detected}</span>
        </div>
        <div className="dash-card analytics-stat">
          <span className="kpi-card__label">Helmet Detected</span>
          <span className="kpi-card__value" style={{ color: '#34d399' }}>
            {totals.helmet_detected}
          </span>
        </div>
        <div className="dash-card analytics-stat">
          <span className="kpi-card__label">No Helmet Detected</span>
          <span className="kpi-card__value" style={{ color: '#f87171' }}>
            {totals.no_helmet_detected}
          </span>
        </div>
        <div className="dash-card analytics-stat">
          <span className="kpi-card__label">Violations Logged</span>
          <span className="kpi-card__value" style={{ color: '#fbbf24' }}>
            {totals.total_violations}
          </span>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="analytics-charts-grid">
        {/* Bar Chart */}
        <div className="dash-card dash-panel">
          <div className="dash-panel__head">
            <div>
              <h3 className="dash-panel__title">Helmet Compliance &amp; Violation Trend</h3>
              <p className="dash-panel__sub">
                Real database detections grouped by {period} intervals
              </p>
            </div>
            <div className="chart-legend">
              <span className="legend-dot legend-dot--green">Helmet Detected</span>
              <span className="legend-dot legend-dot--red">No Helmet</span>
            </div>
          </div>

          {loading ? (
            <div className="dash-empty-box">Loading chart data...</div>
          ) : series.length === 0 ? (
            <div className="dash-empty-box">
              <BarChart3 size={32} color="#3b82f6" />
              <h4>No Detection Data for This Period</h4>
              <p>
                Connect a camera and run AI Helmet Detection to populate {period} compliance and
                violation charts.
              </p>
            </div>
          ) : (
            <div className="svg-chart-wrap">
              <svg
                viewBox={`0 0 ${Math.max(520, series.length * 64)} 240`}
                className="analytics-bar-svg"
                role="img"
                aria-label="Helmet detection vs violation chart"
              >
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const y = 195 - t * 155;
                  return (
                    <line
                      key={t}
                      x1="36"
                      y1={y}
                      x2={Math.max(500, series.length * 64 - 14)}
                      y2={y}
                      stroke="rgba(148,163,184,0.14)"
                      strokeDasharray="4 4"
                    />
                  );
                })}

                {series.map((item, idx) => {
                  const x = 48 + idx * 60;
                  const hHeight = (item.helmets / maxBucketTotal) * 155;
                  const nhHeight = (item.no_helmets / maxBucketTotal) * 155;
                  return (
                    <g key={item.label}>
                      <rect
                        x={x}
                        y={195 - hHeight}
                        width="18"
                        height={Math.max(2, hHeight)}
                        rx="4"
                        fill="#10B981"
                      >
                        <title>{`${item.label}: ${item.helmets} Helmet Detected`}</title>
                      </rect>
                      <rect
                        x={x + 22}
                        y={195 - nhHeight}
                        width="18"
                        height={Math.max(2, nhHeight)}
                        rx="4"
                        fill="#EF4444"
                      >
                        <title>{`${item.label}: ${item.no_helmets} No Helmet Detected`}</title>
                      </rect>
                      <text
                        x={x + 20}
                        y="216"
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="10"
                      >
                        {item.label.slice(-5)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </div>

        {/* Compliance Gauge & By Camera */}
        <div className="dash-card dash-panel">
          <h3 className="dash-panel__title" style={{ marginBottom: 14 }}>
            Safety Compliance Gauge
          </h3>
          <div className="gauge-wrap">
            <svg width="150" height="150" viewBox="0 0 150 150">
              <circle
                cx="75"
                cy="75"
                r={radius}
                fill="none"
                stroke="rgba(148,163,184,0.16)"
                strokeWidth="13"
              />
              <circle
                cx="75"
                cy="75"
                r={radius}
                fill="none"
                stroke={pct >= 80 || totals.total_persons_detected === 0 ? '#10B981' : '#EF4444'}
                strokeWidth="13"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                transform="rotate(-90 75 75)"
              />
              <text
                x="75"
                y="72"
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="24"
                fontWeight="800"
              >
                {totals.safety_compliance_percentage}%
              </text>
              <text
                x="75"
                y="93"
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="10"
              >
                COMPLIANCE
              </text>
            </svg>
          </div>

          <div style={{ marginTop: 18 }}>
            <h4 className="dash-panel__sub" style={{ marginBottom: 10 }}>
              Violations by Camera
            </h4>
            {byCamera.length === 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#94a3b8', fontSize: '0.84rem' }}>
                <ShieldCheck size={16} color="#10b981" />
                <span>No camera violations recorded in this period.</span>
              </div>
            ) : (
              <div className="cam-breakdown-list">
                {byCamera.map((c) => (
                  <div key={c.camera_name} className="cam-breakdown-item">
                    <span>{c.camera_name}</span>
                    <strong>
                      {c.violations} ({c.avg_confidence}% avg)
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
