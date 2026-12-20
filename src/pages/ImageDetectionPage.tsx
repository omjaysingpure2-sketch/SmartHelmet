import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ImageUp, Loader2, ScanEye, Trash2 } from 'lucide-react';
import { DetectionResultCard } from '../components/DetectionResultCard';
import { safeApiFetch } from '../lib/apiClient';
import { drawDetectionsOnCanvas } from '../lib/canvasOverlay';
import { getVoicePhrase, I18N } from '../lib/i18n';
import { assessImageQuality, computeFileHash } from '../lib/mediaQuality';
import { captureGpsLocationOnce, speakAlert } from '../lib/voiceAndGps';
import type { DetectionAnalysisResult, NotificationType, UserSettingsData } from '../types/detection';

interface Props {
  settings: UserSettingsData;
  onDetectionComplete: (result: DetectionAnalysisResult) => Promise<void>;
  onErrorNotify: (type: NotificationType, title: string, message: string) => void;
}

const UNSUPPORTED_MSG = 'Unsupported File Format! Please upload a supported image or video file.';
const CORRUPTED_MSG = 'File Error! This file cannot be opened or processed. Please upload another file.';

function fileSignatureKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export function ImageDetectionPage({ settings, onDetectionComplete, onErrorNotify }: Props) {
  const t = I18N[settings.language || 'en'];
  const inputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inFlightRef = useRef(false);
  const processedKeyRef = useRef<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileCorrupted, setFileCorrupted] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DetectionAnalysisResult | null>(null);

  // Clean up object URLs on unmount or replace
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Draw preview image + real bounding boxes onto canvas, catching unreadable/corrupted files
  useEffect(() => {
    if (!previewUrl || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const img = new Image();
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        setFileCorrupted(true);
        setResult(null);
        setError(CORRUPTED_MSG);
        return;
      }
      setFileCorrupted(false);
      const maxW = 1280;
      const scale = Math.min(1, maxW / img.naturalWidth);
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      drawDetectionsOnCanvas(canvas, result, { sourceImage: img });
      if (!result) {
        const q = assessImageQuality(img);
        if (!q.ok) {
          setError(q.message);
        }
      }
    };
    img.onerror = () => {
      setFileCorrupted(true);
      setResult(null);
      setError(CORRUPTED_MSG);
    };
    img.src = previewUrl;
  }, [previewUrl, result]);

  const handleFileSelected = (file: File | undefined) => {
    if (!file) return;
    // Always clear previous detection result immediately when a new file is selected
    setResult(null);
    setError(null);
    setFileCorrupted(false);
    processedKeyRef.current = null;

    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl(null);
      setError(UNSUPPORTED_MSG);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (file.size === 0) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl(null);
      setError(CORRUPTED_MSG);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl(null);
      setError('Image file exceeds the 15 MB size limit.');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const clearImage = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setFileCorrupted(false);
    setResult(null);
    setError(null);
    setStatusLabel('');
    processedKeyRef.current = null;
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleAnalyze = async () => {
    if (!selectedFile || inFlightRef.current) return;
    if (fileCorrupted) {
      setError(CORRUPTED_MSG);
      return;
    }

    const contentHash = await computeFileHash(selectedFile).catch(() => fileSignatureKey(selectedFile));
    if (processedKeyRef.current === contentHash && result) {
      return; // Prevent duplicate processing of the exact same image content (even if renamed)
    }
    const currentKey = contentHash;

    inFlightRef.current = true;
    setAnalyzing(true);
    setStatusLabel('Validating & analyzing image with AI model…');
    setResult(null);
    setError(null);

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('confidenceThreshold', String(settings.confidenceThreshold));
      formData.append('captureEvidence', String(settings.captureEvidence));

      let analysis = await safeApiFetch<DetectionAnalysisResult>('/api/detect/image', {
        method: 'POST',
        body: formData,
        timeoutMs: 60000,
      });
      processedKeyRef.current = currentKey;

      if (analysis.overallStatus === 'warning' && settings.gpsEnabled) {
        const gps = await captureGpsLocationOnce(true);
        analysis = { ...analysis, gps };
      }
      if (analysis.overallStatus !== 'no_rider' && analysis.overallStatus !== 'uncertain') {
        speakAlert({
          text: getVoicePhrase(
            settings.language || 'en',
            analysis.overallStatus,
            analysis.violationType,
            {
              fallbackMessage: analysis.message,
              plateNumber: analysis.plateNumber,
              plateRecognized: analysis.plateRecognized,
            }
          ),
          alertKey: `img:${analysis.detectionId}`,
          language: settings.language || 'en',
          enabled: settings.voiceAlertsEnabled,
          cooldownMs: 1000,
        });
      }
      setResult(analysis);
      try {
        await onDetectionComplete(analysis);
      } catch (saveErr) {
        const saveMsg =
          saveErr instanceof Error ? saveErr.message : 'Unable to save detection to history.';
        setError(`Detection succeeded, but saving to history failed: ${saveMsg}`);
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Unable to analyze uploaded image.';
      const msg =
        /failed to fetch|networkerror|load failed/i.test(raw)
          ? 'AI detection backend is unavailable. Please ensure the server is running and try again.'
          : raw;
      setResult(null);
      setError(msg);
      onErrorNotify('ai_error', 'Image Detection Error', msg);
    } finally {
      inFlightRef.current = false;
      setAnalyzing(false);
      setStatusLabel('');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          {t.nav.image}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Select JPG, JPEG, PNG, or WEBP images directly from your laptop or phone storage. Works
          independently of the live camera.
        </p>
      </div>

      {/* Hidden standard file input compatible with desktop and mobile pickers */}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => handleFileSelected(e.target.files?.[0])}
      />

      {!previewUrl ? (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFileSelected(e.dataTransfer.files?.[0]);
          }}
          className="bg-white border-2 border-dashed border-slate-300 rounded-xl p-10 sm:p-14 text-center space-y-4"
        >
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
            <ImageUp className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">Upload a road or rider image</h2>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              Drag and drop here, or click below to open your Windows file explorer or mobile photo
              gallery.
            </p>
          </div>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <ImageUp className="w-4 h-4" />
            {t.camera.uploadImage}
          </button>
          <p className="text-xs text-slate-400">Supported: JPG, JPEG, PNG, WEBP · Max 15 MB</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {selectedFile?.name}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  {selectedFile ? `${(selectedFile.size / 1024).toFixed(1)} KB` : ''}
                  {result ? ` · Annotated with ${result.riders.length} rider(s)` : fileCorrupted ? ' · Unreadable file' : ' · Ready to validate & analyze'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => inputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-800 bg-white hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  Replace Image
                </button>
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={clearImage}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-red-700 bg-white hover:bg-red-50 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
                <button
                  type="button"
                  disabled={analyzing || fileCorrupted}
                  onClick={handleAnalyze}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanEye className="w-3.5 h-3.5" />}
                  {analyzing ? 'Validating…' : 'Detect Helmets & Riders'}
                </button>
              </div>
            </div>

            <div className="relative rounded-lg overflow-hidden bg-slate-950 border border-slate-200 flex items-center justify-center">
              <canvas ref={canvasRef} className="max-w-full max-h-[540px] w-auto h-auto" />
              {analyzing && (
                <div className="absolute inset-0 bg-slate-950/65 flex flex-col items-center justify-center gap-2 text-white text-sm font-medium px-4 text-center">
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <span>{statusLabel || 'Validating & analyzing image with AI model…'}</span>
                </div>
              )}
            </div>
          </div>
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
                clearImage();
                inputRef.current?.click();
              }}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-red-300 text-red-800 rounded-lg hover:bg-red-100 whitespace-nowrap"
            >
              Upload Another File
            </button>
            {selectedFile && !fileCorrupted && (
              <button
                type="button"
                disabled={analyzing}
                onClick={() => {
                  processedKeyRef.current = null;
                  void handleAnalyze();
                }}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                Try Again
              </button>
            )}
          </div>
        </div>
      )}

      {result && <DetectionResultCard result={result} language={settings.language} />}
    </div>
  );
}
