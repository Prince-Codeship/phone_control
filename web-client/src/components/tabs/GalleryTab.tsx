import React, { useEffect, useRef } from 'react';
import { Image as ImageIcon, RefreshCw, Search, Video } from 'lucide-react';
import type { MediaItem } from '../../types';
import type { GalleryFilter } from './Tab';

interface Props {
  filteredMedia: MediaItem[];
  mediaItems: MediaItem[];
  galleryLimit: number;
  setGalleryLimit: React.Dispatch<React.SetStateAction<number>>;
  refreshGallery: (limit?: number) => void;
  loadingGallery: boolean;
  galleryFilter: GalleryFilter;
  setGalleryFilter: React.Dispatch<React.SetStateAction<GalleryFilter>>;
  gallerySearch: string;
  setGallerySearch: React.Dispatch<React.SetStateAction<string>>;
  sendCmd: (payload: Record<string, unknown>) => void;
  prioritizeThumb: (id: string) => void;
}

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

export default function GalleryTab(props: Props) {
  const { filteredMedia, mediaItems, galleryLimit, setGalleryLimit, refreshGallery, loadingGallery, galleryFilter, setGalleryFilter, gallerySearch, setGallerySearch, sendCmd, prioritizeThumb } = props;
  const gridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.mediaId;
          const hasThumb = (entry.target as HTMLElement).dataset.hasThumb === '1';
          if (id && !hasThumb) {
            prioritizeThumb(id);
          }
        }
      },
      { rootMargin: '250px 0px' }
    );

    const cards = grid.querySelectorAll<HTMLElement>('[data-media-id]');
    cards.forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [filteredMedia, prioritizeThumb]);

  return (
            <>
              <div className="section-header">
                <h2 className="section-title">Gallery ({filteredMedia.length})</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="secondary"
                    onClick={() => {
                      const next = galleryLimit + 300;
                      setGalleryLimit(next);
                      refreshGallery(next);
                    }}
                    disabled={loadingGallery}
                  >
                    Load More
                  </button>
                  <button className="secondary" onClick={() => refreshGallery()} disabled={loadingGallery}>
                    <RefreshCw size={15} /> Refresh
                  </button>
                </div>
              </div>

              <div className="toolbar-row">
                <div className="chip-group">
                  <button
                    className={`chip ${galleryFilter === 'all' ? 'active' : ''}`}
                    aria-pressed={galleryFilter === 'all'}
                    onClick={() => setGalleryFilter('all')}
                  >
                    All
                  </button>
                  <button
                    className={`chip ${galleryFilter === 'photos' ? 'active' : ''}`}
                    aria-pressed={galleryFilter === 'photos'}
                    onClick={() => setGalleryFilter('photos')}
                  >
                    Photos
                  </button>
                  <button
                    className={`chip ${galleryFilter === 'videos' ? 'active' : ''}`}
                    aria-pressed={galleryFilter === 'videos'}
                    onClick={() => setGalleryFilter('videos')}
                  >
                    Videos
                  </button>
                </div>

                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    aria-label="Search gallery"
                    placeholder="Search photos or videos..."
                    value={gallerySearch}
                    onChange={(e) => setGallerySearch(e.target.value)}
                  />
                </div>
              </div>

              {loadingGallery && mediaItems.length === 0 ? (
                <div className="empty-card">Loading gallery from your phone...</div>
              ) : filteredMedia.length === 0 ? (
                <div className="empty-card">
                  {mediaItems.length === 0
                    ? 'No photos or videos found. Check that Gallery access is allowed on your phone.'
                    : 'No photos or videos match these filters.'}
                </div>
              ) : (
                <div className="gallery-grid" ref={gridRef}>
                  {filteredMedia.map((item) => (
                    <div
                      key={item.id}
                      className="media-card"
                      data-media-id={item.id}
                      data-has-thumb={item.thumbBase64 ? '1' : '0'}
                      role="button"
                      tabIndex={0}
                      aria-label={`Open ${item.name}`}
                      onClick={() => sendCmd({ type: 'get_media_full', id: item.id })}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          sendCmd({ type: 'get_media_full', id: item.id });
                        }
                      }}
                    >
                      <div className="media-thumb-wrap">
                        {item.thumbBase64 ? (
                          <img
                            className="media-thumb"
                            src={`data:image/jpeg;base64,${item.thumbBase64}`}
                            alt={item.name}
                          />
                        ) : (
                          <div className="media-thumb">
                            {item.isVideo ? <Video size={28} /> : <ImageIcon size={28} />}
                          </div>
                        )}
                        {item.isVideo && (
                          <span className="media-badge">
                            <Video size={11} /> Video
                          </span>
                        )}
                      </div>
                      <div className="media-info">
                        <div className="media-caption">{item.name}</div>
                        <div className="media-sub">{formatBytes(item.size)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
  );
}
