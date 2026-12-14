import { useEffect, useRef, useState } from 'react';
import { Camera, Film, Maximize2, Mic, MicOff, Minimize2, SwitchCamera } from 'lucide-react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { BufferedCameraFrame } from '../../types';
import {
  createInterpolatedPair,
  decodeCameraFrame,
  drawInterpolatedFrame,
  type InterpolatedFramePair,
} from './frameInterpolation';

interface Props {
  cameraActive: boolean;
  micActive: boolean;
  cameraBufferReady: boolean;
  audioSyncReady: boolean;
  cameraFacing: 'back' | 'front';
  setCameraFacing: Dispatch<SetStateAction<'back' | 'front'>>;
  delaySeconds: number;
  setDelaySeconds: Dispatch<SetStateAction<number>>;
  sendCmd: (payload: Record<string, unknown>) => void;
  canCameraMic: boolean;
  framesRef: RefObject<BufferedCameraFrame[]>;
}

const BUFFER_OPTIONS = [5, 10, 15, 20];

export default function SmoothVideoTab({
  cameraActive,
  micActive,
  cameraBufferReady,
  audioSyncReady,
  cameraFacing,
  setCameraFacing,
  delaySeconds,
  setDelaySeconds,
  sendCmd,
  canCameraMic,
  framesRef,
}: Props) {
  const [hasPlaybackFrame, setHasPlaybackFrame] = useState(false);
  const [bufferedSeconds, setBufferedSeconds] = useState(0);
  const [actualDelaySeconds, setActualDelaySeconds] = useState<number | null>(null);
  const [sourceFps, setSourceFps] = useState(0);
  const [playbackFps, setPlaybackFps] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const interpolatedPairRef = useRef<InterpolatedFramePair | null>(null);
  const pendingPairKeyRef = useRef('');
  const loadedPairKeyRef = useRef('');
  const pairGenerationRef = useRef(0);
  const playbackSourceTimeRef = useRef<number | null>(null);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  useEffect(() => {
    let animationFrame = 0;
    let lastStatusUpdate = 0;
    let lastRenderAt = 0;
    let lastFpsUpdate = 0;
    let renderedFrames = 0;
    pairGenerationRef.current += 1;

    const tick = (now: number) => {
      const frames = framesRef.current;
      const oldest = frames[0];
      const newest = frames[frames.length - 1];
      const spanSeconds = oldest && newest ? Math.max(0, (newest.receivedAt - oldest.receivedAt) / 1000) : 0;

      if (cameraActive && spanSeconds >= delaySeconds) {
        const targetTime = performance.now() - delaySeconds * 1000;
        let low = 0;
        let high = frames.length - 1;
        let firstIndex = -1;
        while (low <= high) {
          const middle = (low + high) >> 1;
          if (frames[middle].receivedAt <= targetTime) {
            firstIndex = middle;
            low = middle + 1;
          } else {
            high = middle - 1;
          }
        }
        if (firstIndex >= 0) {
          const first = frames[firstIndex];
          const second = frames[Math.min(firstIndex + 1, frames.length - 1)];
          const pairKey = `${first.id}:${second.id}`;
          let pair = interpolatedPairRef.current;
          if (loadedPairKeyRef.current !== pairKey && pendingPairKeyRef.current !== pairKey) {
            pendingPairKeyRef.current = pairKey;
            const requestGeneration = ++pairGenerationRef.current;
            void Promise.all([decodeCameraFrame(first), decodeCameraFrame(second)])
              .then(([firstPixels, secondPixels]) => {
                if (pairGenerationRef.current !== requestGeneration) return;
                const createdPair = createInterpolatedPair(
                  firstPixels,
                  secondPixels,
                  first.id,
                  second.id,
                  first.receivedAt,
                  second.receivedAt
                );
                interpolatedPairRef.current = createdPair;
                loadedPairKeyRef.current = pairKey;
                pendingPairKeyRef.current = '';
                const canvas = canvasRef.current;
                if (canvas && (canvas.width !== firstPixels.width || canvas.height !== firstPixels.height)) {
                  canvas.width = firstPixels.width;
                  canvas.height = firstPixels.height;
                }
              })
              .catch(() => {
                if (pairGenerationRef.current === requestGeneration) pendingPairKeyRef.current = '';
              });
          }

          pair = interpolatedPairRef.current;
          if (pair && pair.firstId === first.id && pair.secondId === second.id && now - lastRenderAt >= 1000 / 30) {
            const canvas = canvasRef.current;
            const context = canvas?.getContext('2d', { alpha: false });
            if (canvas && context) {
              const progress = first.id === second.id || second.receivedAt <= first.receivedAt
                ? 1
                : (targetTime - first.receivedAt) / (second.receivedAt - first.receivedAt);
              drawInterpolatedFrame(pair, context, progress);
              setHasPlaybackFrame(true);
              playbackSourceTimeRef.current = first.receivedAt + progress * (second.receivedAt - first.receivedAt);
              renderedFrames += 1;
              lastRenderAt = now;
            }
          }
        }
      } else if (!cameraActive || spanSeconds < delaySeconds) {
        if (pendingPairKeyRef.current) pairGenerationRef.current += 1;
        interpolatedPairRef.current = null;
        pendingPairKeyRef.current = '';
        loadedPairKeyRef.current = '';
        playbackSourceTimeRef.current = null;
        lastRenderAt = 0;
        setHasPlaybackFrame(false);
        setActualDelaySeconds(null);
        setPlaybackFps(0);
      }

      if (now - lastStatusUpdate >= 250) {
        setBufferedSeconds(Math.min(delaySeconds, spanSeconds));
        const recentFrames = frames.filter((frame) => now - frame.receivedAt <= 2000);
        const measuredFps = recentFrames.length > 1
          ? (recentFrames.length - 1) / ((recentFrames[recentFrames.length - 1].receivedAt - recentFrames[0].receivedAt) / 1000)
          : 0;
        setSourceFps(Number.isFinite(measuredFps) ? measuredFps : 0);
        setActualDelaySeconds(
          playbackSourceTimeRef.current === null
            ? null
            : Math.max(0, (performance.now() - playbackSourceTimeRef.current) / 1000)
        );
        lastStatusUpdate = now;
      }
      if (now - lastFpsUpdate >= 500) {
        setPlaybackFps(Math.round(renderedFrames * 1000 / Math.max(1, now - lastFpsUpdate)));
        renderedFrames = 0;
        lastFpsUpdate = now;
      }

      animationFrame = window.requestAnimationFrame(tick);
    };

    animationFrame = window.requestAnimationFrame(tick);
    return () => {
      pairGenerationRef.current += 1;
      pendingPairKeyRef.current = '';
      window.cancelAnimationFrame(animationFrame);
    };
  }, [cameraActive, delaySeconds, framesRef]);

  const toggleFullscreen = async () => {
    const stage = stageRef.current;
    if (!stage) return;
    try {
      if (document.fullscreenElement === stage) await document.exitFullscreen();
      else if (!document.fullscreenElement) await stage.requestFullscreen();
    } catch {
      // Fullscreen can be unavailable in embedded or restricted browser contexts.
    }
  };

  const bufferedEnough = bufferedSeconds >= delaySeconds;

  return (
    <section className="smooth-video-workspace" aria-label="Smooth buffered video">
      <div className="section-header smooth-video-header">
        <div>
          <h2 className="section-title">Smooth Video</h2>
          <p className="smooth-video-subtitle">
            Motion-compensated frame interpolation targets 30 rendered FPS from the delayed camera feed.
          </p>
        </div>
        <div className="status-group">
          <span className={`pill ${cameraActive ? 'ok' : ''}`}>
            <span className="dot" /> Camera: {cameraActive ? 'LIVE' : 'OFF'}
          </span>
          <span className={`pill ${micActive ? 'ok' : ''}`}>
            <span className="dot" /> Mic: {micActive ? 'LIVE' : 'OFF'}
          </span>
        </div>
      </div>

      <div className="smooth-video-controls">
        {!canCameraMic ? (
          <span className="smooth-video-mode-note">Mid mode or higher is required for live camera.</span>
        ) : cameraActive ? (
          <button type="button" className="secondary" onClick={() => sendCmd({ type: 'stop_camera' })}>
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
          <button type="button" className="secondary" onClick={() => sendCmd({ type: 'stop_mic' })}>
            <MicOff size={15} /> Stop Mic
          </button>
        ) : (
          <button
            type="button"
            className="secondary"
            disabled={!canCameraMic}
            onClick={() => sendCmd({ type: 'start_mic' })}
          >
            <Mic size={15} /> Start Mic
          </button>
        )}
        <label className="smooth-delay-select">
          Buffer delay
          <select value={delaySeconds} onChange={(event) => setDelaySeconds(Number(event.target.value))}>
            {BUFFER_OPTIONS.map((seconds) => (
              <option key={seconds} value={seconds}>{seconds} seconds</option>
            ))}
          </select>
        </label>
      </div>

      <div className="smooth-video-layout">
        <div className="smooth-video-stage" ref={stageRef} aria-live="off">
          <canvas
            className="smooth-video-canvas"
            ref={canvasRef}
            style={{ visibility: hasPlaybackFrame ? 'visible' : 'hidden' }}
            aria-label={`Interpolated delayed live camera from the ${cameraFacing} camera`}
          />
          {!hasPlaybackFrame && (
            <div className="smooth-video-placeholder">
              <Film size={35} />
              <strong>
                {!canCameraMic
                  ? 'Camera access unavailable'
                  : !cameraActive
                    ? 'Start the camera to begin'
                    : 'Filling playback buffer'}
              </strong>
              <span>
                {!canCameraMic
                  ? 'Start the phone service in Mid mode or higher, then return here.'
                  : !cameraActive
                    ? 'Smooth Video will start after the phone camera sends frames.'
                    : `Waiting for ${delaySeconds} seconds of camera frames (${bufferedSeconds.toFixed(1)}s buffered).`}
              </span>
            </div>
          )}
          <button
            type="button"
            className="smooth-video-fullscreen"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Exit full screen video' : 'Show video full screen'}
            title={isFullscreen ? 'Exit full screen' : 'Full screen'}
          >
            {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
        </div>

        <aside className="smooth-video-stats" aria-label="Playback status">
          <div className="smooth-video-stat-primary">
            <span className="smooth-video-stat-label">Playback delay</span>
            <strong>
              {actualDelaySeconds === null ? `${delaySeconds}s target` : `${actualDelaySeconds.toFixed(1)}s`}
            </strong>
          </div>
          <div className="smooth-video-stat-row">
            <span>Buffer</span>
            <strong>{bufferedEnough ? 'Ready' : `${bufferedSeconds.toFixed(1)} / ${delaySeconds}s`}</strong>
          </div>
          <div className="smooth-video-stat-row">
            <span>Camera frames</span>
            <strong>{sourceFps ? `${sourceFps.toFixed(1)} FPS` : 'Waiting'}</strong>
          </div>
          <div className="smooth-video-stat-row">
            <span>Rendered</span>
            <strong>{playbackFps ? `${playbackFps} FPS` : 'Starting'}</strong>
          </div>
          <div className="smooth-video-stat-row">
            <span>Audio</span>
            <strong>
              {micActive
                ? (cameraActive
                  ? (cameraBufferReady && audioSyncReady ? 'Synced' : 'Buffering')
                  : 'Live')
                : 'Off'}
            </strong>
          </div>
          <p className="smooth-video-stat-note">
            Motion between received frames is estimated to target 30 FPS; fast movement can show artifacts,
            and rendered FPS does not increase camera capture rate. Audio uses the same browser-arrival delay.
          </p>
        </aside>
      </div>
    </section>
  );
}
