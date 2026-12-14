import React from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { PhoneNotification } from '../../types';

interface Props {
  filteredNotifications: PhoneNotification[];
  notifications: PhoneNotification[];
  setNotifications: React.Dispatch<React.SetStateAction<PhoneNotification[]>>;
  refreshNotifications: () => void;
  notifSearch: string;
  setNotifSearch: React.Dispatch<React.SetStateAction<string>>;
}

export default function NotificationsTab(props: Props) {
  const { filteredNotifications, notifications, setNotifications, refreshNotifications, notifSearch, setNotifSearch } = props;

  return (
            <>
              <div className="section-header">
                <h2 className="section-title">Notifications ({filteredNotifications.length})</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="secondary" onClick={() => setNotifications([])}>
                    Clear
                  </button>
                  <button className="secondary" onClick={refreshNotifications}>
                    <RefreshCw size={15} /> Sync History
                  </button>
                </div>
              </div>

              <div className="toolbar-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    aria-label="Search notifications"
                    placeholder="Search app, title, or text..."
                    value={notifSearch}
                    onChange={(e) => setNotifSearch(e.target.value)}
                  />
                </div>
              </div>

              {filteredNotifications.length === 0 ? (
                <div className="empty-card">
                  {notifications.length === 0
                    ? 'No notifications yet. Turn on notification sync in your phone’s settings to see new notifications here.'
                    : 'No notifications match your search.'}
                </div>
              ) : (
                <div className="notif-list">
                  {filteredNotifications.map((n) => (
                    <div key={n.id} className="notif-card">
                      <div className="notif-header">
                        <span className="app-tag">{n.appName || n.packageName}</span>
                        <span>{new Date(n.timestamp).toLocaleString()}</span>
                      </div>
                      {n.title && <div className="notif-title">{n.title}</div>}
                      <div className="notif-text">{n.text}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
  );
}
