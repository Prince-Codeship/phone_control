import React, { useEffect, useRef, useState } from 'react';
import { Camera, Maximize2, Mic, MicOff, Minimize2, MoveDiagonal2, SwitchCamera, Volume2, VolumeX } from 'lucide-react';
import type { DeviceInfo } from '../../types';

interface Props {
  deviceInfo: DeviceInfo | null;
  cameraActive: boolean;
  micActive: boolean;
  micConfirmed: boolean;
  cameraFacing: 'back' | 'front';
  setCameraFacing: React.Dispatch<React.SetStateAction<'back' | 'front'>>;
  sendCmd: (payload: Record<string, unknown>) => void;
  canCameraMic: boolean;
  hasCameraFrame: boolean;
  cameraFrameRef: React.MutableRefObject<string | null>;
  subscribeCameraFrame: (listener: ((b64: string) => void) | null) => void;
  talkingToPhone: boolean;
  speakerConfirmed: boolean;
  onStartTalking: () => void;
  onStopTalking: () => void;
}

interface ResizeStart {
  x: number;
  y: number;
  width: number;
  height: number;
}

const clampSize = (value: number) => Math.max(35, Math.min(100, value));

export default function CameraTab({
  deviceInfo,
  cameraActive,
  micActive,
  micConfirmed,
  cameraFacing,
  setCameraFacing,
  sendCmd,
  canCameraMic,
  hasCameraFrame,
  cameraFrameRef,
  subscribeCameraFrame,
  talkingToPhone,
  speakerConfirmed,
  onStartTalking,
  onStopTalking,
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (cameraFrameRef.current && imgRef.current) {
      imgRef.current.src = `data:image/jpeg;base64,${cameraFrameRef.current}`;
    }
    subscribeCameraFrame((b64) => {
      if (imgRef.current) {
        imgRef.current.src = `data:image/jpeg;base64,${b64}`;
      }
    });
    return () => subscribeCameraFrame(null);
  }, [hasCameraFrame, cameraFrameRef, subscribeCameraFrame]);
  const resizeStartRef = useRef<ResizeStart | null>(null);
  const [outputSize, setOutputSize] = useState({ width: 100, height: 100 });
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const updateFullscreen = () => {
      setIsFullscreen(document.fullscreenElement === stageRef.current);
    };
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  const toggleFullscreen = async () => {
    const stage = stageRef.current;
    if (!stage) return;
    try {
      if (document.fullscreenElement === stage) {
        await document.exitFullscreen();
      } else if (!document.fullscreenElement) {
        await stage.requestFullscreen();
      }
    } catch {
      // Fullscreen can be unavailable in embedded or restricted browser contexts.
    }
  };

  const startResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    const stage = stageRef.current;
    if (!stage) return;
    event.preventDefault();
    const bounds = stage.getBoundingClientRect();
    resizeStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      width: outputSize.width,
      height: outputSize.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.stageWidth = String(bounds.width);
    event.currentTarget.dataset.stageHeight = String(bounds.height);
  };

  const resizeOutput = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = resizeStartRef.current;
    const button = event.currentTarget;
    const stageWidth = Number(button.dataset.stageWidth);
    const stageHeight = Number(button.dataset.stageHeight);
    if (!start || !stageWidth || !stageHeight) return;
    setOutputSize({
      width: clampSize(start.width + ((event.clientX - start.x) / stageWidth) * 100),
      height: clampSize(start.height + ((event.clientY - start.y) / stageHeight) * 100),
    });
  };

  const stopResize = () => {
    resizeStartRef.current = null;
  };

  return (
    <section className="camera-workspace" aria-label="Live camera output">
      <div className="section-header camera-workspace-header">
        <h2 className="section-title">
          Live Camera &amp; Microphone ({deviceInfo?.shareLevel.toUpperCase() || 'BASIC'})
        </h2>
        <div className="status-group">
          <span className={`pill ${cameraActive && hasCameraFrame ? 'ok' : cameraActive ? 'warn' : ''}`}>
            <span className="dot" />
            Camera: {cameraActive && hasCameraFrame ? 'LIVE' : cameraActive ? 'Waiting for response...' : 'OFF'}
          </span>
          <span className={`pill ${micActive && micConfirmed ? 'ok' : micActive ? 'warn' : ''}`}>
            <span className="dot" />
            <span className="camera-mic-desktop">
              Mic: {micActive && micConfirmed ? 'LIVE' : micActive ? 'Waiting for response...' : 'OFF'}
            </span>
            <span className="camera-mic-phone">
              Microphone: {micActive && micConfirmed ? 'LIVE' : micActive ? 'Waiting...' : 'OFF'}
            </span>
          </span>
          <span className={`pill ${talkingToPhone && speakerConfirmed ? 'ok' : talkingToPhone ? 'warn' : ''}`}>
            <span className="dot" />
            Speaker: {talkingToPhone && speakerConfirmed ? 'LIVE (Playing on phone)' : talkingToPhone ? 'Waiting for response...' : 'OFF'}
          </span>
        </div>
      </div>

      <div className="toolbar-row camera-control-row">
        <div className="camera-controls">
          {cameraActive ? (
            <button type="button" onClick={() => sendCmd({ type: 'stop_camera' })}>
              <Camera size={15} /> Stop Camera
            </button>
          ) : (
            <button type="button" onClick={() => sendCmd({ type: 'start_camera', facing: cameraFacing })}>
              <Camera size={15} /> Start Camera
            </button>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              const next = cameraFacing === 'back' ? 'front' : 'back';
              setCameraFacing(next);
              if (cameraActive) sendCmd({ type: 'start_camera', facing: next });
            }}
          >
            <SwitchCamera size={15} /> Lens: {cameraFacing === 'back' ? 'Back' : 'Front'}
          </button>
          {micActive ? (
            <button type="button" onClick={() => sendCmd({ type: 'stop_mic' })}>
              <MicOff size={15} />
              <span className="camera-mic-desktop">Stop Mic</span>
              <span className="camera-mic-phone">Stop microphone</span>
            </button>
          ) : (
            <button type="button" className="secondary" onClick={() => sendCmd({ type: 'start_mic' })}>
              <Mic size={15} />
              <span className="camera-mic-desktop">Start Mic</span>
              <span className="camera-mic-phone">Start microphone</span>
            </button>
          )}
          {talkingToPhone ? (
            <button type="button" onClick={onStopTalking}>
              <VolumeX size={15} />
              <span className="camera-mic-desktop">Stop Talking</span>
              <span className="camera-mic-phone">Stop talking</span>
            </button>
          ) : (
            <button type="button" className="secondary" onClick={onStartTalking}>
              <Volume2 size={15} />
              <span className="camera-mic-desktop">Talk to Phone</span>
              <span className="camera-mic-phone">Talk to phone</span>
            </button>
          )}
        </div>
      </div>

      <div className="camera-stage" ref={stageRef}>
        {!canCameraMic ? (
          <div className="empty-card camera-empty-state">
            <Camera size={36} />
            <strong className="camera-copy-desktop" style={{ color: 'var(--text)' }}>
              Mid, High, or Very High Mode Required
            </strong>
            <strong className="camera-copy-phone" style={{ color: 'var(--text)' }}>
              Enable camera and microphone access
            </strong>
            <span className="camera-copy-desktop">
              On your phone, tap Start Service and choose <strong>Mid</strong> (or higher) to enable on-demand
              Camera and Microphone streaming.
            </span>
            <span className="camera-copy-phone">
              On your phone, start the service in <strong>Mid</strong> mode or higher to use live camera
              and microphone streaming.
            </span>
          </div>
        ) : !hasCameraFrame ? (
          <div className="empty-card camera-empty-state">
            <Camera size={36} />
            <span className="camera-copy-desktop">
              Click <strong>Start Camera</strong> to view live video or <strong>Listen Mic</strong> to stream live
              audio from your phone.
            </span>
            <span className="camera-copy-phone">
              Start the camera for live video, or start the microphone to listen to audio from your phone.
            </span>
          </div>
        ) : (
          <div
            className="camera-output-frame"
            style={{ width: `${outputSize.width}%`, height: `${outputSize.height}%` }}
          >
            <img ref={imgRef} alt="Live phone camera output" />
            <button
              type="button"
              className="camera-fullscreen-toggle"
              aria-label={isFullscreen ? 'Exit full screen video' : 'Show video full screen'}
              aria-pressed={isFullscreen}
              title={isFullscreen ? 'Exit full screen' : 'Full screen'}
              onClick={toggleFullscreen}
            >
              {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
            <button
              type="button"
              className="camera-resize-handle"
              aria-label={`Resize video output, ${Math.round(outputSize.width)}% wide and ${Math.round(outputSize.height)}% high`}
              title="Drag to resize. Use arrow keys to adjust; Home fits the available area."
              onPointerDown={startResize}
              onPointerMove={resizeOutput}
              onPointerUp={stopResize}
              onPointerCancel={stopResize}
              onDoubleClick={() => setOutputSize({ width: 100, height: 100 })}
              onKeyDown={(event) => {
                const step = event.shiftKey ? 10 : 4;
                if (event.key === 'Home') {
                  event.preventDefault();
                  setOutputSize({ width: 100, height: 100 });
                } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                  event.preventDefault();
                  const change = event.key === 'ArrowRight' ? step : -step;
                  setOutputSize((size) => ({ ...size, width: clampSize(size.width + change) }));
                } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  const change = event.key === 'ArrowDown' ? step : -step;
                  setOutputSize((size) => ({ ...size, height: clampSize(size.height + change) }));
                }
              }}
            >
              <MoveDiagonal2 size={17} />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
