import React from 'react';
import { RefreshCw, Search, Send } from 'lucide-react';
import type { SmsEntry } from '../../types';

interface Props {
  filteredSms: SmsEntry[];
  smsList: SmsEntry[];
  smsSearch: string;
  setSmsSearch: React.Dispatch<React.SetStateAction<string>>;
  loadingSms: boolean;
  refreshSms: () => void;
  smsTo: string;
  setSmsTo: React.Dispatch<React.SetStateAction<string>>;
  smsBody: string;
  setSmsBody: React.Dispatch<React.SetStateAction<string>>;
  sendCmd: (payload: Record<string, unknown>) => void;
}

export default function MessagesTab(props: Props) {
  const { filteredSms, smsList, smsSearch, setSmsSearch, loadingSms, refreshSms, smsTo, setSmsTo, smsBody, setSmsBody, sendCmd } = props;

  return (
            <>
              <div className="section-header">
                <h2 className="section-title">Text messages ({filteredSms.length})</h2>
                <button className="secondary" onClick={refreshSms} disabled={loadingSms}>
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>

              <form
                className="notif-card"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendCmd({ type: 'send_sms', address: smsTo.trim(), body: smsBody.trim() });
                }}
                style={{ gap: 10 }}
              >
                <strong style={{ fontSize: '0.92rem' }}>Send a text message</strong>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    aria-label="Recipient phone number"
                    placeholder="Phone number (for example, +1 234 567 890)"
                    value={smsTo}
                    onChange={(e) => setSmsTo(e.target.value)}
                    style={{ flex: '1 1 200px' }}
                  />
                  <input
                    type="text"
                    aria-label="Text message"
                    placeholder="Write a message…"
                    value={smsBody}
                    onChange={(e) => setSmsBody(e.target.value)}
                    style={{ flex: '2 1 320px' }}
                  />
                  <button type="submit">
                    <Send size={15} /> Send message
                  </button>
                </div>
              </form>

              <div className="toolbar-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    aria-label="Search text messages"
                    placeholder="Search number or text..."
                    value={smsSearch}
                    onChange={(e) => setSmsSearch(e.target.value)}
                  />
                </div>
              </div>

              {loadingSms && smsList.length === 0 ? (
                <div className="empty-card">Loading text messages...</div>
              ) : filteredSms.length === 0 ? (
                <div className="empty-card">
                  {smsList.length === 0
                    ? 'No messages found. Check that message access is allowed on your phone.'
                    : 'No messages match your search.'}
                </div>
              ) : (
                <div className="notif-list">
                  {filteredSms.map((s) => (
                    <div key={s.id} className="notif-card">
                      <div className="notif-header">
                        <span className="app-tag">
                          {s.box === 'sent' ? 'Sent to ' : 'From '}
                          {s.address}
                        </span>
                        <span>{new Date(s.date).toLocaleString()}</span>
                      </div>
                      <div className="notif-text">{s.body}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
  );
}
