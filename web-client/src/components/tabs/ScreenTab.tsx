import React from 'react';
import { Monitor } from 'lucide-react';
import type { DeviceInfo } from '../../types';

interface Props {
  deviceInfo: DeviceInfo | null;
  screenFrame: string | null;
  screenFps: number;
  sendCmd: (payload: Record<string, unknown>) => void;
  canScreen: boolean;
  screenStreaming: boolean;
  canTouch: boolean;
  interactMode: boolean;
  setInteractMode: React.Dispatch<React.SetStateAction<boolean>>;
  tapRipple: { xPct: number; yPct: number; id: number } | null;
  handleScreenMouseDown: React.MouseEventHandler<HTMLImageElement>;
  handleScreenMouseUp: React.MouseEventHandler<HTMLImageElement>;
}

export default function ScreenTab(props: Props) {
  const { deviceInfo, screenFrame, screenFps, sendCmd, canScreen, screenStreaming, canTouch, interactMode, setInteractMode, tapRipple, handleScreenMouseDown, handleScreenMouseUp } = props;

  return (
            <>
              <div className="section-header">
                <h2 className="section-title">
                  Screen &amp; Remote Control ({deviceInfo?.shareLevel.toUpperCase() || 'BASIC'})
                </h2>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {screenFrame && (
                    <span className="pill ok">
                      <span className="dot" /> {screenFps} FPS
                    </span>
                  )}
                  {canScreen && (
                    screenStreaming ? (
                      <button
                        className="secondary"
                        onClick={() => sendCmd({ type: 'stop_screen' })}
                      >
                        Pause Stream
                      </button>
                    ) : (
                      <button onClick={() => sendCmd({ type: 'start_screen' })}>
                        Resume Stream
                      </button>
                    )
                  )}
                  {canTouch && (
                    <div className="chip-group">
                      <button
                        className={`chip ${!interactMode ? 'active' : ''}`}
                        aria-pressed={!interactMode}
                        onClick={() => setInteractMode(false)}
                      >
                        Just View
                      </button>
                      <button
                        className={`chip ${interactMode ? 'active' : ''}`}
                        aria-pressed={interactMode}
                        onClick={() => setInteractMode(true)}
                      >
                        Interact
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {canTouch && interactMode && (
                <div className="toolbar-row">
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      className="secondary"
                      onClick={() => sendCmd({ type: 'remote_nav', action: 'back' })}
                    >
                      Back
                    </button>
                    <button
                      className="secondary"
                      onClick={() => sendCmd({ type: 'remote_nav', action: 'home' })}
                    >
                      Home
                    </button>
                    <button
                      className="secondary"
                      onClick={() => sendCmd({ type: 'remote_nav', action: 'recents' })}
                    >
                      Recents
                    </button>
                    <button
                      className="secondary"
                      onClick={() => sendCmd({ type: 'remote_nav', action: 'notifications' })}
                    >
                      Shade
                    </button>
                  </div>
                </div>
              )}

              {!screenFrame ? (
                <div className="empty-card">
                  <Monitor size={36} />
                  <strong style={{ color: 'var(--text)' }}>
                    {!canScreen
                      ? 'Screen mirroring needs High or Very High mode'
                      : 'Waiting for the phone screen...'}
                  </strong>
                  <span>
                    On your phone, start the service in <strong>High</strong> mode for screen mirroring
                    or <strong>Very High</strong> mode for screen mirroring with remote touch.
                  </span>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <div style={{ position: 'relative', display: 'inline-block' }}>
                    <img
                      src={`data:image/jpeg;base64,${screenFrame}`}
                      alt="Live Phone Screen"
                      draggable={false}
                      onMouseDown={handleScreenMouseDown}
                      onMouseUp={handleScreenMouseUp}
                      style={{
                        maxHeight: '70vh',
                        maxWidth: '100%',
                        borderRadius: 16,
                        border: '2px solid var(--border)',
                        cursor: canTouch && interactMode ? 'crosshair' : 'default',
                        userSelect: 'none',
                        display: 'block',
                      }}
                    />
                    {tapRipple && (
                      <span
                        key={tapRipple.id}
                        style={{
                          position: 'absolute',
                          left: `${tapRipple.xPct}%`,
                          top: `${tapRipple.yPct}%`,
                          width: 22,
                          height: 22,
                          marginLeft: -11,
                          marginTop: -11,
                          borderRadius: '50%',
                          border: '2px solid #4f8cff',
                          background: 'rgba(79, 140, 255, 0.35)',
                          pointerEvents: 'none',
                        }}
                      />
                    )}
                  </div>
                  <span className="screen-help">
                    {canTouch && interactMode
                      ? 'Interact mode is on. Click to tap or drag to swipe on the phone screen.'
                      : 'View-only mode is on. You can watch the screen without sending touches.'}
                  </span>
                </div>
              )}
            </>
  );
}
