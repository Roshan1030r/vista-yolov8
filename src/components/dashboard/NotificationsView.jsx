import React, { useState } from 'react';
import { Bell, BellOff, Volume2, VolumeX, CheckCheck, Trash2, AlertTriangle, Check } from 'lucide-react';
import {
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  updateSettings,
  playAlertBeep,
  formatDateTime,
} from '../../services/dashboardApi';

/**
 * Notifications center with enable/disable alert toggles, optional sound alerts, and violation linking.
 */
export default function NotificationsView({
  notifications,
  unreadCount,
  settings,
  onSettingsUpdated,
  onNotificationsChanged,
  onOpenViolationById,
}) {
  const [filterUnread, setFilterUnread] = useState(false);

  const items = filterUnread
    ? notifications.filter((n) => !n.is_read)
    : notifications;

  const handleToggleSetting = async (key, value) => {
    try {
      const res = await updateSettings({ [key]: value });
      onSettingsUpdated(res.settings);
    } catch {
      // ignore
    }
  };

  const handleMarkRead = async (id) => {
    await markNotificationRead(id);
    onNotificationsChanged();
  };

  const handleMarkAllRead = async () => {
    await markAllNotificationsRead();
    onNotificationsChanged();
  };

  const handleDelete = async (id) => {
    await deleteNotification(id);
    onNotificationsChanged();
  };

  return (
    <div className="dash-section">
      <div className="dash-card live-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn dash-btn-sm ${settings?.notifications_enabled ? 'btn-console' : 'btn-glass'}`}
            onClick={() =>
              handleToggleSetting('notifications_enabled', !settings?.notifications_enabled)
            }
          >
            {settings?.notifications_enabled ? <Bell size={15} /> : <BellOff size={15} />}
            Notifications: {settings?.notifications_enabled ? 'Enabled' : 'Disabled'}
          </button>

          <button
            type="button"
            className={`btn dash-btn-sm ${settings?.sound_alerts_enabled ? 'btn-console' : 'btn-glass'}`}
            onClick={() =>
              handleToggleSetting('sound_alerts_enabled', !settings?.sound_alerts_enabled)
            }
          >
            {settings?.sound_alerts_enabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            Sound Alerts: {settings?.sound_alerts_enabled ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className="btn btn-glass dash-btn-sm"
            onClick={playAlertBeep}
          >
            Test Alert Sound
          </button>
        </div>

        <div className="live-toolbar__actions">
          <button
            type="button"
            className={`btn dash-btn-sm ${filterUnread ? 'btn-primary' : 'btn-glass'}`}
            onClick={() => setFilterUnread((p) => !p)}
          >
            Unread Only ({unreadCount})
          </button>
          <button
            type="button"
            className="btn btn-glass dash-btn-sm"
            onClick={handleMarkAllRead}
            disabled={unreadCount === 0}
          >
            <CheckCheck size={15} />
            Mark All Read
          </button>
        </div>
      </div>

      <div className="dash-card dash-panel">
        <div className="dash-panel__head">
          <div>
            <h3 className="dash-panel__title">Safety Alert Notifications</h3>
            <p className="dash-panel__sub">
              Real-time alerts generated automatically when &ldquo;No Helmet Detected&rdquo; violations are confirmed
            </p>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="dash-empty-box">
            <Bell size={30} color="#60a5fa" />
            <h4>{filterUnread ? 'No Unread Notifications' : 'No Notifications Yet'}</h4>
            <p>
              When a person without a helmet is detected during live monitoring, real-time alerts
              will be logged here.
            </p>
          </div>
        ) : (
          <div className="notifications-list">
            {items.map((n) => (
              <div
                key={n.id}
                className={`notification-row ${!n.is_read ? 'is-unread' : ''}`}
              >
                <div className="notification-row__left">
                  <div className="notification-row__icon">
                    <AlertTriangle size={17} />
                  </div>
                  <div>
                    <div className="notification-row__title">
                      {n.title} • <span>{n.camera_name}</span>
                    </div>
                    <p className="notification-row__msg">{n.message}</p>
                    <span className="notification-row__time">{formatDateTime(n.created_at)}</span>
                  </div>
                </div>

                <div className="notification-row__actions">
                  {n.violation_id && (
                    <button
                      type="button"
                      className="btn btn-glass dash-btn-xs"
                      onClick={() => onOpenViolationById(n.violation_id)}
                    >
                      View Evidence
                    </button>
                  )}
                  {!n.is_read && (
                    <button
                      type="button"
                      className="icon-btn icon-btn--green"
                      title="Mark as Read"
                      onClick={() => handleMarkRead(n.id)}
                    >
                      <Check size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn icon-btn--red"
                    title="Delete Notification"
                    onClick={() => handleDelete(n.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
