import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  Camera,
  Folder,
  Film,
  Image as ImageIcon,
  MapPin,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  Phone,
  Smartphone,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  CallLogEntry,
  DeviceInfo,
  FileEntry,
  MediaItem,
  PhoneNotification,
  SmsEntry,
} from '../types';
import type { Tab } from './tabs/Tab';

interface SidebarProps {
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
  deviceInfo: DeviceInfo | null;
  activityLogs: ActivityLogEntry[];
  mediaItems: MediaItem[];
  files: FileEntry[];
  notifications: PhoneNotification[];
  callLogs: CallLogEntry[];
  messages: SmsEntry[];
}

export default function Sidebar({
  activeTab,
  onTabChange,
  deviceInfo,
  activityLogs,
  mediaItems,
  files,
  notifications,
  callLogs,
  messages,
}: SidebarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const moreTabs: Tab[] = [
    'screen',
    'camera',
    'smooth-video',
    'location',
    'tools',
    'storage',
    'notifications',
    'calls',
    'contacts',
  ];
  const moreIsActive = moreTabs.includes(activeTab);

  const selectTab = (tab: Tab) => {
    onTabChange(tab);
    if (moreOpen) {
      setMoreOpen(false);
      moreTriggerRef.current?.focus();
    }
  };

  const closeMore = () => {
    setMoreOpen(false);
    moreTriggerRef.current?.focus();
  };

  useEffect(() => {
    if (!moreOpen) return;
    closeButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMore();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [moreOpen]);

  const navButton = (tab: Tab, label: string, icon: ReactNode, count?: number, className = '') => (
    <button
      type="button"
      className={`nav-item ${className} ${activeTab === tab ? 'active' : ''}`}
      aria-current={activeTab === tab ? 'page' : undefined}
      onClick={() => selectTab(tab)}
    >
      <span className="nav-item-left">
        {icon}
        <span className="nav-label">{label}</span>
      </span>
      {count !== undefined && count > 0 && <span className="nav-count">{count}</span>}
    </button>
  );

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-icon">
          <Smartphone size={19} />
        </div>
        <span>Phone Companion</span>
      </div>

      <nav className="nav-list" aria-label="Primary navigation">
        <div className="nav-section">Monitoring</div>
        {navButton('terminal', 'Activity', <Terminal size={17} />, activityLogs.length)}
        {navButton('location', 'Live Map', <MapPin size={17} />)}
        {navButton('tools', 'Device status & tools', <BatteryCharging size={17} />)}

        <div className="nav-section">Remote Control</div>
        {navButton('screen', 'Screen & Touch', <Monitor size={17} />)}
        {navButton('camera', 'Camera & Mic', <Camera size={17} />)}
        {navButton('smooth-video', 'Smooth Video', <Film size={17} />)}

        <div className="nav-section">Data &amp; Messages</div>
        {navButton('gallery', 'Gallery', <ImageIcon size={17} />, mediaItems.length)}
        {navButton('storage', 'Storage', <Folder size={17} />, files.length)}
        {navButton('notifications', 'Notifications', <Bell size={17} />, notifications.length)}
        {navButton('calls', 'Calls', <Phone size={17} />, callLogs.length)}
        {navButton('sms', 'Messages', <MessageSquare size={17} />, messages.length)}
        {navButton('contacts', 'Contacts', <Users size={17} />)}
      </nav>

      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {navButton('terminal', 'Activity', <Terminal size={19} />, undefined, 'mobile-nav-item')}
        {navButton('camera', 'Camera', <Camera size={19} />, undefined, 'mobile-nav-item')}
        {navButton('gallery', 'Gallery', <ImageIcon size={19} />, mediaItems.length, 'mobile-nav-item')}
        {navButton('sms', 'Messages', <MessageSquare size={19} />, messages.length, 'mobile-nav-item')}
        <button
          ref={moreTriggerRef}
          type="button"
          className={`mobile-more-toggle ${moreIsActive ? 'active' : ''}`}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
        >
          <MoreHorizontal size={20} />
          <span>More</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="mobile-more-backdrop" onClick={closeMore}>
          <section
            className="mobile-more-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-more-title"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key !== 'Tab') return;
              const focusable = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
              );
              const first = focusable[0];
              const last = focusable[focusable.length - 1];
              if (!first || !last) return;
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
              }
            }}
          >
            <header className="mobile-more-header">
              <div>
                <span className="mobile-more-eyebrow">PHONE COMPANION</span>
                <h2 id="mobile-more-title">More device pages</h2>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                className="secondary mobile-more-close"
                aria-label="Close navigation menu"
                onClick={closeMore}
              >
                <X size={18} />
              </button>
            </header>
            <nav className="mobile-more-grid" aria-label="More pages">
              {navButton('camera', 'Camera & mic', <Camera size={20} />)}
              {navButton('smooth-video', 'Smooth video', <Film size={20} />)}
              {navButton('location', 'Live map', <MapPin size={20} />)}
              {navButton('tools', 'Device tools', <BatteryCharging size={20} />)}
              {navButton('storage', 'Storage', <Folder size={20} />, files.length)}
              {navButton('notifications', 'Notifications', <Bell size={20} />, notifications.length)}
              {navButton('calls', 'Calls', <Phone size={20} />, callLogs.length)}
              {navButton('contacts', 'Contacts', <Users size={20} />)}
            </nav>
          </section>
        </div>
      )}

      {deviceInfo && (
        <div className="sidebar-footer">
          <strong style={{ color: 'var(--text)' }}>{deviceInfo.model}</strong>
          <span>
            Battery: {deviceInfo.batteryPct}% {deviceInfo.isCharging ? '(Charging)' : ''}
          </span>
          <span>Network: {deviceInfo.networkType}</span>
          <span>Mode: {deviceInfo.shareLevel.toUpperCase()}</span>
        </div>
      )}
    </aside>
  );
}
