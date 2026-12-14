import React from 'react';
import { MessageSquare, RefreshCw, Search, Users } from 'lucide-react';
import type { ContactEntry } from '../../types';

interface Props {
  filteredContacts: ContactEntry[];
  contacts: ContactEntry[];
  contactSearch: string;
  setContactSearch: React.Dispatch<React.SetStateAction<string>>;
  loadingContacts: boolean;
  refreshContacts: () => void;
  onMessageContact: (number: string) => void;
}

export default function ContactsTab(props: Props) {
  const { filteredContacts, contacts, contactSearch, setContactSearch, loadingContacts, refreshContacts, onMessageContact } = props;

  return (
            <>
              <div className="section-header">
                <h2 className="section-title">Contacts ({filteredContacts.length})</h2>
                <button className="secondary" onClick={refreshContacts} disabled={loadingContacts}>
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>

              <div className="toolbar-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    aria-label="Search contacts"
                    placeholder="Search contact name or number..."
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                  />
                </div>
              </div>

              {loadingContacts && contacts.length === 0 ? (
                <div className="empty-card">Loading contacts...</div>
              ) : filteredContacts.length === 0 ? (
                <div className="empty-card">
                  {contacts.length === 0
                    ? 'No contacts found. Check that Contacts access is allowed on your phone.'
                    : 'No contacts match your search.'}
                </div>
              ) : (
                <div className="file-list">
                  {filteredContacts.map((c) => (
                    <div key={c.id} className="file-row">
                      <div className="file-main" style={{ cursor: 'default' }}>
                        <Users size={18} color="#4f8cff" />
                        <div>
                          <div className="file-name">{c.name}</div>
                          <div className="file-meta">{c.number}</div>
                        </div>
                      </div>
                      <button
                        className="secondary"
                        onClick={() => onMessageContact(c.number)}
                      >
                        <MessageSquare size={14} /> Message
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
  );
}
