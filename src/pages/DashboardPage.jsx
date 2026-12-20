import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  LayoutDashboard,
  Video,
  Camera,
  AlertTriangle,
  BarChart3,
  Bell,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Menu,
  Search,
  Cpu,
} from 'lucide-react';
import VistaLogo from '../components/VistaLogo';
import OverviewView from '../components/dashboard/OverviewView';
import LiveDetectionView from '../components/dashboard/LiveDetectionView';
import CameraManagementView from '../components/dashboard/CameraManagementView';
import ViolationHistoryView from '../components/dashboard/ViolationHistoryView';
import ReportsAnalyticsView from '../components/dashboard/ReportsAnalyticsView';
import NotificationsView from '../components/dashboard/NotificationsView';
import SettingsView from '../components/dashboard/SettingsView';
import ViolationDetailModal from '../components/dashboard/ViolationDetailModal';
import {
  getOverview,
  listCameras,
  listNotifications,
  listViolations,
  getSettings,
  getModelStatus,
  markAllNotificationsRead,
  playAlertBeep,
  formatDateTime,
} from '../services/dashboardApi';
import '../components/Modals.css';
import './DashboardPage.css';

const NAV_ITEMS = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'live', label: 'Live Detection', icon: Video },
  { id: 'cameras', label: 'Camera Management', icon: Camera },
  { id: 'violations', label: 'Violation History', icon: AlertTriangle },
  { id: 'analytics', label: 'Reports and Analytics', icon: BarChart3 },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const VIEW_TITLES = {
  overview: 'Dashboard Overview',
  live: 'Live AI Helmet Detection',
  cameras: 'Camera Management',
  violations: 'Violation History',
  analytics: 'Reports and Analytics',
  notifications: 'Notifications Center',
  settings: 'Settings & Model Setup',
};

function getInitials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Authenticated VISTA AI Helmet Detection Dashboard featuring collapsible sidebar,
 * live top bar, real camera & YOLO integration, violations archive, analytics, and settings.
 */
export default function DashboardPage({ user, onLogout }) {
  const [activeView, setActiveView] = useState('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);

  const [overview, setOverview] = useState(null);
  const [cameras, setCameras] = useState([]);
  const [modelStatus, setModelStatus] = useState(null);
  const [notificationsData, setNotificationsData] = useState({ items: [], unread_count: 0 });
  const [settings, setSettings] = useState(null);
  const [inspectedViolation, setInspectedViolation] = useState(null);

  const prevUnreadRef = useRef(0);

  const refreshAll = useCallback(async () => {
    try {
      const [ov, camRes, ntfRes, setRes, modRes] = await Promise.all([
        getOverview(),
        listCameras(),
        listNotifications(),
        getSettings(),
        getModelStatus(),
      ]);
      setOverview(ov);
      setCameras(camRes.cameras || []);
      setNotificationsData(ntfRes || { items: [], unread_count: 0 });
      setSettings(setRes.settings || null);
      setModelStatus(modRes || ov.model_status || null);
      prevUnreadRef.current = ntfRes?.unread_count || 0;
    } catch {
      // Transient fetch failures do not break layout
    }
  }, []);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 10000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  const handleDetectionEvents = useCallback(
    async (newViolations, newNotifications) => {
      if (
        (newNotifications?.length > 0 || newViolations?.length > 0) &&
        settings?.sound_alerts_enabled
      ) {
        playAlertBeep();
      }
      await refreshAll();
    },
    [refreshAll, settings?.sound_alerts_enabled]
  );

  const handleSelectNav = (viewId) => {
    setActiveView(viewId);
    setMobileMenuOpen(false);
    setBellOpen(false);
  };

  const handleLogoutClick = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      setActiveView('violations');
    }
  };

  const handleOpenViolationById = async (violationId) => {
    const found = (overview?.recent_violations || []).find((v) => v.id === violationId);
    if (found) {
      setInspectedViolation(found);
      return;
    }
    try {
      const res = await listViolations({ search: violationId, limit: 1 });
      if (res.violations && res.violations.length > 0) {
        setInspectedViolation(res.violations[0]);
        return;
      }
    } catch {
      // fall through to violations view
    }
    setActiveView('violations');
  };

  const unreadCount = notificationsData.unread_count || 0;
  const activeCamCount = cameras.filter((c) => c.status === 'connected').length;

  return (
    <div className="dash-layout">
      {mobileMenuOpen && (
        <div
          className="dash-sidebar-overlay"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Collapsible Sidebar */}
      <aside
        className={`dash-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''} ${
          mobileMenuOpen ? 'is-mobile-open' : ''
        }`}
        aria-label="Dashboard Navigation"
      >
        <div className="dash-sidebar__top">
          <VistaLogo size={32} showWordmark={!sidebarCollapsed} />
          <button
            type="button"
            className="dash-collapse-btn"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setSidebarCollapsed((p) => !p)}
          >
            {sidebarCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </button>
        </div>

        <nav className="dash-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`dash-nav__item ${isActive ? 'is-active' : ''}`}
                onClick={() => handleSelectNav(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
              >
                <span className="dash-nav__left">
                  <Icon size={18} style={{ flexShrink: 0 }} />
                  {!sidebarCollapsed && <span className="dash-nav__label">{item.label}</span>}
                </span>

                {!sidebarCollapsed && item.id === 'live' && activeCamCount > 0 && (
                  <span className="dash-nav__badge dash-nav__badge--live">LIVE</span>
                )}
                {!sidebarCollapsed && item.id === 'notifications' && unreadCount > 0 && (
                  <span className="dash-nav__badge">{unreadCount}</span>
                )}
                {!sidebarCollapsed &&
                  item.id === 'violations' &&
                  (overview?.total_violations || 0) > 0 && (
                    <span className="dash-nav__badge">{overview.total_violations}</span>
                  )}
              </button>
            );
          })}
        </nav>

        <div className="dash-sidebar__footer">
          <button
            type="button"
            className="dash-nav__item dash-nav__item--logout"
            onClick={handleLogoutClick}
            disabled={loggingOut}
            title={sidebarCollapsed ? 'Logout' : undefined}
          >
            <span className="dash-nav__left">
              <LogOut size={18} style={{ flexShrink: 0 }} />
              {!sidebarCollapsed && (
                <span className="dash-nav__label">
                  {loggingOut ? 'Logging out...' : 'Logout'}
                </span>
              )}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="dash-main-wrap">
        <header className="dash-topbar">
          <div className="dash-topbar__left">
            <button
              type="button"
              className="dash-mobile-menu-btn"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Menu size={18} />
            </button>
            <h1 className="dash-topbar__title">{VIEW_TITLES[activeView]}</h1>
          </div>

          <div className="dash-topbar__search">
            <Search size={15} className="dash-topbar__search-icon" />
            <input
              type="text"
              placeholder="Search violations or cameras..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
          </div>

          <div className="dash-topbar__right">
            <button
              type="button"
              className={`dash-model-chip ${
                modelStatus?.active_engine === 'yolo' ||
                modelStatus?.active_engine === 'yolov8_onnx'
                  ? 'is-ready'
                  : 'is-missing'
              }`}
              onClick={() => handleSelectNav('settings')}
            >
              <Cpu size={14} />
              <span>
                {modelStatus?.active_engine === 'yolo'
                  ? 'YOLOv8 (.pt) Ready'
                  : modelStatus?.active_engine === 'yolov8_onnx'
                    ? 'YOLOv8 (100e) Active'
                    : 'Model Setup Needed'}
              </span>
            </button>

            <div className="dash-bell-wrap">
              <button
                type="button"
                className="dash-bell-btn"
                aria-label="Toggle Notifications"
                onClick={() => setBellOpen((p) => !p)}
              >
                <Bell size={18} />
                {unreadCount > 0 && <span className="dash-bell-badge">{unreadCount}</span>}
              </button>

              {bellOpen && (
                <div className="dash-popover">
                  <div className="dash-popover__head">
                    <span>Notifications ({unreadCount} unread)</span>
                    <button
                      type="button"
                      style={{ color: '#60a5fa', fontSize: '0.76rem' }}
                      onClick={async () => {
                        await markAllNotificationsRead();
                        await refreshAll();
                      }}
                    >
                      Mark all read
                    </button>
                  </div>
                  {(notificationsData.items || []).slice(0, 4).length === 0 ? (
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      No safety alerts recorded yet.
                    </p>
                  ) : (
                    (notificationsData.items || []).slice(0, 4).map((n) => (
                      <div key={n.id} className="dash-popover__item">
                        <div style={{ fontWeight: 700, color: '#fca5a5' }}>{n.title}</div>
                        <div style={{ color: '#cbd5e1', marginTop: 2 }}>{n.message}</div>
                        <div style={{ color: '#64748b', marginTop: 3, fontSize: '0.68rem' }}>
                          {formatDateTime(n.created_at)}
                        </div>
                      </div>
                    ))
                  )}
                  <button
                    type="button"
                    className="btn btn-glass dash-btn-xs"
                    style={{ width: '100%', marginTop: 6 }}
                    onClick={() => handleSelectNav('notifications')}
                  >
                    Open Notifications Center
                  </button>
                </div>
              )}
            </div>

            <div className="dash-profile-pill" title={user.email}>
              <span className="dash-avatar">{getInitials(user.full_name)}</span>
              <div className="dash-profile-meta">
                <span className="dash-profile-name">{user.full_name}</span>
                <span className="dash-profile-email">{user.email}</span>
              </div>
            </div>
          </div>
        </header>

        <main className="dash-content">
          {activeView === 'overview' && (
            <OverviewView
              overview={overview}
              modelStatus={modelStatus}
              onNavigate={handleSelectNav}
              onInspectViolation={setInspectedViolation}
            />
          )}

          {activeView === 'live' && (
            <LiveDetectionView
              cameras={cameras}
              modelStatus={modelStatus}
              onModelUpdated={setModelStatus}
              onCamerasChanged={refreshAll}
              onDetectionEvents={handleDetectionEvents}
              onNavigateSettings={() => handleSelectNav('settings')}
              onInspectViolation={setInspectedViolation}
            />
          )}

          {activeView === 'cameras' && (
            <CameraManagementView cameras={cameras} onCamerasChanged={refreshAll} />
          )}

          {activeView === 'violations' && (
            <ViolationHistoryView
              cameras={cameras}
              initialSearch={searchQuery}
              onInspectViolation={setInspectedViolation}
              onStatsMutated={refreshAll}
            />
          )}

          {activeView === 'analytics' && <ReportsAnalyticsView />}

          {activeView === 'notifications' && (
            <NotificationsView
              notifications={notificationsData.items || []}
              unreadCount={unreadCount}
              settings={settings}
              onSettingsUpdated={setSettings}
              onNotificationsChanged={refreshAll}
              onOpenViolationById={handleOpenViolationById}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              user={user}
              settings={settings}
              modelStatus={modelStatus}
              onSettingsUpdated={setSettings}
              onModelUpdated={setModelStatus}
            />
          )}
        </main>
      </div>

      <ViolationDetailModal
        violation={inspectedViolation}
        onClose={() => setInspectedViolation(null)}
        onUpdated={refreshAll}
      />
    </div>
  );
}
