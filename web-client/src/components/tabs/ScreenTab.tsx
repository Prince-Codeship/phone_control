import React, { useEffect, useRef } from 'react';
import { Monitor, Play, Square } from 'lucide-react';
import type { DeviceInfo } from '../../types';

interface Props {
  deviceInfo: DeviceInfo | null;
  hasScreenFrame: boolean;
  screenFrameRef: React.MutableRefObject<string | null>;
  subscribeScreenFrame: (listener: ((b64: string) => void) | null) => void;
  screenStreaming: boolean;
  canScreen: boolean;
  sendCmd: (payload: Record<string, unknown>) => void;
}

export default function ScreenTab({
  deviceInfo,
  hasScreenFrame,
  screenFrameRef,
  subscribeScreenFrame,
  screenStreaming,
  canScreen,
  sendCmd,
}: Props) {
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (screenFrameRef.current && imgRef.current) {
      imgRef.current.src = `data:image/jpeg;base64,${screenFrameRef.current}`;
    }
    subscribeScreenFrame((b64) => {
      if (imgRef.current) {
        imgRef.current.src = `data:image/jpeg;base64,${b64}`;
      }
    });
    return () => subscribeScreenFrame(null);
  }, [hasScreenFrame, screenFrameRef, subscribeScreenFrame]);

  return (
    <section aria-label="Phone screen snapshots">
      <div className="section-header">
        <h2 className="section-title">
          Screen Snapshots ({deviceInfo?.shareLevel.toUpperCase() || 'BASIC'})
        </h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className={`pill ${screenStreaming && hasScreenFrame ? 'ok' : screenStreaming ? 'warn' : ''}`}>
            <span className="dot" />
            {screenStreaming && hasScreenFrame
              ? '1 FPS Live'
              : screenStreaming
                ? 'Waiting for response...'
                : 'Paused'}
          </span>
          {canScreen && (
            screenStreaming ? (
              <button
                type="button"
                className="secondary"
                onClick={() => sendCmd({ type: 'stop_screen' })}
              >
                <Square size={14} /> Stop Screen
              </button>
            ) : (
              <button type="button" onClick={() => sendCmd({ type: 'start_screen' })}>
                <Play size={14} /> Start Screen
              </button>
            )
          )}
        </div>
      </div>

      {!canScreen ? (
        <div className="empty-card">
          <Monitor size={36} />
          <strong style={{ color: 'var(--text)' }}>Mid Mode Required</strong>
          <span>
            On your phone, tap Start Service and choose <strong>Mid</strong> to enable view-only 1
            FPS screen snapshots.
          </span>
        </div>
      ) : !hasScreenFrame ? (
        <div className="empty-card">
          <Monitor size={36} />
          <strong style={{ color: 'var(--text)' }}>Ready for Screen Snapshots</strong>
          <span>
            Click <strong>Start Screen</strong> above (make sure{' '}
            <strong>6. Enable Screen Snapshots</strong> is turned on in your phone&apos;s
            Accessibility Settings).
          </span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <img
            ref={imgRef}
            alt="Live Phone Screen Snapshot"
            style={{
              maxHeight: '72vh',
              maxWidth: '100%',
              borderRadius: 14,
              border: '2px solid var(--border)',
              display: 'block',
            }}
          />
          <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
            View-only 1 FPS snapshot mode (Android 11+ AccessibilityService.takeScreenshot).
          </span>
        </div>
      )}
    </section>
  );
}
