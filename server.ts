import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import {
  analyzeImageWithAI,
  DETECTION_MODEL,
  hasValidImageSignature,
  isModelConfigured,
  validateUploadedMediaWithAI,
  VALIDATION_MESSAGES,
} from './server/aiDetector.ts';
import { askRoadSafetyAssistant } from './server/safetyAssistant.ts';
import { parseMultipartForm } from './server/multipart.ts';
import type {
  DetectionAnalysisResult,
  HardwareState,
  LedCommand,
  NotificationRecord,
  VideoDetectionSummary,
  VideoFrameAnalysis,
} from './src/types/detection.ts';

const PORT = Number(process.env.PORT) || 3000;
const EVIDENCE_DIR = path.resolve(process.cwd(), 'evidence_store');
if (!fs.existsSync(EVIDENCE_DIR)) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
}

// In-memory recent cache strictly for API completeness / ESP32-S3 polling
const recentDetections: DetectionAnalysisResult[] = [];
const recentNotifications: NotificationRecord[] = [];
const MAX_RECENT = 100;

let hardwareState: HardwareState = {
  deviceName: 'ESP32-S3 Safety Beacon',
  deviceIp: '',
  communicationMode: 'http_poll',
  online: false,
  statusSource: 'awaiting_device',
  lastHeartbeatIso: null,
  lastCommand: 'UNCERTAIN',
  lastCommandAtIso: null,
  lastCommandMessage: 'Awaiting first AI detection verdict.',
  greenLed: false,
  redLed: false,
  buzzerInstalled: false,
  rssi: null,
  firmwareVersion: null,
  pushDeliveryError: null,
};

function refreshHardwareOnlineFlag(): HardwareState {
  if (hardwareState.lastHeartbeatIso) {
    const elapsedMs = Date.now() - Date.parse(hardwareState.lastHeartbeatIso);
    if (elapsedMs > 20000 && hardwareState.statusSource === 'heartbeat') {
      hardwareState = {
        ...hardwareState,
        online: false,
        statusSource: 'awaiting_device',
      };
    }
  }
  return hardwareState;
}

function saveEvidenceFile(base64Data: string, mimeType: string): string | undefined {
  try {
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    const clean = base64Data.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(clean, 'base64');
    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      return undefined;
    }
    const filename = `ev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(EVIDENCE_DIR, filename), buffer);
    return `/api/evidence/${filename}`;
  } catch {
    return undefined;
  }
}

function pushServerNotification(
  type: NotificationRecord['type'],
  title: string,
  message: string,
  severity: NotificationRecord['severity']
) {
  recentNotifications.unshift({
    id: `NTF-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    ownerId: 'system',
    type,
    title,
    message,
    severity,
    read: false,
    timestampIso: new Date().toISOString(),
  });
  if (recentNotifications.length > MAX_RECENT) {
    recentNotifications.pop();
  }
}

function isSafeLocalOrPublicHost(ipOrHost: string): boolean {
  const trimmed = ipOrHost.trim();
  if (!trimmed) return false;
  if (!/^(https?:\/\/)?[a-zA-Z0-9.\-]+(:\d{1,5})?$/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `http://${trimmed}`);
    const host = parsed.hostname.toLowerCase();
    // Reject loopback, unspecified, and cloud link-local metadata endpoints
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('127.') ||
      host.startsWith('169.254.') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function dispatchToHardware(command: LedCommand, message: string, overrideIp?: string, overrideMode?: 'http_poll' | 'http_push') {
  const targetIp = (overrideIp !== undefined ? overrideIp : hardwareState.deviceIp).trim();
  const mode = overrideMode || hardwareState.communicationMode;
  const greenLed = command === 'SAFE';
  const redLed = command === 'WARNING';
  const nowIso = new Date().toISOString();

  hardwareState = {
    ...hardwareState,
    deviceIp: targetIp,
    communicationMode: mode,
    lastCommand: command,
    lastCommandAtIso: nowIso,
    lastCommandMessage: message.slice(0, 200),
    greenLed,
    redLed,
    pushDeliveryError: null,
  };

  if (mode === 'http_push' && targetIp && isSafeLocalOrPublicHost(targetIp)) {
    const baseUrl = targetIp.startsWith('http') ? targetIp : `http://${targetIp}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const resp = await fetch(
        `${baseUrl.replace(/\/$/, '')}/led?state=${encodeURIComponent(command)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: command, green: greenLed, red: redLed, message, buzzer: false }),
          signal: controller.signal,
        }
      );
      if (!resp.ok) {
        throw new Error(`ESP32-S3 responded with HTTP ${resp.status}.`);
      }
      hardwareState = {
        ...hardwareState,
        online: true,
        statusSource: 'push_ok',
        lastHeartbeatIso: nowIso,
        pushDeliveryError: null,
      };
      return { delivered: true, mode: 'http_push', state: hardwareState };
    } catch (err) {
      const reason =
        err instanceof Error && err.name === 'AbortError'
          ? 'Connection timed out (ESP32-S3 unreachable from server).'
          : err instanceof Error
            ? err.message
            : 'Unable to reach ESP32-S3 endpoint.';
      hardwareState = {
        ...hardwareState,
        online: false,
        statusSource: 'push_unreachable',
        pushDeliveryError: reason,
      };
      pushServerNotification('hardware_disconnected', 'ESP32-S3 Unreachable', reason, 'uncertain');
      return { delivered: false, mode: 'http_push', error: reason, state: hardwareState };
    } finally {
      clearTimeout(timer);
    }
  }

  // Polling mode: command queued for ESP32-S3 GET /api/hardware/command
  refreshHardwareOnlineFlag();
  return {
    delivered: hardwareState.online,
    mode: 'http_poll',
    state: hardwareState,
  };
}

function validateMime(mime: string): boolean {
  return ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime.toLowerCase());
}

function isValidImageBase64(imageBase64: string): boolean {
  const clean = imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (clean.length < 160) return false;
  const buf = Buffer.from(clean, 'base64');
  return buf.length >= 120;
}

function resolveAiErrorResponse(err: unknown, fallback: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : fallback;
  if (!isModelConfigured()) {
    return {
      status: 503,
      message: 'AI detection model is not loaded: GEMINI_API_KEY is missing in server environment secrets.',
    };
  }
  const lower = raw.toLowerCase();
  if (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted')
  ) {
    return { status: 429, message: raw };
  }
  if (lower.includes('401') || lower.includes('403') || lower.includes('api key not valid')) {
    return { status: 503, message: 'AI model authentication failed. Check GEMINI_API_KEY configuration on the server.' };
  }
  return { status: 500, message: raw };
}

async function startServer() {
  const app = express();

  // CORS configuration (supports same-origin full-stack hosting AND separate frontend origin via ALLOWED_ORIGINS)
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.length === 0 || allowedOrigins.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  app.use(express.json({ limit: '25mb' }));

  // 0. Health Check Endpoint
  app.get('/api/health', (_req, res) => {
    const modelConfigured = isModelConfigured();
    res.status(200).json({
      ok: true,
      status: 'healthy',
      service: 'HelmGuard AI Express Backend',
      modelConfigured,
      model: DETECTION_MODEL,
      uptimeSec: Math.round(process.uptime()),
      timestampIso: new Date().toISOString(),
    });
  });

  // 1. Model Status & Capability Validation
  app.get('/api/model/status', (_req, res) => {
    const available = isModelConfigured();
    res.status(available ? 200 : 503).json({
      available,
      engine: 'Server-Side Vision Inference (Express + @google/genai)',
      model: DETECTION_MODEL,
      defaultConfidenceThreshold: 60,
      supportedModes: ['live_camera', 'image_upload', 'video_upload'],
      capabilities: {
        helmetDetection: available,
        activityRecognition: available,
        anpr: available,
        vehicleTracking: true,
        customYoloLoaded: false,
        missingSetupMessage: available
          ? undefined
          : 'Configure GEMINI_API_KEY in server environment secrets to enable helmet, activity, and ANPR inference. Local .pt YOLO weights are not loaded inside this Node.js runtime.',
      },
      message: available
        ? 'AI Helmet, Activity Recognition & ANPR vision model is online and ready.'
        : 'AI detection model is unavailable: GEMINI_API_KEY is missing in server environment secrets.',
    });
  });

  // 2. Live Frame Detection
  app.post('/api/detect/frame', async (req, res) => {
    try {
      const { imageBase64, mimeType = 'image/jpeg', confidenceThreshold = 60, captureEvidence = false } = req.body || {};
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        return res.status(400).json({ error: 'Missing imageBase64 frame data.' });
      }
      if (!validateMime(mimeType)) {
        return res.status(400).json({ error: 'Unsupported frame image format. Use JPG, PNG, or WEBP.' });
      }
      if (!isValidImageBase64(imageBase64)) {
        return res.status(400).json({ error: 'Captured frame is empty or corrupted. Please capture another photo.' });
      }

      const result = await analyzeImageWithAI({
        imageBase64,
        mimeType,
        source: 'live_camera',
        confidenceThreshold: Number(confidenceThreshold) || 60,
      });

      // Only persist evidence snapshots for actual verified rider events (never ordinary pedestrians or unclear frames)
      if (captureEvidence && (result.overallStatus === 'warning' || result.overallStatus === 'safe')) {
        result.evidenceUrl = saveEvidenceFile(imageBase64, mimeType);
      }

      recentDetections.unshift(result);
      if (recentDetections.length > MAX_RECENT) recentDetections.pop();

      res.json(result);
    } catch (err) {
      const { status, message } = resolveAiErrorResponse(err, 'Live frame AI detection failed.');
      pushServerNotification('ai_error', 'AI Detection Error', message, 'warning');
      res.status(status).json({ error: message });
    }
  });

  // 3. Image Detection (supports BOTH multipart/form-data AND JSON!)
  app.post('/api/detect/image', async (req, res) => {
    try {
      let imageBase64 = '';
      let mimeType = 'image/jpeg';
      let confidenceThreshold = 60;
      let captureEvidence = true;

      const contentType = String(req.headers['content-type'] || '');
      if (contentType.includes('multipart/form-data')) {
        const form = await parseMultipartForm(req, 15 * 1024 * 1024);
        const file = form.files[0];
        if (!file) {
          return res.status(400).json({ error: 'No image file received in multipart upload.' });
        }
        if (!validateMime(file.mimeType)) {
          return res.status(400).json({
            error: VALIDATION_MESSAGES.unsupportedFormat,
            validationStatus: 'unsupported_format',
          });
        }
        imageBase64 = file.buffer.toString('base64');
        mimeType = file.mimeType;
        if (form.fields.confidenceThreshold) {
          confidenceThreshold = Number(form.fields.confidenceThreshold) || 60;
        }
        if (form.fields.captureEvidence !== undefined) {
          captureEvidence = form.fields.captureEvidence === 'true';
        }
      } else {
        const body = req.body || {};
        if (!body.imageBase64 || typeof body.imageBase64 !== 'string') {
          return res.status(400).json({
            error: VALIDATION_MESSAGES.corruptedFile,
            validationStatus: 'corrupted',
          });
        }
        imageBase64 = body.imageBase64;
        mimeType = String(body.mimeType || 'image/jpeg');
        if (!validateMime(mimeType)) {
          return res.status(400).json({
            error: VALIDATION_MESSAGES.unsupportedFormat,
            validationStatus: 'unsupported_format',
          });
        }
        confidenceThreshold = Number(body.confidenceThreshold) || 60;
        captureEvidence = body.captureEvidence !== false;
      }

      if (!isValidImageBase64(imageBase64) || !hasValidImageSignature(imageBase64)) {
        return res.status(400).json({
          error: VALIDATION_MESSAGES.corruptedFile,
          validationStatus: 'corrupted',
        });
      }

      // Step 1: Validate actual uploaded image content BEFORE running helmet detection
      const validation = await validateUploadedMediaWithAI({
        mediaType: 'image',
        frames: [{ imageBase64, mimeType }],
      });
      if (!validation.valid) {
        return res.status(422).json({
          error: validation.message,
          validationStatus: validation.status,
          detectedCategory: validation.detectedCategory,
          reason: validation.reason,
          validationConfidence: validation.confidence,
        });
      }

      // Step 2: Only valid helmet-detection images proceed to full helmet/rider/ANPR analysis
      const result = await analyzeImageWithAI({
        imageBase64,
        mimeType,
        source: 'image_upload',
        confidenceThreshold,
      });

      if (captureEvidence && (result.overallStatus === 'warning' || result.overallStatus === 'safe')) {
        result.evidenceUrl = saveEvidenceFile(imageBase64, mimeType);
      }

      recentDetections.unshift(result);
      if (recentDetections.length > MAX_RECENT) recentDetections.pop();

      res.json(result);
    } catch (err) {
      const { status, message } = resolveAiErrorResponse(err, 'Image AI detection failed.');
      pushServerNotification('ai_error', 'Image Detection Failed', message, 'warning');
      res.status(status).json({ error: message });
    }
  });

  // 4. Video Detection (batch of extracted keyframes)
  app.post('/api/detect/video', async (req, res) => {
    try {
      const { frames, confidenceThreshold = 60, captureEvidence = true } = req.body || {};
      if (!Array.isArray(frames) || frames.length === 0) {
        return res.status(400).json({
          error: VALIDATION_MESSAGES.corruptedFile,
          validationStatus: 'corrupted',
        });
      }
      const capped = frames.slice(0, 6);
      const validFrames: Array<{ timestampSec: number; imageBase64: string; mimeType: string }> = [];

      for (let i = 0; i < capped.length; i++) {
        const f = capped[i];
        if (!f?.imageBase64 || typeof f.imageBase64 !== 'string') continue;
        const mimeType = typeof f.mimeType === 'string' && validateMime(f.mimeType) ? f.mimeType : 'image/jpeg';
        if (!isValidImageBase64(f.imageBase64) || !hasValidImageSignature(f.imageBase64)) continue;
        validFrames.push({
          timestampSec: Math.max(0, Number(f.timestampSec) || 0),
          imageBase64: f.imageBase64,
          mimeType,
        });
      }

      if (validFrames.length === 0) {
        return res.status(400).json({
          error: VALIDATION_MESSAGES.corruptedFile,
          validationStatus: 'corrupted',
        });
      }

      // Step 1: Validate actual video keyframes BEFORE running helmet detection
      const validation = await validateUploadedMediaWithAI({
        mediaType: 'video',
        frames: validFrames.slice(0, 4).map((vf) => ({
          imageBase64: vf.imageBase64,
          mimeType: vf.mimeType,
        })),
      });
      if (!validation.valid) {
        return res.status(422).json({
          error: validation.message,
          validationStatus: validation.status,
          detectedCategory: validation.detectedCategory,
          reason: validation.reason,
          validationConfidence: validation.confidence,
        });
      }

      // Step 2: Only valid helmet-detection videos proceed to frame-by-frame analysis
      const frameResults: VideoFrameAnalysis[] = [];
      for (let i = 0; i < validFrames.length; i++) {
        const f = validFrames[i];
        const result = await analyzeImageWithAI({
          imageBase64: f.imageBase64,
          mimeType: f.mimeType,
          source: 'video_upload',
          confidenceThreshold: Number(confidenceThreshold) || 60,
        });

        if (captureEvidence && (result.overallStatus === 'warning' || result.overallStatus === 'safe')) {
          result.evidenceUrl = saveEvidenceFile(f.imageBase64, f.mimeType);
        }

        recentDetections.unshift(result);
        if (recentDetections.length > MAX_RECENT) recentDetections.pop();

        frameResults.push({ timestampSec: f.timestampSec, result });
      }

      if (frameResults.length === 0) {
        return res.status(400).json({ error: 'None of the provided video frames were valid images.' });
      }

      const framesWithRiders = frameResults.filter((fr) => fr.result.riderCount > 0).length;
      const safeFrames = frameResults.filter((fr) => fr.result.overallStatus === 'safe').length;
      const warningFrames = frameResults.filter((fr) => fr.result.overallStatus === 'warning').length;
      const uncertainFrames = frameResults.filter((fr) => fr.result.overallStatus === 'uncertain').length;
      const noRiderFrames = frameResults.filter((fr) => fr.result.overallStatus === 'no_rider').length;
      const maxRiderCount = frameResults.reduce((m, fr) => Math.max(m, fr.result.riderCount), 0);
      const helmetCount = frameResults.reduce((s, fr) => s + fr.result.helmetCount, 0);
      const noHelmetCount = frameResults.reduce((s, fr) => s + fr.result.noHelmetCount, 0);
      const tripleRidingEvents = frameResults.filter((fr) => fr.result.tripleRiding).length;

      const avgConfList = frameResults.filter((fr) => fr.result.confidence > 0).map((fr) => fr.result.confidence);
      const averageConfidence =
        avgConfList.length > 0
          ? Math.round((avgConfList.reduce((a, b) => a + b, 0) / avgConfList.length) * 10) / 10
          : 0;

      let overallStatus: VideoDetectionSummary['overallStatus'] = 'no_rider';
      let violationType: VideoDetectionSummary['violationType'] = 'none';
      let ledCommand: LedCommand = 'UNCERTAIN';
      let message = 'No riders detected in sampled video frames.';

      if (framesWithRiders > 0) {
        if (tripleRidingEvents > 0 && noHelmetCount > 0) {
          overallStatus = 'warning';
          violationType = 'multiple';
          ledCommand = 'WARNING';
          message = 'Multiple Violations – Triple Riding and No Helmet detected across video frames.';
        } else if (tripleRidingEvents > 0) {
          overallStatus = 'warning';
          violationType = 'triple_riding';
          ledCommand = 'WARNING';
          message = 'Violation – Triple Riding Detected in video.';
        } else if (noHelmetCount > 0) {
          overallStatus = 'warning';
          violationType = 'no_helmet';
          ledCommand = 'WARNING';
          message = 'WARNING! Helmet Not Detected in video.';
        } else if (uncertainFrames > 0 && safeFrames === 0) {
          overallStatus = 'uncertain';
          violationType = 'uncertain';
          ledCommand = 'UNCERTAIN';
          message = 'Unable to determine helmet status confidently in video frames.';
        } else {
          overallStatus = 'safe';
          violationType = 'none';
          ledCommand = 'SAFE';
          message = 'SAFE RIDING! Helmets detected across video frames.';
        }
      }

      const summary: VideoDetectionSummary = {
        totalFramesAnalyzed: frameResults.length,
        framesWithRiders,
        safeFrames,
        warningFrames,
        uncertainFrames,
        noRiderFrames,
        maxRiderCount,
        helmetCount,
        noHelmetCount,
        tripleRidingEvents,
        overallStatus,
        violationType,
        ledCommand,
        averageConfidence,
        message,
        frames: frameResults,
      };

      res.json(summary);
    } catch (err) {
      const { status, message } = resolveAiErrorResponse(err, 'Video frame analysis failed.');
      pushServerNotification('ai_error', 'Video Detection Failed', message, 'warning');
      res.status(status).json({ error: message });
    }
  });

  // 5. Evidence File Endpoints (strict regex filename validation — zero path traversal)
  app.get('/api/evidence/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^ev_\d+_[a-f0-9]+\.(jpg|png|webp)$/.test(filename)) {
      return res.status(400).json({ error: 'Invalid evidence filename.' });
    }
    const fullPath = path.join(EVIDENCE_DIR, filename);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Evidence image not found.' });
    }
    res.sendFile(fullPath);
  });

  app.delete('/api/evidence/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^ev_\d+_[a-f0-9]+\.(jpg|png|webp)$/.test(filename)) {
      return res.status(400).json({ error: 'Invalid evidence filename.' });
    }
    const fullPath = path.join(EVIDENCE_DIR, filename);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    res.json({ deleted: true });
  });

  // 6. Detection History & Statistics (API mirror)
  app.get('/api/detect/history', (_req, res) => {
    res.json({ count: recentDetections.length, items: recentDetections });
  });

  const buildStatisticsPayload = () => {
    const totalRiders = recentDetections.reduce((s, d) => s + d.riderCount, 0);
    const helmetDetected = recentDetections.reduce((s, d) => s + d.helmetCount, 0);
    const noHelmetDetected = recentDetections.reduce((s, d) => s + d.noHelmetCount, 0);
    const uncertainDetected = recentDetections.reduce((s, d) => s + d.uncertainCount, 0);
    const tripleRiding = recentDetections.filter((d) => d.tripleRiding).length;
    const compliancePercentage = totalRiders > 0 ? Math.round((helmetDetected / totalRiders) * 1000) / 10 : 0;

    return {
      totalDetections: recentDetections.length,
      totalRiders,
      helmetDetected,
      noHelmetDetected,
      uncertainDetected,
      tripleRiding,
      compliancePercentage,
      hardware: refreshHardwareOnlineFlag(),
    };
  };

  app.get('/api/dashboard/statistics', (_req, res) => {
    res.json(buildStatisticsPayload());
  });

  app.get('/api/detect/statistics', (_req, res) => {
    res.json(buildStatisticsPayload());
  });

  app.get('/api/notifications', (_req, res) => {
    res.json({ count: recentNotifications.length, items: recentNotifications });
  });

  // 6b. AI Road Safety Assistant Chatbot (server-side Gemini, multilingual en/hi/mr)
  app.post('/api/safety/chat', async (req, res) => {
    try {
      const body = req.body || {};
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message) {
        return res.status(400).json({ error: 'Please enter a road-safety question.' });
      }
      const language =
        body.language === 'hi' || body.language === 'mr' ? body.language : 'en';

      const mode =
        body.mode === 'search' || body.mode === 'maps' ? body.mode : 'standard';

      const result = await askRoadSafetyAssistant({
        message,
        language,
        history: Array.isArray(body.history) ? body.history : undefined,
        statsSummary: body.statsSummary,
        mode,
        location: body.location,
      });

      res.json(result);
    } catch (err) {
      const { status, message } = resolveAiErrorResponse(err, 'Unable to reach AI Road Safety Assistant.');
      res.status(status).json({ error: message });
    }
  });

  // 7. ESP32-S3 Hardware Endpoints
  app.get('/api/hardware/status', (_req, res) => {
    res.json(refreshHardwareOnlineFlag());
  });

  app.post('/api/hardware/status', (req, res) => {
    const body = req.body || {};
    const nowIso = new Date().toISOString();
    const isHeartbeat = Boolean(body.heartbeat || body.firmwareVersion || body.rssi !== undefined);

    hardwareState = {
      ...hardwareState,
      deviceName: typeof body.deviceName === 'string' ? body.deviceName.slice(0, 80) : hardwareState.deviceName,
      deviceIp: typeof body.deviceIp === 'string' ? body.deviceIp.slice(0, 120) : hardwareState.deviceIp,
      communicationMode:
        body.communicationMode === 'http_push' || body.communicationMode === 'http_poll'
          ? body.communicationMode
          : hardwareState.communicationMode,
      online: isHeartbeat ? true : hardwareState.online,
      statusSource: isHeartbeat ? 'heartbeat' : hardwareState.statusSource,
      lastHeartbeatIso: isHeartbeat ? nowIso : hardwareState.lastHeartbeatIso,
      rssi: typeof body.rssi === 'number' ? body.rssi : hardwareState.rssi,
      firmwareVersion: typeof body.firmwareVersion === 'string' ? body.firmwareVersion.slice(0, 32) : hardwareState.firmwareVersion,
      greenLed: typeof body.greenLed === 'boolean' ? body.greenLed : hardwareState.greenLed,
      redLed: typeof body.redLed === 'boolean' ? body.redLed : hardwareState.redLed,
      buzzerInstalled: false,
    };

    if (isHeartbeat) {
      pushServerNotification('hardware_connected', 'ESP32-S3 Connected', `Heartbeat received from ${hardwareState.deviceName}.`, 'safe');
    }

    res.json(hardwareState);
  });

  app.post('/api/hardware/alert', async (req, res) => {
    const body = req.body || {};
    const rawState = String(body.state || '').toUpperCase();
    if (!['SAFE', 'WARNING', 'UNCERTAIN'].includes(rawState)) {
      return res.status(400).json({ error: 'Invalid LED state. Expected SAFE, WARNING, or UNCERTAIN.' });
    }
    const command = rawState as LedCommand;
    const message = typeof body.message === 'string' ? body.message : `LED command: ${command}`;
    const result = await dispatchToHardware(
      command,
      message,
      typeof body.deviceIp === 'string' ? body.deviceIp : undefined,
      body.communicationMode === 'http_push' || body.communicationMode === 'http_poll'
        ? body.communicationMode
        : undefined
    );
    res.json(result);
  });

  // Dedicated polling endpoint for ESP32-S3 over Wi-Fi
  app.get('/api/hardware/command', (_req, res) => {
    const nowIso = new Date().toISOString();
    hardwareState = {
      ...hardwareState,
      online: true,
      statusSource: 'heartbeat',
      lastHeartbeatIso: nowIso,
    };
    res.json({
      state: hardwareState.lastCommand,
      greenLed: hardwareState.greenLed,
      redLed: hardwareState.redLed,
      buzzer: false,
      message: hardwareState.lastCommandMessage,
      updatedAt: hardwareState.lastCommandAtIso || nowIso,
    });
  });

  // Explicit JSON 404 handler for unknown /api/* routes (prevents returning HTML SPA fallback!)
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Explicit JSON error middleware for malformed JSON bodies, payload limits, and unexpected /api errors
  app.use(
    (
      err: { status?: number; type?: string; message?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.originalUrl.startsWith('/api')) {
        const status =
          err?.type === 'entity.too.large'
            ? 413
            : typeof err?.status === 'number' && err.status >= 400
              ? err.status
              : 500;
        const message =
          err?.type === 'entity.too.large'
            ? 'Request payload exceeds the 25 MB server limit.'
            : err?.message || 'Unexpected backend server error.';
        return res.status(status).json({ error: message });
      }
      next(err);
    }
  );

  // Mount Vite middleware in development, static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HelmGuard AI server running on http://0.0.0.0:${PORT}`);
    console.log(`AI Detection Model (${DETECTION_MODEL}): ${isModelConfigured() ? 'Configured' : 'GEMINI_API_KEY Missing'}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start HelmGuard AI server:', err);
  process.exit(1);
});
