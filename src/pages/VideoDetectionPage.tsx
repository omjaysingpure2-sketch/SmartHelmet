import { useEffect, useRef, useState } from 'react';
import { AlertCircle, FileVideo, Loader2, ScanEye, Trash2 } from 'lucide-react';
import { DetectionResultCard } from '../components/DetectionResultCard';
import { safeApiFetch } from '../lib/apiClient';
import { drawDetectionsOnCanvas } from '../lib/canvasOverlay';
import { getVoicePhrase, I18N } from '../lib/i18n';
import { assessImageQuality, computeFileHash } from '../lib/mediaQuality';
import { captureGpsLocationOnce, speakAlert } from '../lib/voiceAndGps';
import type {
  DetectionAnalysisResult,
  NotificationType,
  UserSettingsData,
  VideoDetectionSummary,
} from '../types/detection';

interface Props {
  settings: UserSettingsData;
  onDetectionComplete: (result: DetectionAnalysisResult) => Promise<void>;
  onErrorNotify: (type: NotificationType, title: string, message: string) => void;
}

const UNSUPPORTED_MSG = 'Unsupported File Format! Please upload a supported image or video file.';
const CORRUPTED_MSG = 'File Error! This file cannot be opened or processed. Please upload another file.';

async function extractVideoKeyframes(
  videoUrl: string,
  maxFrames = 4
): Promise<Array<{ timestampSec: number; imageBase64: string; mimeType: string; dataUrl: string }>> {
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';

  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(CORRUPTED_MSG)), 8000);
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      resolve();
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error(CORRUPTED_MSG));
    };
  });

  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
  const count = Math.min(maxFrames, Math.max(1, duration < 2 ? 1 : maxFrames));
  const step = duration / (count + 1);

  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 360;
  const scale = Math.min(1, 960 / vw);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vw * scale));
  canvas.height = Math.max(1, Math.round(vh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize canvas for video frame extraction.');

  const out: Array<{ timestampSec: number; imageBase64: string; mimeType: string; dataUrl: string }> = [];

  for (let i = 1; i <= count; i++) {
    const t = Math.min(duration - 0.1, Math.max(0, step * i));
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Video frame seeking timed out.')), 5000);
      video.onseeked = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.currentTime = t;
    });
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const q = assessImageQuality(canvas);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    out.push({
      timestampSec: Math.round(t * 10) / 10,
      imageBase64: dataUrl,
      mimeType: 'image/jpeg',
      dataUrl,
      ...(q.ok ? {} : { qualityIssue: q.issue }),
    } as { timestampSec: number; imageBase64: string; mimeType: string; dataUrl: string });
  }

  return out;
}

export function VideoDetectionPage({ settings, onDetectionComplete, onErrorNotify }: Props) {
  const t = I18N[settings.language || 'en'];
  const inputRef = useRef<HTMLInputElement | null>(null);
  const frameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inFlightRef = useRef(false);
  const processedKeyRef = useRef<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [frameCountChoice, setFrameCountChoice] = useState<number>(4);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<VideoDetectionSummary | null>(null);
  const [framePreviews, setFramePreviews] = useState<string[]>([]);
  const [activeFrameIdx, setActiveFrameIdx] = useState(0);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  useEffect(() => {
    if (!summary || !framePreviews[activeFrameIdx] || !frameCanvasRef.current) return;
    const img = new Image();
    img.onload = () => {
      const canvas = frameCanvasRef.current;
      if (!canvas) return;
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      drawDetectionsOnCanvas(canvas, summary.frames[activeFrameIdx].result, { sourceImage: img });
    };
    img.src = framePreviews[activeFrameIdx];
  }, [summary, framePreviews, activeFrameIdx]);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    setSummary(null);
    setFramePreviews([]);
    setActiveFrameIdx(0);
    setError(null);
    processedKeyRef.current = null;

    if (!file.type.startsWith('video/')) {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setSelectedFile(null);
      setVideoUrl(null);
      setError(UNSUPPORTED_MSG);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (file.size === 0) {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setSelectedFile(null);
      setVideoUrl(null);
      setError(CORRUPTED_MSG);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setSelectedFile(null);
      setVideoUrl(null);
      setError('Video exceeds the 100 MB upload limit.');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setSelectedFile(file);
    setVideoUrl(URL.createObjectURL(file));
  };

  const clearVideo = () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setSelectedFile(null);
    setVideoUrl(null);
    setSummary(null);
    setFramePreviews([]);
    setError(null);
    setProgressText('');
    processedKeyRef.current = null;
    if (inputRef.current) inputRef.current.value = '';
  };

  const analyzeVideo = async () => {
    if (!videoUrl || !selectedFile || inFlightRef.current) return;
    const fileHash = await computeFileHash(selectedFile).catch(
      () => `${selectedFile.name}:${selectedFile.size}:${selectedFile.lastModified}`
    );
    const key = `${fileHash}:${frameCountChoice}`;
    if (processedKeyRef.current === key && summary) {
      return; // Prevent duplicate processing of the exact same video content
    }

    inFlightRef.current = true;
    setAnalyzing(true);
    setError(null);
    setSummary(null);

    try {
      setProgressText('Extracting keyframes from video…');
      const frames = await extractVideoKeyframes(videoUrl, frameCountChoice);
      const clearFrames = frames.filter((f) => !(f as { qualityIssue?: string }).qualityIssue);
      if (clearFrames.length === 0) {
        throw new Error(
          'Unable to Identify! The video does not provide enough clear information for helmet detection. Please upload a better-quality video.'
        );
      }
      setFramePreviews(frames.map((f) => f.dataUrl));

      setProgressText(`Validating & analyzing ${frames.length} video frame(s)…`);
      const data = await safeApiFetch<VideoDetectionSummary>('/api/detect/video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frames: frames.map((f) => ({
            timestampSec: f.timestampSec,
            imageBase64: f.imageBase64,
            mimeType: f.mimeType,
          })),
          confidenceThreshold: settings.confidenceThreshold,
          captureEvidence: settings.captureEvidence,
        }),
        timeoutMs: 120000,
      });
      processedKeyRef.current = key;
      setSummary(data);
      setActiveFrameIdx(0);

      // Save the highest-severity frame (or first frame) to history and announce via TTS
      let representative =
        data.frames.find((f) => f.result.overallStatus === 'warning')?.result ||
        data.frames.find((f) => f.result.overallStatus === 'safe')?.result ||
        data.frames[0]?.result;
      if (representative) {
        if (representative.overallStatus === 'warning' && settings.gpsEnabled) {
          const gps = await captureGpsLocationOnce(true);
          representative = { ...representative, gps };
        }
        if (representative.overallStatus !== 'no_rider' && representative.overallStatus !== 'uncertain') {
          speakAlert({
            text: getVoicePhrase(
              settings.language || 'en',
              representative.overallStatus,
              representative.violationType,
              {
                fallbackMessage: representative.message,
                plateNumber: representative.plateNumber,
                plateRecognized: representative.plateRecognized,
              }
            ),
            alertKey: `vid:${representative.detectionId}`,
            language: settings.language || 'en',
            enabled: settings.voiceAlertsEnabled,
            cooldownMs: 1000,
          });
        }
        try {
          await onDetectionComplete(representative);
        } catch (saveErr) {
          const saveMsg =
            saveErr instanceof Error ? saveErr.message : 'Unable to save video detection record.';
          setError(`Video analysis succeeded, but saving to history failed: ${saveMsg}`);
        }
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Unable to analyze uploaded video.';
      const msg =
        /failed to fetch|networkerror|load failed/i.test(raw)
          ? 'AI detection backend is unavailable. Please ensure the server is running and try again.'
          : raw;
      setSummary(null);
      setFramePreviews([]);
      setError(msg);
      onErrorNotify('ai_error', 'Video Detection Error', msg);
    } finally {
      inFlightRef.current = false;
      setAnalyzing(false);
      setProgressText('');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          {t.nav.video}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Upload MP4 or WebM footage from your laptop or mobile gallery. Sampled keyframes are
          analyzed for helmet compliance and triple-riding events.
        </p>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {!videoUrl ? (
        <div className="bg-white border-2 border-dashed border-slate-300 rounded-xl p-10 sm:p-14 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
            <FileVideo className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">Upload a traffic video</h2>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              Select a recorded video from Windows Explorer or your phone video library.
            </p>
          </div>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <FileVideo className="w-4 h-4" />
            {t.camera.uploadVideo}
          </button>
          <p className="text-xs text-slate-400">Supported: MP4, WebM, MOV · Max 100 MB</p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 truncate">{selectedFile?.name}</p>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {selectedFile ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={frameCountChoice}
                onChange={(e) => setFrameCountChoice(Number(e.target.value))}
                disabled={analyzing}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
              >
                <option value={2}>Sample 2 frames</option>
                <option value={4}>Sample 4 frames</option>
                <option value={6}>Sample 6 frames</option>
              </select>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-800 bg-white hover:bg-slate-50 whitespace-nowrap"
              >
                Replace
              </button>
              <button
                type="button"
                onClick={clearVideo}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-red-700 bg-white hover:bg-red-50 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={analyzeVideo}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
              >
                {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanEye className="w-3.5 h-3.5" />}
                {analyzing ? progressText || 'Analyzing…' : 'Analyze Video'}
              </button>
            </div>
          </div>

          <video
            src={videoUrl}
            controls
            playsInline
            className="w-full max-h-[420px] rounded-lg bg-slate-950 border border-slate-200"
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                clearVideo();
                inputRef.current?.click();
              }}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-red-300 text-red-800 rounded-lg hover:bg-red-100 whitespace-nowrap"
            >
              Upload Another File
            </button>
            {selectedFile && videoUrl && (
              <button
                type="button"
                disabled={analyzing}
                onClick={() => {
                  processedKeyRef.current = null;
                  void analyzeVideo();
                }}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                Try Again
              </button>
            )}
          </div>
        </div>
      )}

      {summary && (
        <div className="space-y-6">
          {/* Summary Stats */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">{summary.message}</h2>
              <span className="text-xs font-mono text-slate-600 tabular-nums">
                {summary.totalFramesAnalyzed} frames · Avg confidence {summary.averageConfidence.toFixed(1)}%
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="border border-slate-200 rounded-lg p-3">
                <div className="text-xs text-slate-500">Safe Frames</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  {summary.safeFrames}
                </div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3">
                <div className="text-xs text-slate-500">Warning Frames</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-red-700">
                  {summary.warningFrames}
                </div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3">
                <div className="text-xs text-slate-500">Triple-Riding Events</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-red-700">
                  {summary.tripleRidingEvents}
                </div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3">
                <div className="text-xs text-slate-500">Max Riders / Frame</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {summary.maxRiderCount}
                </div>
              </div>
            </div>
          </div>

          {/* Annotated Frame Selector */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {summary.frames.map((fr, idx) => (
                <button
                  key={fr.result.detectionId}
                  type="button"
                  onClick={() => setActiveFrameIdx(idx)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap font-mono tabular-nums ${
                    activeFrameIdx === idx
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Frame {idx + 1} · {fr.timestampSec}s ({fr.result.overallStatus})
                </button>
              ))}
            </div>
            <div className="rounded-lg overflow-hidden bg-slate-950 border border-slate-200 flex items-center justify-center">
              <canvas ref={frameCanvasRef} className="max-w-full max-h-[480px] w-auto h-auto" />
            </div>
          </div>

          {summary.frames[activeFrameIdx] && (
            <DetectionResultCard
              result={summary.frames[activeFrameIdx].result}
              language={settings.language}
            />
          )}
        </div>
      )}
    </div>
  );
}
