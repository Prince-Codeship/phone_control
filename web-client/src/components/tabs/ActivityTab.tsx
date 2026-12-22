import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { ActivityLogEntry } from '../../types';

interface Props {
  filteredActivity: ActivityLogEntry[];
  activityFilter: string;
  setActivityFilter: React.Dispatch<React.SetStateAction<string>>;
  clearActivity: () => void;
  refreshActivityLogs: () => void;
}

export default function ActivityTab(props: Props) {
  const { filteredActivity, activityFilter, setActivityFilter, clearActivity, refreshActivityLogs } = props;

  return (
            <>
              <div className="section-header">
                <h2 className="section-title">Phone activity ({filteredActivity.length})</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="secondary" onClick={clearActivity}>
                    Clear
                  </button>
                  <button className="secondary" onClick={refreshActivityLogs}>
                    <RefreshCw size={15} /> Refresh activity
                  </button>
                </div>
              </div>

              <div className="chip-group">
                {['all', 'app', 'screen', 'security', 'network', 'motion', 'call', 'sms', 'notification', 'location', 'gallery', 'power', 'camera', 'mic', 'system'].map((cat) => (
                  <button
                    key={cat}
                    className={`chip ${activityFilter === cat ? 'active' : ''}`}
                    aria-pressed={activityFilter === cat}
                    onClick={() => setActivityFilter(cat)}
                  >
                    {cat === 'all' ? 'All' : `${cat.charAt(0).toUpperCase()}${cat.slice(1)}`}
                  </button>
                ))}
              </div>

              <div className="terminal-box">
                {filteredActivity.length === 0 ? (
                  <span style={{ color: '#6b7690' }}>
                    No activity yet. Updates appear here when your phone is used or its status changes.
                  </span>
                ) : (
                  filteredActivity.map((ev) => (
                    <div key={ev.id} className="terminal-line">
                      <span className="terminal-time">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        className="terminal-tag"
                        style={{
                          color:
                            ev.category === 'motion'
                              ? '#2ecc71'
                              : ev.category === 'screen'
                              ? '#f39c12'
                              : ev.category === 'call'
                              ? '#ff7b72'
                              : '#4f8cff',
                        }}
                      >
                        [{ev.category}]
                      </span>
                      <span>{ev.message}</span>
                    </div>
                  ))
                )}
              </div>
            </>
  );
}
