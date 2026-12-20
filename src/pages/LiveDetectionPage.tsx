import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  FileVideo,
  Focus,
  ImageUp,
  Loader2,
  Play,
  RefreshCw,
  ScanEye,
  Square,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import { DetectionResultCard } from '../components/DetectionResultCard';
import {
  buildVideoConstraints,
  formatCameraLabel,
  getDefaultFacingMode,
  isMobileDevice,
  mapCameraError,
  stopMediaStream,
  waitForVideoReadyAndPlay,
  type CameraDeviceOption,
} from '../lib/cameraUtils';
import { safeApiFetch } from '../lib/apiClient';
import { drawDetectionsOnCanvas } from '../lib/canvasOverlay';
import { getVoicePhrase, I18N, LANGUAGE_LABELS } from '../lib/i18n';
import { ActivityStabilizer, VehicleTracker } from '../lib/vehicleTracker';
import {
  ASSISTANT_RESPONSES,
  captureGpsLocationOnce,
  speakAlert,
  stopVoiceAlerts,
} from '../lib/voiceAndGps';
import type {
  AppLanguage,
  DetectionAnalysisResult,
  HardwareState,
  ModelStatusResponse,
  NotificationType,
  UserSettingsData,
} from '../types/detection';
import type { AppPage } from './HomePage';

interface Props {
  settings: UserSettingsData;
  hardware: HardwareState | null;
  modelStatus: ModelStatusResponse | null;
  onDetectionComplete: (
    result: DetectionAnalysisResult,
    options?: { skipDuplicateSave?: boolean }
  ) => Promise<void>;
  onErrorNotify: (type: NotificationType, title: string, message: string) => void;
  onNavigate: (page: AppPage) => void;
  onToggleVoice?: () => void;
  onChangeLanguage?: (lang: AppLanguage) => void;
  voiceAction?: { id: number; type: 'start_scan' | 'stop_scan' | 'scan_again' } | null;
}

export function LiveDetectionPage({
  settings,
  hardware,
  modelStatus,
  onDetectionComplete,
  onErrorNotify,
  onNavigate,
  onToggleVoice,
  onChangeLanguage,
  voiceAction,
}: Props) {
  const mobile = isMobileDevice();
  const t = I18N[settings.language || 'en'];

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const snapshotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const isAnalyzingRef = useRef(false);
  const cameraStartingRef = useRef(false);
  const autoTimerRef = useRef<number | null>(null);
  const trackerRef = useRef<VehicleTracker>(new VehicleTracker());
  const stabilizerRef = useRef<ActivityStabilizer>(new ActivityStabilizer());
  const latestResultRef = useRef<DetectionAnalysisResult | null>(null);
  const lastVoiceActionIdRef = useRef<number | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraStatusMsg, setCameraStatusMsg] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<CameraDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  // Laptop defaults to "user" (built-in webcam); Android defaults to "environment" (rear road camera)
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>(() =>
    getDefaultFacingMode(mobile)
  );
  const [resolution, setResolution] = useState<string>('');

  const [analyzing, setAnalyzing] = useState(false);
  const [autoAnalyze, setAutoAnalyze] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [result, setResult] = useState<DetectionAnalysisResult | null>(null);
  const [activeTracks, setActiveTracks] = useState(0);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number }>({
    min: 1,
    max: 3,
    step: 0.1,
  });
  const [zoomMode, setZoomMode] = useState<'hardware' | 'digital'>('digital');
  const [autofocusSupported, setAutofocusSupported] = useState(false);
  const [autofocusEnabled, setAutofocusEnabled] = useState(true);

  useEffect(() => {
    latestResultRef.current = result;
  }, [result]);

  const syncOverlaySize = useCallback(() => {
    const canvas = overlayRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const rect = video.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const rw = Math.round(rect.width);
      const rh = Math.round(rect.height);
      if (canvas.width !== rw || canvas.height !== rh) {
        canvas.width = rw;
        canvas.height = rh;
      }
      drawDetectionsOnCanvas(canvas, latestResultRef.current);
    }
  }, []);

  const stopCamera = useCallback(() => {
    setAutoAnalyze(false);
    if (autoTimerRef.current !== null) {
      window.clearInterval(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    stopVoiceAlerts();
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraLoading(false);
    setResolution('');
    setCameraStatusMsg(null);
    setZoom(1);
    setZoomRange({ min: 1, max: 3, step: 0.1 });
    setZoomMode('digital');
    setAutofocusSupported(false);
    setAutofocusEnabled(true);
    trackerRef.current.reset();
    stabilizerRef.current.reset();
    setActiveTracks(0);
    if (overlayRef.current) {
      const ctx = overlayRef.current.getContext('2d');
      ctx?.clearRect(0, 0, overlayRef.current.width, overlayRef.current.height);
    }
  }, []);

  const refreshCameraList = useCallback(
    async (activeTrackDeviceId?: string | null) => {
      if (!navigator.mediaDevices?.enumerateDevices) return [];
      const all = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = all.filter((d) => d.kind === 'videoinput');
      const formatted = videoInputs.map((d, idx) => formatCameraLabel(d, idx, mobile));
      setCameras(formatted);
      if (activeTrackDeviceId) {
        setSelectedDeviceId(activeTrackDeviceId);
      }
      return formatted;
    },
    [mobile]
  );

  const startCamera = useCallback(
    async (overrideDeviceId?: string, overrideFacing?: 'user' | 'environment') => {
      if (cameraStartingRef.current) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        const msg =
          'Camera API (navigator.mediaDevices.getUserMedia) is unavailable. Open this app over HTTPS or http://localhost.';
        setCameraError(msg);
        setCameraStatusMsg(null);
        onErrorNotify('camera_error', 'Camera API Unavailable', msg);
        return;
      }

      const video = videoRef.current;
      if (!video) {
        setCameraError('Camera preview element (#cameraPreview) not found in the page.');
        return;
      }

      cameraStartingRef.current = true;
      video.setAttribute('playsinline', 'true');
      video.setAttribute('webkit-playsinline', 'true');
      video.muted = true;

      setCameraLoading(true);
      setCameraError(null);
      setCameraStatusMsg(t.camera.opening);
      setAnalysisError(null);

      // Stop any existing stream first to prevent duplicate streams or black-screen locks
      stopMediaStream(streamRef.current);
      streamRef.current = null;
      video.srcObject = null;

      let stream: MediaStream | null = null;
      try {
        const targetFacing = overrideFacing || facingMode;
        const primaryConstraints = buildVideoConstraints({
          deviceId: overrideDeviceId || null,
          facingMode: targetFacing,
          relaxed: false,
        });

        try {
          stream = await navigator.mediaDevices.getUserMedia(primaryConstraints);
        } catch (firstErr) {
          const errName =
            firstErr && typeof firstErr === 'object' && 'name' in firstErr
              ? String((firstErr as { name?: string }).name)
              : '';
          // Graceful retry with relaxed constraints if ideal resolution/device fails
          if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
            stream = await navigator.mediaDevices.getUserMedia(
              buildVideoConstraints({
                deviceId: overrideDeviceId || null,
                facingMode: targetFacing,
                relaxed: true,
              })
            );
          } else {
            throw firstErr;
          }
        }

        // Wait for metadata, play(), and verify actual videoWidth/videoHeight frames arrive
        const dims = await waitForVideoReadyAndPlay(video, stream);

        streamRef.current = stream;
        setResolution(`${dims.width}×${dims.height}`);
        setCameraActive(true);

        const activeTrack = stream.getVideoTracks()[0];
        if (activeTrack) {
          activeTrack.onended = () => {
            if (streamRef.current === stream) {
              setCameraActive(false);
              setAutoAnalyze(false);
              setResolution('');
              setCameraStatusMsg(null);
              setCameraError('Camera stream ended unexpectedly. Click Retry Camera to restart.');
              streamRef.current = null;
            }
          };
        }
        const activeSettings = (activeTrack?.getSettings?.() ?? {}) as Record<string, unknown>;
        const activeCaps = (activeTrack?.getCapabilities?.() ?? {}) as Record<string, unknown>;

        const zoomCap = activeCaps.zoom as { min?: number; max?: number; step?: number } | undefined;
        if (
          zoomCap &&
          typeof zoomCap.min === 'number' &&
          typeof zoomCap.max === 'number' &&
          zoomCap.max > zoomCap.min
        ) {
          const step = typeof zoomCap.step === 'number' && zoomCap.step > 0 ? zoomCap.step : 0.1;
          const initialZoom =
            typeof activeSettings.zoom === 'number'
              ? Math.min(zoomCap.max, Math.max(zoomCap.min, activeSettings.zoom))
              : zoomCap.min;
          setZoomMode('hardware');
          setZoomRange({ min: zoomCap.min, max: zoomCap.max, step });
          setZoom(initialZoom);
        } else {
          setZoomMode('digital');
          setZoomRange({ min: 1, max: 3, step: 0.1 });
          setZoom(1);
        }

        const focusModes = activeCaps.focusMode;
        if (Array.isArray(focusModes) && focusModes.includes('continuous')) {
          setAutofocusSupported(true);
          setAutofocusEnabled(activeSettings.focusMode !== 'manual');
        } else {
          setAutofocusSupported(false);
          setAutofocusEnabled(true);
        }

        const activeLabel = activeTrack?.label || (mobile ? 'Phone Camera' : 'Laptop Webcam');
        await refreshCameraList(
          typeof activeSettings.deviceId === 'string' ? activeSettings.deviceId : null
        );

        setCameraStatusMsg(`${t.camera.readyPrefix} · ${activeLabel} (${dims.width}×${dims.height})`);
        syncOverlaySize();
      } catch (err) {
        if (stream) stopMediaStream(stream);
        streamRef.current = null;
        video.srcObject = null;
        setCameraActive(false);
        setResolution('');
        setCameraStatusMsg(null);
        const readable = mapCameraError(err);
        setCameraError(readable);
        onErrorNotify('camera_error', 'Camera Access Error', readable);
        console.error('Camera start error:', err);
      } finally {
        cameraStartingRef.current = false;
        setCameraLoading(false);
      }
    },
    [facingMode, mobile, onErrorNotify, refreshCameraList, syncOverlaySize, t.camera.opening, t.camera.readyPrefix]
  );

  // Stop all tracks when leaving Live Detection page
  useEffect(() => {
    return () => {
      if (autoTimerRef.current !== null) {
        window.clearInterval(autoTimerRef.current);
      }
      stopVoiceAlerts();
      stopMediaStream(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  // Keep overlay canvas aligned to rendered video element using ResizeObserver
  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncOverlaySize());
    ro.observe(video);
    return () => ro.disconnect();
  }, [syncOverlaySize]);

  useEffect(() => {
    syncOverlaySize();
  }, [result, cameraActive, syncOverlaySize]);

  // Draw the frozen captured snapshot with its matching bounding boxes inside the Last Analyzed Snapshot card
  useEffect(() => {
    const canvas = snapshotCanvasRef.current;
    if (!canvas || !snapshotUrl) return;
    const img = new Image();
    img.onload = () => {
      canvas.width = img.naturalWidth || 640;
      canvas.height = img.naturalHeight || 360;
      drawDetectionsOnCanvas(canvas, result, { sourceImage: img });
    };
    img.src = snapshotUrl;
  }, [snapshotUrl, result]);

  const handleCameraSwitch = async (newDeviceId: string) => {
    setSelectedDeviceId(newDeviceId);
    if (cameraActive) {
      await startCamera(newDeviceId || undefined);
    }
  };

  const handleMobileFacingSwitch = async (mode: 'user' | 'environment') => {
    setFacingMode(mode);
    setSelectedDeviceId('');
    await startCamera(undefined, mode);
  };

  const handleZoomChange = useCallback(
    async (rawVal: number) => {
      const clamped = Math.min(zoomRange.max, Math.max(zoomRange.min, rawVal));
      setZoom(clamped);
      if (zoomMode !== 'hardware') return;
      const track = streamRef.current?.getVideoTracks?.()[0];
      if (!track?.applyConstraints) return;
      try {
        await track.applyConstraints({
          advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
        });
      } catch (err) {
        console.warn('Hardware zoom constraint failed; falling back to digital zoom:', err);
        setZoomMode('digital');
        setZoomRange({ min: 1, max: 3, step: 0.1 });
        setZoom(Math.min(3, Math.max(1, clamped)));
      }
    },
    [zoomMode, zoomRange.max, zoomRange.min]
  );

  const handleToggleAutofocus = useCallback(async () => {
    if (!autofocusSupported) return;
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track?.applyConstraints) return;
    const nextEnabled = !autofocusEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ focusMode: nextEnabled ? 'continuous' : 'manual' } as MediaTrackConstraintSet],
      });
      setAutofocusEnabled(nextEnabled);
    } catch (err) {
      console.warn('Autofocus mode toggle failed:', err);
    }
  }, [autofocusEnabled, autofocusSupported]);

  const captureAndAnalyze = useCallback(async (options?: { freshManualScan?: boolean }) => {
    const video = videoRef.current;
    const isFreshManual = Boolean(options?.freshManualScan);

    if (isAnalyzingRef.current) {
      return;
    }
    if (!cameraActive || !video) {
      if (isFreshManual) {
        setAnalysisError('Start the camera first before capturing a photo.');
      }
      return;
    }
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      if (isFreshManual) {
        setAnalysisError('Camera video frame is not ready yet. Wait a second for live frames and try again.');
      }
      return;
    }
    if (modelStatus && !modelStatus.available) {
      const msg =
        modelStatus.capabilities?.missingSetupMessage ||
        modelStatus.message ||
        'AI detection model is not loaded on the server.';
      setAnalysisError(msg);
      return;
    }

    if (isFreshManual) {
      // Clear previous result, snapshot preview, overlay, and temporal window so Capture / Scan Again always runs fresh
      setResult(null);
      setSnapshotUrl(null);
      latestResultRef.current = null;
      trackerRef.current.reset();
      stabilizerRef.current.reset();
      setActiveTracks(0);
      if (overlayRef.current) {
        const octx = overlayRef.current.getContext('2d');
        octx?.clearRect(0, 0, overlayRef.current.width, overlayRef.current.height);
      }
      if (snapshotCanvasRef.current) {
        const sctx = snapshotCanvasRef.current.getContext('2d');
        sctx?.clearRect(0, 0, snapshotCanvasRef.current.width, snapshotCanvasRef.current.height);
      }
    }

    isAnalyzingRef.current = true;
    setAnalyzing(true);
    setAnalysisError(null);

    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      // Speed tuning: lighter payload on continuous auto-scans, full crispness on manual snapshots (ANPR)
      const maxDim = isFreshManual ? 1024 : 768;
      const jpegQuality = isFreshManual ? 0.86 : 0.78;
      const scale = Math.min(1, maxDim / vw);
      const cw = Math.round(vw * scale);
      const ch = Math.round(vh * scale);

      if (!captureCanvasRef.current) {
        captureCanvasRef.current = document.createElement('canvas');
      }
      const cap = captureCanvasRef.current;
      cap.width = cw;
      cap.height = ch;
      const ctx = cap.getContext('2d');
      if (!ctx) throw new Error('Unable to read video frame canvas.');
      if (zoomMode === 'digital' && zoom > 1.01) {
        const sw = vw / zoom;
        const sh = vh / zoom;
        const sx = (vw - sw) / 2;
        const sy = (vh - sh) / 2;
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, cw, ch);
      } else {
        ctx.drawImage(video, 0, 0, cw, ch);
      }

      const dataUrl = cap.toDataURL('image/jpeg', jpegQuality);
      if (!dataUrl || dataUrl.length < 200 || !dataUrl.startsWith('data:image/jpeg;base64,')) {
        throw new Error('Captured photo frame was empty. Check that your camera is unobstructed and try again.');
      }
      setSnapshotUrl(dataUrl);

      const rawResult = await safeApiFetch<DetectionAnalysisResult>('/api/detect/frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType: 'image/jpeg',
          confidenceThreshold: settings.confidenceThreshold,
          captureEvidence: settings.captureEvidence,
        }),
        timeoutMs: 45000,
      });
      const tracked = trackerRef.current.update(rawResult);
      setActiveTracks(tracked.activeTracks);
      let enriched = stabilizerRef.current.stabilize(tracked.enriched, {
        isAutoScan: !isFreshManual,
      });

      // Capture real GPS fix only when an actual violation occurs (never continuously!)
      if (enriched.overallStatus === 'warning' && settings.gpsEnabled) {
        const gps = await captureGpsLocationOnce(true);
        enriched = { ...enriched, gps };
      }

      setResult(enriched);

      // Voice safety announcement (multilingual, cooldown-gated, actual results only)
      // Never announce a traffic violation when status is 'uncertain' or 'no_rider'.
      const activeLang: AppLanguage = settings.language || 'en';
      if (enriched.overallStatus === 'no_rider') {
        if (isFreshManual) {
          speakAlert({
            text: ASSISTANT_RESPONSES[activeLang].noRider,
            alertKey: `no_rider:${activeLang}:${enriched.detectionId}`,
            language: activeLang,
            enabled: settings.voiceAlertsEnabled,
            cooldownMs: 1000,
          });
        }
      } else if (enriched.overallStatus !== 'uncertain' && !tracked.isDuplicateViolation) {
        speakAlert({
          text: getVoicePhrase(
            activeLang,
            enriched.overallStatus,
            enriched.violationType,
            {
              fallbackMessage: enriched.message,
              plateNumber: enriched.plateNumber,
              plateRecognized: enriched.plateRecognized,
            }
          ),
          alertKey: `${enriched.overallStatus}:${enriched.violationType}:${enriched.message}:${enriched.plateRecognized ? enriched.plateNumber : ''}`,
          language: activeLang,
          enabled: settings.voiceAlertsEnabled,
          cooldownMs: isFreshManual ? 1000 : undefined,
        });
      }

      try {
        await onDetectionComplete(enriched, {
          skipDuplicateSave: tracked.isDuplicateViolation,
        });
      } catch (saveErr) {
        const saveMsg =
          saveErr instanceof Error ? saveErr.message : 'Unable to save detection record.';
        setAnalysisError(`Detection completed, but saving to history failed: ${saveMsg}`);
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Unable to analyze camera frame.';
      const msg =
        /failed to fetch|networkerror|load failed/i.test(raw)
          ? 'Backend disconnected or network error. Check that the Express server is running and try again.'
          : raw;
      setAnalysisError(msg);
      onErrorNotify('ai_error', 'Live Detection Error', msg);
    } finally {
      isAnalyzingRef.current = false;
      setAnalyzing(false);
    }
  }, [
    cameraActive,
    modelStatus,
    onDetectionComplete,
    onErrorNotify,
    settings.captureEvidence,
    settings.confidenceThreshold,
    settings.gpsEnabled,
    settings.language,
    settings.voiceAlertsEnabled,
    zoom,
    zoomMode,
  ]);

  useEffect(() => {
    if (!autoAnalyze || !cameraActive) {
      if (autoTimerRef.current !== null) {
        window.clearInterval(autoTimerRef.current);
        autoTimerRef.current = null;
      }
      return;
    }

    const intervalMs = Math.max(2500, settings.autoAnalyzeIntervalSec * 1000);
    captureAndAnalyze({ freshManualScan: false });
    autoTimerRef.current = window.setInterval(() => {
      captureAndAnalyze({ freshManualScan: false });
    }, intervalMs);

    return () => {
      if (autoTimerRef.current !== null) {
        window.clearInterval(autoTimerRef.current);
        autoTimerRef.current = null;
      }
    };
  }, [autoAnalyze, cameraActive, captureAndAnalyze, settings.autoAnalyzeIntervalSec]);

  // Execute voice-assistant camera/scan commands once per command id
  useEffect(() => {
    if (!voiceAction || voiceAction.id === lastVoiceActionIdRef.current) return;
    lastVoiceActionIdRef.current = voiceAction.id;
    const lang: AppLanguage = settings.language || 'en';
    const r = ASSISTANT_RESPONSES[lang];

    if (voiceAction.type === 'start_scan') {
      void startCamera(selectedDeviceId || undefined).then(() => {
        if (streamRef.current) {
          speakAlert({
            text: r.cameraStarted,
            alertKey: `voice-cmd:start:${voiceAction.id}`,
            language: lang,
            enabled: settings.voiceAlertsEnabled,
            cooldownMs: 300,
          });
        }
      });
    } else if (voiceAction.type === 'stop_scan') {
      stopCamera();
      speakAlert({
        text: r.cameraStopped,
        alertKey: `voice-cmd:stop:${voiceAction.id}`,
        language: lang,
        enabled: settings.voiceAlertsEnabled,
        cooldownMs: 300,
      });
    } else if (voiceAction.type === 'scan_again') {
      if (cameraActive) {
        speakAlert({
          text: r.scanning,
          alertKey: `voice-cmd:scan:${voiceAction.id}`,
          language: lang,
          enabled: settings.voiceAlertsEnabled,
          cooldownMs: 300,
        });
        void captureAndAnalyze({ freshManualScan: true });
      } else {
        setAnalysisError('Start the camera first before scanning again.');
      }
    }
  }, [
    cameraActive,
    captureAndAnalyze,
    selectedDeviceId,
    settings.language,
    settings.voiceAlertsEnabled,
    startCamera,
    stopCamera,
    voiceAction,
  ]);

  return (
    <div className="space-y-6">
      {/* Header & Model Status */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {t.nav.live}
          </h1>
          <p className="text-sm text-slate-600 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
              <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                {cameraActive && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                )}
                {cameraLoading && !cameraActive && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                    cameraActive
                      ? 'bg-emerald-500'
                      : cameraLoading
                        ? 'bg-amber-400 animate-pulse'
                        : cameraError
                          ? 'bg-red-500'
                          : 'bg-slate-400'
                  }`}
                />
              </span>
              <span>
                {cameraActive
                  ? t.camera.readyPrefix
                  : cameraLoading
                    ? t.camera.opening
                    : cameraError
                      ? 'Camera error'
                      : t.camera.stoppedTitle}
              </span>
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>
              {mobile
                ? 'Android / mobile mode: rear road camera is default.'
                : 'Laptop / desktop mode: built-in webcam opens first (facingMode: user).'}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className={modelStatus?.available ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
              {modelStatus?.available ? t.camera.aiOnline : t.camera.aiOffline}
            </span>
          </p>
        </div>

        {/* Independent Upload Shortcuts + Voice & Language Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {onChangeLanguage && (
            <select
              aria-label={t.settings.language}
              value={settings.language || 'en'}
              onChange={(e) => onChangeLanguage(e.target.value as AppLanguage)}
              className="px-2.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 shrink-0"
            >
              {(Object.keys(LANGUAGE_LABELS) as AppLanguage[]).map((code) => (
                <option key={code} value={code}>
                  {LANGUAGE_LABELS[code]}
                </option>
              ))}
            </select>
          )}
          {onToggleVoice && (
            <button
              type="button"
              onClick={onToggleVoice}
              title={t.settings.voiceAlerts}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                settings.voiceAlertsEnabled
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {settings.voiceAlertsEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              {settings.voiceAlertsEnabled ? t.camera.voiceOn : t.camera.voiceOff}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onNavigate('image');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <ImageUp className="w-3.5 h-3.5" />
            {t.camera.uploadImage}
          </button>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onNavigate('video');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FileVideo className="w-3.5 h-3.5" />
            {t.camera.uploadVideo}
          </button>
        </div>
      </div>

      {/* Main Split: Live Video Feed + Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-4">
          {/* Camera Preview Container: <video> is ALWAYS mounted with real dimensions (never display:none) */}
          <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-slate-950 border border-slate-300">
            <video
              id="cameraPreview"
              ref={videoRef}
              autoPlay
              muted
              playsInline
              style={
                zoomMode === 'digital' && zoom > 1.01
                  ? { transform: `scale(${zoom})` }
                  : undefined
              }
              className="block w-full h-full object-cover origin-center bg-slate-950 transition-transform duration-150"
            />
            <canvas
              ref={overlayRef}
              className="absolute inset-0 w-full h-full pointer-events-none z-10"
            />

            {!cameraActive && !cameraLoading && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center text-center p-6 bg-slate-900 text-slate-200 gap-2">
                {cameraError ? (
                  <>
                    <AlertCircle className="w-10 h-10 text-red-400" />
                    <p className="text-base font-semibold text-white">Unable to open camera</p>
                    <p className="text-xs text-slate-300 max-w-md leading-relaxed">
                      {cameraError}
                    </p>
                    <button
                      type="button"
                      onClick={() => void startCamera(selectedDeviceId || undefined)}
                      className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Retry Camera
                    </button>
                  </>
                ) : (
                  <>
                    <Camera className="w-10 h-10 text-slate-400 mb-1" />
                    <p className="text-base font-semibold text-white">{t.camera.stoppedTitle}</p>
                    <p className="text-sm text-slate-400 max-w-md">
                      Click <span className="text-white font-medium">{t.camera.start}</span> to open your{' '}
                      {mobile ? 'phone camera' : 'laptop webcam'}, or use Upload Image / Video independently.
                    </p>
                  </>
                )}
              </div>
            )}

            {cameraLoading && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-950/90 text-white gap-2 px-4 text-center">
                <Loader2 className="w-7 h-7 animate-spin" />
                <span className="text-sm font-medium">{t.camera.opening}</span>
              </div>
            )}

            {analyzing && cameraActive && (
              <div className="absolute top-3 right-3 z-20 px-3 py-1.5 rounded-lg bg-slate-950/80 text-white text-xs font-medium flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {t.camera.analyzing}
              </div>
            )}

            {cameraActive && resolution && (
              <div className="absolute bottom-3 left-3 z-20 px-2.5 py-1 rounded-md bg-slate-950/75 text-slate-100 text-[11px] font-mono tabular-nums inline-flex items-center gap-2">
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                <span>
                  LIVE · {resolution} · {activeTracks} tracked vehicle{activeTracks === 1 ? '' : 's'}
                </span>
              </div>
            )}
          </div>

          {/* Camera Status Message */}
          {cameraStatusMsg && !cameraError && (
            <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{cameraStatusMsg}</span>
            </div>
          )}

          {/* Model Unavailable Setup Notice */}
          {modelStatus && !modelStatus.available && (
            <div className="flex items-start gap-2.5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
              <span>
                {modelStatus.capabilities?.missingSetupMessage || modelStatus.message}
              </span>
            </div>
          )}

          {/* Errors */}
          {cameraError && (
            <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
              <span>{cameraError}</span>
            </div>
          )}
          {analysisError && (
            <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
              <span>{analysisError}</span>
            </div>
          )}

          {/* Camera Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={() => startCamera(selectedDeviceId || undefined)}
                  disabled={cameraLoading}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  <Camera className="w-4 h-4" />
                  {t.camera.start}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <CameraOff className="w-4 h-4" />
                  {t.camera.stop}
                </button>
              )}

              <button
                type="button"
                disabled={!cameraActive || analyzing}
                onClick={() => captureAndAnalyze({ freshManualScan: true })}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border border-slate-300 bg-white text-slate-900 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanEye className="w-4 h-4" />}
                {analyzing
                  ? t.camera.analyzing
                  : !snapshotUrl && settings.language === 'en'
                    ? 'Capture Photo'
                    : t.camera.capture}
              </button>

              <button
                type="button"
                disabled={!cameraActive}
                onClick={() => setAutoAnalyze((prev) => !prev)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  autoAnalyze
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                {autoAnalyze ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {autoAnalyze ? `${t.camera.autoOn} (${settings.autoAnalyzeIntervalSec}s)` : t.camera.autoOff}
              </button>
            </div>

            {/* Camera Device Selector + Mobile Toggle */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-3 border-t border-slate-100">
              <div className="flex-1 min-w-0">
                <label htmlFor="camera-select" className="block text-xs font-medium text-slate-600 mb-1">
                  {t.camera.activeDevice}
                </label>
                <select
                  id="camera-select"
                  value={selectedDeviceId}
                  onChange={(e) => handleCameraSwitch(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                >
                  {cameras.length === 0 ? (
                    <option value="">
                      {mobile ? 'Default Phone Rear Camera' : 'Default Laptop Webcam'}
                    </option>
                  ) : (
                    cameras.map((cam) => (
                      <option key={cam.deviceId} value={cam.deviceId}>
                        {cam.label}
                        {cam.friendlyType === 'integrated' ? ' (Built-in)' : ''}
                        {cam.friendlyType === 'phone_link' ? ' (External / Phone Link)' : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="flex items-end gap-2 shrink-0">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => handleMobileFacingSwitch('user')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      facingMode === 'user'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.camera.front}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMobileFacingSwitch('environment')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      facingMode === 'environment'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.camera.rear}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => refreshCameraList(selectedDeviceId || null)}
                  title="Refresh camera list"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {t.camera.refresh}
                </button>
              </div>
            </div>

            {/* Zoom & Autofocus Controls */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-3 border-t border-slate-100">
              <div className="flex-1 min-w-0 flex items-center gap-2.5">
                <label
                  htmlFor="camera-zoom-slider"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap shrink-0"
                >
                  <ZoomIn className="w-3.5 h-3.5 text-slate-500" />
                  <span>Zoom</span>
                </label>
                <input
                  id="camera-zoom-slider"
                  type="range"
                  min={zoomRange.min}
                  max={zoomRange.max}
                  step={zoomRange.step}
                  value={zoom}
                  disabled={!cameraActive}
                  onChange={(e) => {
                    void handleZoomChange(Number(e.target.value));
                  }}
                  className="flex-1 min-w-0 accent-slate-900 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                />
                <span className="text-xs font-mono tabular-nums text-slate-800 w-10 text-right shrink-0">
                  {zoom.toFixed(1)}x
                </span>
                <span className="text-[11px] font-medium text-slate-500 px-1.5 py-0.5 rounded bg-slate-100 whitespace-nowrap shrink-0">
                  {zoomMode === 'hardware' ? 'Optical' : 'Digital'}
                </span>
                {zoom > zoomRange.min + 0.01 && (
                  <button
                    type="button"
                    disabled={!cameraActive}
                    onClick={() => {
                      void handleZoomChange(zoomRange.min);
                    }}
                    className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap shrink-0 disabled:opacity-40"
                  >
                    Reset
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={!cameraActive || !autofocusSupported}
                onClick={() => {
                  void handleToggleAutofocus();
                }}
                title={
                  autofocusSupported
                    ? 'Toggle camera continuous autofocus'
                    : 'Camera hardware does not expose manual focus control'
                }
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${
                  autofocusSupported && autofocusEnabled
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Focus className="w-3.5 h-3.5" />
                {!autofocusSupported
                  ? 'Fixed Focus'
                  : autofocusEnabled
                    ? 'Autofocus: ON'
                    : 'Autofocus: Manual'}
              </button>
            </div>
          </div>
        </div>

        {/* Right Side Panel: Live Hardware Status + Last Captured Frame */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-slate-900 text-white rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">ESP32-S3 LED Output</h2>
              <span className={`text-xs font-mono ${hardware?.online ? 'text-emerald-400' : 'text-slate-400'}`}>
                {hardware?.online ? 'Online' : 'Standby'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-700 p-3 bg-slate-800/70">
                <div className="text-xs text-slate-400">Green LED</div>
                <div className={`text-sm font-semibold mt-0.5 ${result?.ledCommand === 'SAFE' ? 'text-emerald-400' : 'text-slate-500'}`}>
                  {result?.ledCommand === 'SAFE' ? 'ON · Safe' : 'OFF'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-700 p-3 bg-slate-800/70">
                <div className="text-xs text-slate-400">Red LED</div>
                <div className={`text-sm font-semibold mt-0.5 ${result?.ledCommand === 'WARNING' ? 'text-red-400' : 'text-slate-500'}`}>
                  {result?.ledCommand === 'WARNING' ? 'ON · Alert' : 'OFF'}
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Buzzer-free design. Ordinary pedestrians and frames below{' '}
              <span className="font-mono text-slate-200">{settings.confidenceThreshold}%</span> never
              trigger violation alerts.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">{t.camera.lastSnapshot}</h2>
              {analyzing && snapshotUrl && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Analyzing…
                </span>
              )}
            </div>
            {snapshotUrl ? (
              <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-950">
                <canvas
                  ref={snapshotCanvasRef}
                  aria-label="Most recent captured camera frame with bounding boxes"
                  className="block w-full aspect-video object-contain bg-slate-950"
                />
                {analyzing && (
                  <div className="absolute inset-0 bg-slate-950/55 flex flex-col items-center justify-center gap-1.5 text-white text-xs font-medium">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{t.camera.analyzing}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="w-full aspect-video rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-xs text-slate-500 p-4 text-center">
                {t.camera.snapshotEmpty}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Analyzing State & Detailed Detection Verdict */}
      {analyzing && !result && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center gap-3 text-sm text-slate-700">
          <Loader2 className="w-5 h-5 animate-spin text-slate-900 shrink-0" />
          <div>
            <p className="font-semibold text-slate-900">{t.camera.analyzing}</p>
            <p className="text-xs text-slate-500 mt-0.5">
              Running activity recognition, rider verification, helmet compliance, and ANPR on your captured photo.
            </p>
          </div>
        </div>
      )}
      {result && <DetectionResultCard result={result} language={settings.language} />}
    </div>
  );
}
