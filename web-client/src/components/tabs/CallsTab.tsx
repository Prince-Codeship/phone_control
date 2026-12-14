import React from 'react';
import { PhoneIncoming, PhoneMissed, PhoneOutgoing, RefreshCw, Search } from 'lucide-react';
import type { CallLogEntry } from '../../types';

interface Props {
  filteredCalls: CallLogEntry[];
  callLogs: CallLogEntry[];
  callSearch: string;
  setCallSearch: React.Dispatch<React.SetStateAction<string>>;
  loadingCalls: boolean;
  refreshCallLogs: () => void;
}

function formatDuration(sec: number): string {
  const minutes = Math.floor(sec / 60);
  const seconds = sec % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export default function CallsTab(props: Props) {
  const { filteredCalls, callLogs, callSearch, setCallSearch, loadingCalls, refreshCallLogs } = props;

  return (
            <>
              <div className="section-header">
                        <h2 className="section-title">Calls ({filteredCalls.length})</h2>
                <button className="secondary" onClick={refreshCallLogs} disabled={loadingCalls}>
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>

              <div className="toolbar-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    aria-label="Search call logs"
                    placeholder="Search name, number, or type..."
                    value={callSearch}
                    onChange={(e) => setCallSearch(e.target.value)}
                  />
                </div>
              </div>

              {loadingCalls && callLogs.length === 0 ? (
                <div className="empty-card">Loading call logs from your phone...</div>
              ) : filteredCalls.length === 0 ? (
                <div className="empty-card">
                  {callLogs.length === 0
                    ? 'No call logs found. Allow call log access in your phone’s settings to view calls.'
                    : 'No calls match your search.'}
                </div>
              ) : (
                <div className="file-list">
                  {filteredCalls.map((c) => (
                    <div key={c.id} className="file-row">
                      <div className="file-main" style={{ cursor: 'default' }}>
                        {c.callType === 'incoming' ? (
                          <PhoneIncoming size={18} color="#2ecc71" />
                        ) : c.callType === 'outgoing' ? (
                          <PhoneOutgoing size={18} color="#4f8cff" />
                        ) : (
                          <PhoneMissed size={18} color="#e74c3c" />
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div className="file-name">{c.name ? `${c.name} (${c.number})` : c.number}</div>
                          <div className="file-meta">
                            {c.callType.toUpperCase()} &bull; {formatDuration(c.duration)}
                          </div>
                        </div>
                      </div>
                      <span className="file-meta">{new Date(c.date).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
  );
}
