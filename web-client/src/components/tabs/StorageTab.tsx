import React from 'react';
import { ChevronRight, Download, File as FileIcon, Folder, FolderUp, RefreshCw, Search, Upload } from 'lucide-react';
import type { FileEntry } from '../../types';

interface Props {
  currentPath: string;
  breadcrumbs: { label: string; path: string }[];
  files: FileEntry[];
  filteredFiles: FileEntry[];
  fileSearch: string;
  setFileSearch: React.Dispatch<React.SetStateAction<string>>;
  loadingFiles: boolean;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  handleUploadChange: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  handleGoUp: () => void;
  refreshFiles: (path: string) => void;
  sendCmd: (payload: Record<string, unknown>) => void;
}

const QUICK_FOLDERS = [
  { label: 'Internal Storage', path: '/storage/emulated/0' },
  { label: 'DCIM (Camera)', path: '/storage/emulated/0/DCIM' },
  { label: 'Downloads', path: '/storage/emulated/0/Download' },
  { label: 'Pictures', path: '/storage/emulated/0/Pictures' },
  { label: 'Documents', path: '/storage/emulated/0/Documents' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

export default function StorageTab(props: Props) {
  const { currentPath, breadcrumbs, files, filteredFiles, fileSearch, setFileSearch, loadingFiles, fileInputRef, handleUploadChange, handleGoUp, refreshFiles, sendCmd } = props;

  return (
            <>
              <div className="section-header">
                <h2 className="section-title">Storage Explorer</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    style={{ display: 'none' }}
                    onChange={handleUploadChange}
                  />
                  <button onClick={() => fileInputRef.current?.click()}>
                    <Upload size={15} /> Upload File
                  </button>
                  <button
                    className="secondary"
                    onClick={() => refreshFiles(currentPath)}
                    disabled={loadingFiles}
                  >
                    <RefreshCw size={15} /> Refresh
                  </button>
                </div>
              </div>

              <div className="toolbar-row">
                <div className="chip-group">
                  {QUICK_FOLDERS.map((q) => (
                    <button
                      key={q.path}
                      className={`chip ${currentPath === q.path ? 'active' : ''}`}
                      onClick={() => refreshFiles(q.path)}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>

                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    aria-label="Filter current folder"
                    placeholder="Filter this folder..."
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                  />
                </div>
              </div>

              <div className="breadcrumbs">
                <button className="secondary" style={{ padding: '4px 9px' }} onClick={handleGoUp}>
                  <FolderUp size={14} /> Up
                </button>
                {breadcrumbs.map((crumb, idx) => (
                  <React.Fragment key={crumb.path}>
                    <ChevronRight size={14} color="var(--muted)" />
                    <button
                      className={`crumb-btn ${
                        idx === breadcrumbs.length - 1 ? 'current' : ''
                      }`}
                      onClick={() => refreshFiles(crumb.path)}
                    >
                      {crumb.label}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              {loadingFiles && files.length === 0 ? (
                <div className="empty-card">Loading folder contents...</div>
              ) : filteredFiles.length === 0 ? (
                <div className="empty-card">
                  {files.length === 0
                    ? 'This folder is empty. If you expected files here, check that file access is allowed on your phone.'
                    : 'No files in this folder match your filter.'}
                </div>
              ) : (
                <div className="file-list">
                  {filteredFiles.map((entry) => (
                    <div key={entry.path} className="file-row">
                      <div
                        className="file-main"
                        role="button"
                        tabIndex={0}
                        aria-label={entry.isDirectory ? `Open folder ${entry.name}` : `Download ${entry.name}`}
                        onClick={() => {
                          if (entry.isDirectory) refreshFiles(entry.path);
                          else sendCmd({ type: 'download_file', path: entry.path });
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            if (entry.isDirectory) refreshFiles(entry.path);
                            else sendCmd({ type: 'download_file', path: entry.path });
                          }
                        }}
                      >
                        {entry.isDirectory ? (
                          <Folder size={20} color="#4f8cff" />
                        ) : (
                          <FileIcon size={20} color="#8e98b0" />
                        )}
                        <span className="file-name">{entry.name}</span>
                      </div>
                      {!entry.isDirectory ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <span className="file-meta">{formatBytes(entry.size)}</span>
                          <button
                            className="secondary"
                            onClick={() => sendCmd({ type: 'download_file', path: entry.path })}
                          >
                            <Download size={14} /> Download
                          </button>
                        </div>
                      ) : (
                        <button
                          className="secondary"
                          onClick={() => refreshFiles(entry.path)}
                        >
                          Open <ChevronRight size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
  );
}
