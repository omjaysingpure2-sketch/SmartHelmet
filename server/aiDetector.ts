import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import type {
  DetectedPedestrian,
  DetectedRider,
  DetectedVehicle,
  DetectionAnalysisResult,
  DetectionSource,
  HeadwearType,
  HelmetStatus,
  ImageQualityStatus,
  LedCommand,
  NormalizedBBox,
  OverallStatus,
  PedestrianActivity,
  PlateRecognition,
  SceneQuality,
  VehicleType,
  ViolationType,
} from '../src/types/detection.ts';

export const DETECTION_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_DETECTION_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;

function isRateLimitError(err: unknown): boolean {
  const raw = String(err instanceof Error ? err.message : err).toLowerCase();
  return (
    raw.includes('429') ||
    raw.includes('rate limit') ||
    raw.includes('quota') ||
    raw.includes('resource_exhausted')
  );
}

let cachedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    throw new Error('AI detection model is unavailable: GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

export function isModelConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

type RawActivity =
  | 'sitting'
  | 'standing'
  | 'walking'
  | 'running'
  | 'near_vehicle'
  | 'bicycle'
  | 'riding_motorcycle'
  | 'riding_scooter'
  | 'unknown_activity';

interface RawModelResponse {
  scene_quality?: SceneQuality;
  image_quality?: ImageQualityStatus;
  quality_note?: string;
  pedestrians?: Array<{
    id?: string;
    activity?: RawActivity;
    bbox?: number[];
    confidence?: number;
    pose_reasoning?: string;
  }>;
  vehicles?: Array<{
    id?: string;
    type?: 'motorcycle' | 'scooter' | 'bicycle' | 'unknown';
    bbox?: number[];
    confidence?: number;
    rider_count_confidence?: number;
    plate_recognized?: boolean;
    plate_number?: string;
    plate_confidence?: number;
    plate_bbox?: number[] | null;
  }>;
  riders?: Array<{
    id?: string;
    vehicle_id?: string | null;
    role?: 'rider' | 'passenger';
    activity?: RawActivity;
    riding_pose_verified?: boolean;
    rider_confidence?: number;
    headwear_type?: HeadwearType;
    helmet_status?: HelmetStatus;
    confidence?: number;
    bbox?: number[];
    helmet_bbox?: number[] | null;
    reasoning?: string;
  }>;
  summary_message?: string;
}

export const VALIDATION_MESSAGES = {
  unrelatedImage:
    'Invalid Image! Please upload an image related to helmet detection, such as a motorcycle or scooter rider wearing or not wearing a helmet.',
  unrelatedVideo:
    'Invalid Video! This video does not contain relevant helmet-detection content. Please upload a video showing a motorcycle or scooter rider.',
  unclearImage:
    'Unable to Identify! The uploaded image is unclear. Please upload a clear image showing a rider and helmet.',
  unclearVideo:
    'Unable to Identify! The video does not provide enough clear information for helmet detection. Please upload a better-quality video.',
  unsupportedFormat:
    'Unsupported File Format! Please upload a supported image or video file.',
  corruptedFile:
    'File Error! This file cannot be opened or processed. Please upload another file.',
} as const;

export type UploadValidationStatus = 'relevant' | 'unrelated' | 'unclear';

export interface UploadValidationResult {
  valid: boolean;
  status: UploadValidationStatus;
  confidence: number;
  detectedCategory: string;
  reason: string;
  message: string;
  model: string;
}

/**
 * Verifies real JPEG, PNG, or WebP magic bytes so renamed/corrupted files are rejected before AI inference.
 */
export function hasValidImageSignature(imageBase64: string): boolean {
  try {
    const clean = imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (clean.length < 160) return false;
    const buf = Buffer.from(clean, 'base64');
    if (buf.length < 120) return false;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return true;
    }
    // WebP: RIFF....WEBP
    if (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const VALIDATION_SCHEMA = {
  type: 'object',
  properties: {
    relevance: {
      type: 'string',
      enum: ['relevant', 'unrelated', 'unclear'],
    },
    confidence: {
      type: 'number',
      description: 'Confidence from 0 to 100 in this relevance classification.',
    },
    has_motorcycle_or_scooter: { type: 'boolean' },
    has_rider_or_passenger: { type: 'boolean' },
    has_helmet_subject: { type: 'boolean' },
    detected_category: {
      type: 'string',
      enum: [
        'motorcycle_rider',
        'scooter_rider',
        'helmet_subject',
        'selfie',
        'portrait',
        'food',
        'animal',
        'nature',
        'document_screenshot',
        'car_only',
        'walking_only',
        'dance_or_entertainment',
        'gaming',
        'hardware_or_objects',
        'blank_or_blurry',
        'other_unrelated',
      ],
    },
    reason: { type: 'string' },
  },
  required: [
    'relevance',
    'confidence',
    'has_motorcycle_or_scooter',
    'has_rider_or_passenger',
    'has_helmet_subject',
    'detected_category',
    'reason',
  ],
};

const UNRELATED_CATEGORIES = new Set([
  'selfie',
  'portrait',
  'food',
  'animal',
  'nature',
  'document_screenshot',
  'car_only',
  'walking_only',
  'dance_or_entertainment',
  'gaming',
  'hardware_or_objects',
  'other_unrelated',
]);

/**
 * Validates actual uploaded image or video keyframes using the server-side AI vision model
 * BEFORE helmet detection runs, so irrelevant or unclear uploads never produce fake detections.
 */
export async function validateUploadedMediaWithAI(params: {
  mediaType: 'image' | 'video';
  frames: Array<{ imageBase64: string; mimeType: string }>;
}): Promise<UploadValidationResult> {
  const ai = getAiClient();
  const sampleFrames = params.frames.slice(0, 4);
  if (sampleFrames.length === 0) {
    return {
      valid: false,
      status: 'unclear',
      confidence: 0,
      detectedCategory: 'blank_or_blurry',
      reason: 'No readable frames were supplied.',
      message:
        params.mediaType === 'video'
          ? VALIDATION_MESSAGES.unclearVideo
          : VALIDATION_MESSAGES.unclearImage,
      model: DETECTION_MODEL,
    };
  }

  const systemInstruction = `You are a strict input-relevance gatekeeper for HelmGuard AI (a motorcycle & scooter Smart Helmet Detection System).
Examine the actual visual content of the uploaded ${params.mediaType === 'video' ? 'video keyframes' : 'image'} and decide whether it is relevant to motorcycle/scooter helmet detection.

CLASSIFY AS "relevant" ONLY WHEN at least one is clearly visible:
- A motorcycle or scooter with a rider or passenger (wearing or not wearing a helmet).
- A clear road-safety/traffic scene with a motorcycle/scooter rider or helmet compliance subject.
- A clearly visible person wearing or holding a protective motorcycle helmet in a helmet-check context.

CLASSIFY AS "unrelated" WHEN the content does NOT belong to helmet detection, including:
- Selfies, portraits, headshots, or indoor desk/webcam photos without a motorcycle/scooter or helmet.
- Animals, pets, birds, flowers, landscapes, or nature scenes.
- Food, drinks, documents, receipts, screenshots, memes, electronics, circuit boards, or random objects.
- Cars, buses, or trucks ONLY (with NO motorcycle/scooter rider or helmet).
- Walking, running, standing, sitting, dancing, sports, gaming, movie/TV clips, or pedestrians ONLY (with NO motorcycle/scooter rider).

CLASSIFY AS "unclear" WHEN:
- The image or video frames are blank, solid-color, pitch-dark, severely blurred, overly zoomed/cropped, or too ambiguous to determine whether a motorcycle/scooter rider or helmet is present.

Be conservative and honest: never mark unrelated content as "relevant". Return strictly JSON matching the schema.`;

  const inputBlocks: Array<
    { type: 'image'; mime_type: string; data: string } | { type: 'text'; text: string }
  > = sampleFrames.map((f) => ({
    type: 'image' as const,
    mime_type: f.mimeType || 'image/jpeg',
    data: f.imageBase64.replace(/^data:[^;]+;base64,/, '').trim(),
  }));
  inputBlocks.push({
    type: 'text' as const,
    text:
      params.mediaType === 'video'
        ? `Validate these ${sampleFrames.length} keyframes extracted from an uploaded video. Is this video relevant to motorcycle/scooter helmet detection?`
        : 'Validate this uploaded image. Is it relevant to motorcycle/scooter helmet detection?',
  });

  let rawJsonText = '';
  let usedModel: string = DETECTION_MODEL;
  let lastError: unknown = null;

  for (const candidateModel of FALLBACK_DETECTION_MODELS) {
    try {
      const interaction = await ai.interactions.create({
        model: candidateModel,
        system_instruction: systemInstruction,
        input: inputBlocks,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: VALIDATION_SCHEMA,
        },
        store: false,
      });
      rawJsonText = interaction.output_text?.trim() || '';
      usedModel = candidateModel;
      if (rawJsonText) break;
    } catch (err) {
      lastError = err;
      if (!isRateLimitError(err)) {
        throw err;
      }
    }
  }

  if (!rawJsonText) {
    throw lastError instanceof Error
      ? lastError
      : new Error('AI upload validation returned an empty response. Please try again.');
  }

  const parsed = JSON.parse(rawJsonText) as {
    relevance?: string;
    confidence?: number;
    has_motorcycle_or_scooter?: boolean;
    has_rider_or_passenger?: boolean;
    has_helmet_subject?: boolean;
    detected_category?: string;
    reason?: string;
  };

  const confidence = clampConfidence(parsed.confidence);
  const category = String(parsed.detected_category || 'other_unrelated');
  const reason = String(parsed.reason || '').slice(0, 260);
  const hasRelevantSubject = Boolean(
    parsed.has_motorcycle_or_scooter ||
      parsed.has_rider_or_passenger ||
      parsed.has_helmet_subject
  );

  let status: UploadValidationStatus = 'unclear';
  if (parsed.relevance === 'unrelated' || (UNRELATED_CATEGORIES.has(category) && !hasRelevantSubject)) {
    status = 'unrelated';
  } else if (parsed.relevance === 'relevant' && hasRelevantSubject && confidence >= 50) {
    status = 'relevant';
  } else if (parsed.relevance === 'relevant' && !hasRelevantSubject) {
    status = 'unrelated';
  } else if (category === 'blank_or_blurry') {
    status = 'unclear';
  } else if (confidence < 50) {
    status = 'unclear';
  } else {
    status = 'unrelated';
  }

  const message =
    status === 'relevant'
      ? 'Valid helmet-detection content confirmed.'
      : status === 'unrelated'
        ? params.mediaType === 'video'
          ? VALIDATION_MESSAGES.unrelatedVideo
          : VALIDATION_MESSAGES.unrelatedImage
        : params.mediaType === 'video'
          ? VALIDATION_MESSAGES.unclearVideo
          : VALIDATION_MESSAGES.unclearImage;

  return {
    valid: status === 'relevant',
    status,
    confidence,
    detectedCategory: category,
    reason,
    message,
    model: usedModel,
  };
}

function clampBBox(raw: unknown): NormalizedBBox {
  if (!Array.isArray(raw) || raw.length !== 4) {
    return [0, 0, 0, 0];
  }
  const nums = raw.map((n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.max(0, Math.min(1000, Math.round(v)));
  });
  const y1 = Math.min(nums[0], nums[2]);
  const x1 = Math.min(nums[1], nums[3]);
  const y2 = Math.max(nums[0], nums[2]);
  const x2 = Math.max(nums[1], nums[3]);
  return [y1, x1, y2, x2];
}

function hasValidBox(box: NormalizedBBox): boolean {
  return box[2] > box[0] + 5 && box[3] > box[1] + 5;
}

function clampConfidence(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  const scaled = num > 0 && num <= 1 ? num * 100 : num;
  return Math.round(Math.max(0, Math.min(100, scaled)) * 10) / 10;
}

function sanitizePlateText(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9 -]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}

/**
 * Checks spatial association between a person's bounding box and a motorcycle/scooter bounding box.
 * Ensures a person sitting/standing in the background or far beside a parked bike cannot pass as a rider.
 */
function isSpatiallyAssociatedWithVehicle(personBox: NormalizedBBox, vehicleBox: NormalizedBBox): boolean {
  if (!hasValidBox(personBox) || !hasValidBox(vehicleBox)) return false;

  const [py1, px1, py2, px2] = personBox;
  const [vy1, vx1, vy2, vx2] = vehicleBox;

  // Expand vehicle box upward slightly because a rider's head & torso sit above the seat/handlebars
  const vHeight = vy2 - vy1;
  const vWidth = vx2 - vx1;
  const expTop = Math.max(0, vy1 - vHeight * 0.45);
  const expLeft = Math.max(0, vx1 - vWidth * 0.12);
  const expRight = Math.min(1000, vx2 + vWidth * 0.12);
  const expBottom = Math.min(1000, vy2 + vHeight * 0.08);

  const ix1 = Math.max(px1, expLeft);
  const iy1 = Math.max(py1, expTop);
  const ix2 = Math.min(px2, expRight);
  const iy2 = Math.min(py2, expBottom);

  if (ix2 <= ix1 || iy2 <= iy1) return false;

  const interArea = (ix2 - ix1) * (iy2 - iy1);
  const personArea = Math.max(1, (px2 - px1) * (py2 - py1));
  const overlapRatio = interArea / personArea;

  // Center of person horizontally should sit within the vehicle width envelope
  const personCenterX = (px1 + px2) / 2;
  const withinHorizontalEnvelope = personCenterX >= expLeft && personCenterX <= expRight;

  return overlapRatio >= 0.35 && withinHorizontalEnvelope;
}

function pedestrianLabel(activity: PedestrianActivity): string {
  switch (activity) {
    case 'sitting':
      return 'Sitting Person Detected – Safe. No Traffic Violation.';
    case 'standing':
      return 'Standing Person Detected – Safe. No Traffic Violation.';
    case 'walking':
    case 'running':
      return 'Person Detected – No Helmet Violation.';
    case 'near_vehicle':
      return 'Pedestrian Detected – No Traffic Violation.';
    case 'bicycle':
      return 'Pedestrian Detected – No Traffic Violation.';
    case 'unknown_activity':
      return 'Unable to Confirm Detection. Please Capture Another Photo.';
    default:
      return 'Pedestrian Detected – No Traffic Violation.';
  }
}

const DETECTION_SCHEMA = {
  type: 'object',
  properties: {
    scene_quality: {
      type: 'string',
      enum: ['clear', 'low_light', 'occluded', 'no_rider'],
    },
    image_quality: {
      type: 'string',
      enum: ['sharp', 'slightly_blurry', 'severely_blurry', 'too_dark', 'overexposed', 'low_resolution'],
      description: 'Visual sharpness, lighting, and clarity of the image for helmet verification.',
    },
    quality_note: {
      type: 'string',
      description: 'Short reason if the image is blurry, dark, overexposed, or low-resolution; empty string if sharp.',
    },
    pedestrians: {
      type: 'array',
      description:
        'ALL people who are NOT actively riding a motorcycle or scooter — including anyone sitting on a chair/in front of a laptop, standing, walking, running, sitting/standing beside a parked motorcycle, or riding a bicycle.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          activity: {
            type: 'string',
            enum: ['sitting', 'standing', 'walking', 'running', 'near_vehicle', 'bicycle', 'unknown_activity'],
          },
          bbox: { type: 'array', items: { type: 'integer' } },
          confidence: { type: 'number' },
          pose_reasoning: { type: 'string' },
        },
        required: ['id', 'activity', 'bbox', 'confidence', 'pose_reasoning'],
      },
    },
    vehicles: {
      type: 'array',
      description: 'ONLY actual motorcycles, scooters, or bicycles clearly visible in the image.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          type: { type: 'string', enum: ['motorcycle', 'scooter', 'bicycle', 'unknown'] },
          bbox: { type: 'array', items: { type: 'integer' } },
          confidence: { type: 'number' },
          rider_count_confidence: { type: 'number' },
          plate_recognized: {
            type: 'boolean',
            description: 'true ONLY if registration characters on the vehicle number plate are sharply readable.',
          },
          plate_number: {
            type: 'string',
            description: 'Exact visible registration text (e.g. Indian format MH12DE1433, DL3CAF5031), or empty string if unclear.',
          },
          plate_confidence: { type: 'number' },
          plate_bbox: { type: 'array', items: { type: 'integer' } },
        },
        required: [
          'id',
          'type',
          'bbox',
          'confidence',
          'rider_count_confidence',
          'plate_recognized',
          'plate_number',
          'plate_confidence',
          'plate_bbox',
        ],
      },
    },
    riders: {
      type: 'array',
      description:
        'STRICT: Put a person here ONLY when (1) a motorcycle or scooter is actually detected in vehicles[], (2) the person is physically seated ON/straddling that exact vehicle (not standing/sitting beside it), and (3) their pose is clearly riding_motorcycle or riding_scooter. Leave EMPTY [] for anyone sitting in front of a laptop, indoors, standing, walking, or running.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          vehicle_id: { type: 'string', description: 'Exact matching ID from vehicles[] (e.g. V1). NEVER NONE.' },
          role: {
            type: 'string',
            enum: ['rider', 'passenger'],
            description: 'rider = driver controlling handlebars; passenger = pillion seated behind the driver on the same vehicle.',
          },
          activity: {
            type: 'string',
            enum: ['riding_motorcycle', 'riding_scooter', 'unknown_activity'],
          },
          riding_pose_verified: {
            type: 'boolean',
            description: 'true ONLY if pose (seated on saddle, hands on handlebars/pillion grip) confirms active riding.',
          },
          rider_confidence: {
            type: 'number',
            description: 'Confidence (0-100) that this person is actually riding that vehicle.',
          },
          headwear_type: {
            type: 'string',
            enum: ['protective_helmet', 'cap_or_hat', 'beanie_or_hood', 'scarf_or_turban', 'bare_head', 'occluded_or_unclear'],
            description: 'Exact headwear classification. Baseball caps, sun hats, beanies, hoods, and scarves are NOT protective_helmet.',
          },
          helmet_status: { type: 'string', enum: ['helmet', 'no_helmet', 'uncertain'] },
          confidence: { type: 'number', description: 'Confidence (0-100) for helmet classification.' },
          bbox: { type: 'array', items: { type: 'integer' } },
          helmet_bbox: { type: 'array', items: { type: 'integer' } },
          reasoning: { type: 'string' },
        },
        required: [
          'id',
          'vehicle_id',
          'role',
          'activity',
          'riding_pose_verified',
          'rider_confidence',
          'headwear_type',
          'helmet_status',
          'confidence',
          'bbox',
          'helmet_bbox',
          'reasoning',
        ],
      },
    },
    summary_message: { type: 'string' },
  },
  required: ['scene_quality', 'image_quality', 'quality_note', 'pedestrians', 'vehicles', 'riders', 'summary_message'],
} as const;

const SYSTEM_INSTRUCTION = `You are a strict Human Activity Recognition, Rider Verification, Helmet Compliance, Triple-Riding, and ANPR vision analyzer.

STAGE 1 — FIRST IDENTIFY EVERY PERSON'S REAL ACTIVITY (pose & environment):
- Sitting on a chair, sofa, desk, bench, indoors, or in front of a laptop/webcam -> pedestrians[] with activity: "sitting"
- Standing still anywhere -> pedestrians[] with activity: "standing"
- Standing/walking beside a parked motorcycle/scooter without sitting on it -> pedestrians[] with activity: "near_vehicle"
- Walking on a road, footpath, or room (ONLY when stride/posture clearly shows walking) -> pedestrians[] with activity: "walking"
- Running/jogging (ONLY when dynamic running posture/motion clearly shows running) -> pedestrians[] with activity: "running"
- Riding a bicycle -> pedestrians[] with activity: "bicycle"
- Single still photo where posture is ambiguous, blurry, cropped, or movement cannot be proven -> pedestrians[] with activity: "unknown_activity" (DO NOT guess walking or running!)

STAGE 2 — STRICT RIDER VERIFICATION (NO FALSE VIOLATIONS!):
- NEVER classify a person sitting in front of a laptop, indoors, on a chair, standing, walking, or running as a vehicle rider!
- NEVER report "No Helmet Detected" unless a REAL motorcycle or scooter is clearly visible AND the person is physically seated on / riding THAT exact vehicle!
- Put a person into riders[] ONLY when ALL THREE hold:
  1. A motorcycle or scooter is clearly detected in vehicles[].
  2. The person's body is physically positioned ON that vehicle's seat/saddle (not merely standing/sitting next to or in front of a parked bike in the background).
  3. Their pose is clearly consistent with riding_motorcycle or riding_scooter.
- Label the operator controlling the handlebars as role: "rider" and any pillion seated behind them as role: "passenger".
- If no motorcycle or scooter exists in the frame, riders[] MUST be an empty array [].

STAGE 3 — IMAGE QUALITY, HELMET vs CAP/HAT DISTINCTION, TRIPLE-RIDING & ANPR (ONLY FOR VERIFIED VEHICLES & RIDERS):
- Assess image_quality honestly: "sharp", "slightly_blurry", "severely_blurry", "too_dark", "overexposed", or "low_resolution".
- Analyze EACH verified rider and passenger SEPARATELY — even when multiple motorcycles/scooters or riders appear in the same frame!
- STRICT HEADWEAR DISTINCTION (never confuse headwear with protective helmets!):
  * "protective_helmet" -> rigid shell motorcycle/scooter crash helmet (full-face, open-face, modular, or half-shell certified crash helmet). ONLY this qualifies as helmet_status: "helmet".
  * "cap_or_hat" -> baseball cap, snapback, sun hat, hard-brimmed hat, visor, cowboy hat, etc. -> helmet_status: "no_helmet" (when clearly visible).
  * "beanie_or_hood" -> wool beanie, skull cap, hoodie hood -> helmet_status: "no_helmet" (when clearly visible).
  * "scarf_or_turban" -> cloth scarf, dupatta, bandana, or turban (unless a rigid crash helmet is clearly worn over it) -> helmet_status: "no_helmet" or "uncertain" if ambiguous.
  * "bare_head" -> exposed hair/head with no protective helmet -> helmet_status: "no_helmet".
  * "occluded_or_unclear" -> dark, blurry, back-lit, cut off, or ambiguous -> helmet_status: "uncertain".
- If image_quality is "severely_blurry", "too_dark", "overexposed", or "low_resolution", set helmet_status: "uncertain" rather than guessing a violation.
- Triple-riding: count ONLY verified riders/passengers seated on the same motorcycle/scooter. Never count pedestrians as passengers.
- ANPR: extract exact characters on visible license plates (Indian formats such as MH12DE1433, DL3CAF5031, KA01AB1234, etc., or standard plates). If blurry, distant, angled, or absent, set plate_recognized: false and plate_number: "". NEVER invent or guess plate numbers.
- If the image is empty (no person and no vehicle), return pedestrians: [], vehicles: [], riders: [] and scene_quality: "no_rider".
- If the image is too blurry, dark, or occluded to confirm detection, set scene_quality: "low_light" or "occluded".

Return all bounding boxes strictly as [ymin, xmin, ymax, xmax] integers normalized 0 to 1000. Never identify people by name or face.`;

export async function analyzeImageWithAI(params: {
  imageBase64: string;
  mimeType: string;
  source: DetectionSource;
  confidenceThreshold: number;
  evidenceUrl?: string;
}): Promise<DetectionAnalysisResult> {
  const ai = getAiClient();
  const threshold = Math.max(30, Math.min(95, Number(params.confidenceThreshold) || 60));

  const cleanMime = params.mimeType.startsWith('image/') ? params.mimeType : 'image/jpeg';
  const cleanBase64 = params.imageBase64.replace(/^data:[^;]+;base64,/, '');

  const promptText =
    'Step 1: Rate image sharpness/lighting (image_quality) and identify every person\'s real activity (sitting, standing, walking, running, near_vehicle, bicycle, riding_motorcycle, riding_scooter, or unknown_activity). On a single still photo, do NOT invent walking/running if movement is not clearly visible. ' +
    'Step 2: Detect ALL motorcycles/scooters and ONLY list a person in riders[] (role: "rider" or "passenger") if they are physically seated ON that detected vehicle with a riding pose. Analyze multiple vehicles and every rider/passenger separately. If indoors/laptop webcam with NO motorcycle/scooter, put them in pedestrians[] and return riders: []. ' +
    'Step 3: For each verified rider/passenger, classify headwear_type (never count baseball caps, hats, beanies, hoods, or scarves as protective_helmet!) and helmet_status; downgrade to "uncertain" if blurry, dark, or unclear. Perform ANPR only on sharply readable plates without guessing.';

  let rawText = '';
  let usedModel: string = DETECTION_MODEL;
  let lastError: unknown = null;

  for (const candidateModel of FALLBACK_DETECTION_MODELS) {
    try {
      const interaction = await ai.interactions.create({
        model: candidateModel,
        system_instruction: SYSTEM_INSTRUCTION,
        input: [
          { type: 'image', mime_type: cleanMime, data: cleanBase64 },
          { type: 'text', text: promptText },
        ],
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: DETECTION_SCHEMA as unknown as Record<string, unknown>,
        },
        store: false,
      });

      rawText = interaction.output_text?.trim() || '';
      usedModel = candidateModel;
      if (rawText) break;
      lastError = new Error(`AI detection model (${candidateModel}) returned an empty response.`);
    } catch (err) {
      lastError = err;
      if (!isRateLimitError(err)) {
        throw err;
      }
    }
  }

  if (!rawText) {
    throw lastError instanceof Error
      ? lastError
      : new Error('AI detection model returned an empty response.');
  }

  let parsed: RawModelResponse;
  try {
    parsed = JSON.parse(rawText) as RawModelResponse;
  } catch {
    throw new Error('AI detection model returned malformed JSON output.');
  }

  return buildDeterministicResult({
    parsed,
    source: params.source,
    threshold,
    evidenceUrl: params.evidenceUrl,
    modelUsed: usedModel,
  });
}

function buildDeterministicResult(args: {
  parsed: RawModelResponse;
  source: DetectionSource;
  threshold: number;
  evidenceUrl?: string;
  modelUsed?: string;
}): DetectionAnalysisResult {
  const { parsed, source, threshold, evidenceUrl, modelUsed } = args;
  const detectionId = `DET-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const timestampIso = new Date().toISOString();

  const rawPedestrians = Array.isArray(parsed.pedestrians) ? parsed.pedestrians : [];
  const rawVehicles = Array.isArray(parsed.vehicles) ? parsed.vehicles : [];
  const rawRiders = Array.isArray(parsed.riders) ? parsed.riders : [];

  // Map two-wheeler motorized vehicles eligible for helmet/triple-riding checks
  const twoWheelersById = new Map<string, { id: string; type: 'motorcycle' | 'scooter' | 'bicycle' | 'unknown'; bbox: NormalizedBBox }>();
  rawVehicles.forEach((v, idx) => {
    const id = (v.id && /^[a-zA-Z0-9_-]+$/.test(v.id) ? v.id : `V${idx + 1}`).slice(0, 16);
    const type = v.type === 'motorcycle' || v.type === 'scooter' || v.type === 'bicycle' ? v.type : 'unknown';
    twoWheelersById.set(id, { id, type, bbox: clampBBox(v.bbox) });
  });

  const pedestrians: DetectedPedestrian[] = rawPedestrians.map((p, idx) => {
    const pedConf = clampConfidence(p.confidence);
    const rawAct: PedestrianActivity =
      p.activity === 'running' ||
      p.activity === 'sitting' ||
      p.activity === 'standing' ||
      p.activity === 'walking' ||
      p.activity === 'near_vehicle' ||
      p.activity === 'bicycle' ||
      p.activity === 'unknown_activity'
        ? p.activity
        : 'unknown_activity';
    // Never invent an activity label when confidence is below threshold
    const mapped: PedestrianActivity = pedConf < threshold ? 'unknown_activity' : rawAct;
    return {
      id: (p.id && /^[a-zA-Z0-9_-]+$/.test(p.id) ? p.id : `P${idx + 1}`).slice(0, 16),
      activity: mapped,
      bbox: clampBBox(p.bbox),
      confidence: pedConf,
      label: pedestrianLabel(mapped),
    };
  });

  // ===== STRICT DETERMINISTIC RIDER VERIFICATION GATE =====
  // Rejects ANY candidate rider unless:
  // (a) A real motorcycle or scooter exists in vehicles[]
  // (b) Their bbox spatially overlaps/associates with that exact vehicle
  // (c) riding_pose_verified is true and activity is riding_motorcycle / riding_scooter
  const verifiedRiders: DetectedRider[] = [];
  let unconfirmedRiderAssociation = false;

  rawRiders.forEach((r, idx) => {
    const id = (r.id && /^[a-zA-Z0-9_-]+$/.test(r.id) ? r.id : `R${idx + 1}`).slice(0, 16);
    const candidateBox = clampBBox(r.bbox);
    const vehId = r.vehicle_id && r.vehicle_id !== 'NONE' && r.vehicle_id !== 'null' ? r.vehicle_id : null;
    const matchedVeh = vehId ? twoWheelersById.get(vehId) : undefined;
    const isMotorized = matchedVeh && (matchedVeh.type === 'motorcycle' || matchedVeh.type === 'scooter');
    const spatiallyValid = matchedVeh ? isSpatiallyAssociatedWithVehicle(candidateBox, matchedVeh.bbox) : false;
    const poseValid =
      r.riding_pose_verified === true &&
      (r.activity === 'riding_motorcycle' || r.activity === 'riding_scooter');
    const riderConf = clampConfidence(r.rider_confidence ?? r.confidence);

    if (!matchedVeh || !isMotorized) {
      // No motorcycle/scooter detected -> strictly downgrade to non-rider (NO violation!)
      pedestrians.push({
        id: `P${pedestrians.length + 1}`,
        activity: matchedVeh?.type === 'bicycle' ? 'bicycle' : 'unknown_activity',
        bbox: candidateBox,
        confidence: clampConfidence(r.confidence),
        label:
          matchedVeh?.type === 'bicycle'
            ? pedestrianLabel('bicycle')
            : 'Unable to Confirm Detection. Please Capture Another Photo.',
      });
      return;
    }

    if (!spatiallyValid || !poseValid) {
      // Person near a vehicle without confirmed riding pose -> pedestrian safe, NO violation
      pedestrians.push({
        id: `P${pedestrians.length + 1}`,
        activity: 'near_vehicle',
        bbox: candidateBox,
        confidence: clampConfidence(r.confidence),
        label: pedestrianLabel('near_vehicle'),
      });
      return;
    }

    if (riderConf < threshold) {
      // Vehicle exists and overlaps, but rider confidence is too low -> uncertain, NO violation
      unconfirmedRiderAssociation = true;
      return;
    }

    const validHeadwear: HeadwearType[] = [
      'protective_helmet',
      'cap_or_hat',
      'beanie_or_hood',
      'scarf_or_turban',
      'bare_head',
      'occluded_or_unclear',
    ];
    const headwearType: HeadwearType = validHeadwear.includes(r.headwear_type as HeadwearType)
      ? (r.headwear_type as HeadwearType)
      : r.helmet_status === 'helmet'
        ? 'protective_helmet'
        : r.helmet_status === 'no_helmet'
          ? 'bare_head'
          : 'occluded_or_unclear';

    const imageQuality: ImageQualityStatus =
      parsed.image_quality === 'sharp' ||
      parsed.image_quality === 'slightly_blurry' ||
      parsed.image_quality === 'severely_blurry' ||
      parsed.image_quality === 'too_dark' ||
      parsed.image_quality === 'overexposed' ||
      parsed.image_quality === 'low_resolution'
        ? parsed.image_quality
        : 'sharp';
    const severelyUnclear =
      imageQuality === 'severely_blurry' ||
      imageQuality === 'too_dark' ||
      imageQuality === 'overexposed' ||
      imageQuality === 'low_resolution';

    const helmetConf = clampConfidence(r.confidence);
    let rawHelmetStatus: HelmetStatus =
      r.helmet_status === 'helmet' || r.helmet_status === 'no_helmet' ? r.helmet_status : 'uncertain';

    // Deterministic headwear guard: caps, hats, beanies, hoods, and scarves NEVER count as safe helmets
    if (
      rawHelmetStatus === 'helmet' &&
      (headwearType === 'cap_or_hat' || headwearType === 'beanie_or_hood' || headwearType === 'bare_head')
    ) {
      rawHelmetStatus = 'no_helmet';
    } else if (rawHelmetStatus === 'helmet' && headwearType === 'scarf_or_turban') {
      rawHelmetStatus = 'uncertain';
    } else if (headwearType === 'occluded_or_unclear') {
      rawHelmetStatus = 'uncertain';
    }

    // Confidence + severe quality gating prevents false violations on dark/blurry/low-res frames
    const helmetStatus: HelmetStatus =
      severelyUnclear || helmetConf < threshold ? 'uncertain' : rawHelmetStatus;
    const helmetCandidate = r.helmet_bbox ? clampBBox(r.helmet_bbox) : null;
    const helmetBbox = helmetCandidate && hasValidBox(helmetCandidate) ? helmetCandidate : null;

    const existingOnSameVeh = verifiedRiders.filter((vr) => vr.vehicleId === matchedVeh.id).length;
    const role: 'rider' | 'passenger' =
      r.role === 'passenger' ? 'passenger' : r.role === 'rider' && existingOnSameVeh === 0 ? 'rider' : existingOnSameVeh > 0 ? 'passenger' : 'rider';
    const act: 'riding_motorcycle' | 'riding_scooter' | 'unknown_activity' =
      r.activity === 'riding_motorcycle' || r.activity === 'riding_scooter'
        ? r.activity
        : matchedVeh.type === 'scooter'
          ? 'riding_scooter'
          : 'riding_motorcycle';

    let warning: string | null = null;
    if (helmetStatus === 'no_helmet') {
      if (headwearType === 'cap_or_hat') {
        warning = `Cap/Hat Detected (Not a Helmet) – Traffic Safety Violation (${id}).`;
      } else if (headwearType === 'beanie_or_hood') {
        warning = `Beanie/Hood Detected (Not a Helmet) – Traffic Safety Violation (${id}).`;
      } else {
        warning = `No Helmet Detected – Traffic Safety Violation (${id}).`;
      }
    } else if (helmetStatus === 'uncertain') {
      warning = severelyUnclear
        ? `Unclear Image (${imageQuality.replace('_', ' ')}) – Cannot Confirm Helmet (${id}).`
        : `Unable to Confirm Detection. Please Capture Another Photo (${id}, ${helmetConf.toFixed(0)}%).`;
    }

    verifiedRiders.push({
      id,
      vehicleId: matchedVeh.id,
      role,
      activity: act,
      helmetStatus,
      rawHelmetStatus,
      headwearType,
      confidence: helmetConf,
      bbox: candidateBox,
      helmetBbox,
      reasoning: String(r.reasoning || '').slice(0, 180),
      warning,
    });
  });

  let anyTripleRiding = false;
  let anyUncertainRiderCount = false;
  let singleRidingCount = 0;
  let doubleRidingCount = 0;
  let tripleRidingCount = 0;

  let bestPlate: PlateRecognition = {
    recognized: false,
    plateNumber: 'Number Plate Not Recognized',
    confidence: 0,
    bbox: null,
    statusMessage: 'Number Plate Not Recognized',
  };

  const vehicles: DetectedVehicle[] = rawVehicles.map((v, idx) => {
    const id = (v.id && /^[a-zA-Z0-9_-]+$/.test(v.id) ? v.id : `V${idx + 1}`).slice(0, 16);
    const type: DetectedVehicle['type'] =
      v.type === 'motorcycle' || v.type === 'scooter' || v.type === 'bicycle' ? v.type : 'unknown';
    const bbox = clampBBox(v.bbox);
    const confidence = clampConfidence(v.confidence);
    const riderCountConf = clampConfidence(v.rider_count_confidence ?? confidence);

    // Strict ANPR: never guess or return low-confidence plate text
    const cleanedPlate = sanitizePlateText(String(v.plate_number || ''));
    const plateConf = clampConfidence(v.plate_confidence);
    const isRecognized = Boolean(
      v.plate_recognized && cleanedPlate.length >= 4 && plateConf >= Math.max(50, threshold - 10)
    );
    const plateBboxRaw = v.plate_bbox ? clampBBox(v.plate_bbox) : null;
    const plate: PlateRecognition = {
      recognized: isRecognized,
      plateNumber: isRecognized ? cleanedPlate : 'Number Plate Not Recognized',
      confidence: isRecognized ? plateConf : 0,
      bbox: plateBboxRaw && hasValidBox(plateBboxRaw) ? plateBboxRaw : null,
      statusMessage: isRecognized ? `Recognized: ${cleanedPlate}` : 'Number Plate Not Recognized',
    };

    if (isRecognized && plateConf > bestPlate.confidence) {
      bestPlate = plate;
    }

    const associatedRiders = verifiedRiders.filter((r) => r.vehicleId === id);
    const riderCount = associatedRiders.length;
    const countUncertain = riderCount > 0 && riderCountConf < threshold;
    if (countUncertain) anyUncertainRiderCount = true;

    const tripleRiding = !countUncertain && riderCount >= 3 && type !== 'bicycle';
    if (tripleRiding) {
      anyTripleRiding = true;
      tripleRidingCount += 1;
    } else if (!countUncertain && riderCount === 1 && type !== 'bicycle') {
      singleRidingCount += 1;
    } else if (!countUncertain && riderCount === 2 && type !== 'bicycle') {
      doubleRidingCount += 1;
    }

    let ridingLabel = 'No verified rider on vehicle.';
    if (type === 'bicycle') {
      ridingLabel = 'Bicycle – No Traffic Violation.';
    } else if (countUncertain) {
      ridingLabel = 'Unable to Confirm Rider – No Violation Generated.';
    } else if (riderCount === 1) {
      ridingLabel = 'Single Riding – Safe.';
    } else if (riderCount === 2) {
      ridingLabel = 'Double Riding – Safe.';
    } else if (riderCount >= 3) {
      ridingLabel = 'Triple Riding Violation.';
    }

    return {
      id,
      type,
      bbox,
      confidence,
      riderCount,
      riderCountStatus: countUncertain ? 'uncertain' : 'confirmed',
      tripleRiding,
      ridingLabel,
      plate,
    };
  });

  const motorcycleCount = vehicles.filter((v) => v.type === 'motorcycle').length;
  const scooterCount = vehicles.filter((v) => v.type === 'scooter').length;
  const riderCount = verifiedRiders.length;
  const passengerCount = verifiedRiders.filter((r) => r.role === 'passenger').length;
  const personCount = riderCount + pedestrians.length;
  const helmetCount = verifiedRiders.filter((r) => r.helmetStatus === 'helmet').length;
  const noHelmetCount = verifiedRiders.filter((r) => r.helmetStatus === 'no_helmet').length;
  const uncertainCount = verifiedRiders.filter((r) => r.helmetStatus === 'uncertain').length;

  let vehicleType: VehicleType = 'none';
  if (vehicles.length === 1) vehicleType = vehicles[0].type;
  else if (vehicles.length > 1) vehicleType = 'multiple';

  const rawSceneQuality: SceneQuality =
    parsed.scene_quality === 'low_light' || parsed.scene_quality === 'occluded' || parsed.scene_quality === 'clear'
      ? parsed.scene_quality
      : 'no_rider';

  const sceneQuality: SceneQuality =
    riderCount === 0 && vehicles.length === 0 && pedestrians.length === 0
      ? rawSceneQuality === 'low_light' || rawSceneQuality === 'occluded'
        ? rawSceneQuality
        : 'no_rider'
      : rawSceneQuality === 'no_rider'
        ? 'clear'
        : rawSceneQuality;

  // Prefer the highest-confidence non-rider pedestrian when classifying pedestrian_only scenes
  const primaryPed =
    pedestrians.length > 0
      ? [...pedestrians].sort((a, b) => b.confidence - a.confidence)[0]
      : null;

  let overallStatus: OverallStatus = 'no_rider';
  let violationType: ViolationType = 'none';
  let ledCommand: LedCommand = 'UNCERTAIN';
  let message = 'No Person Detected. Please Capture Another Photo.';
  let detectionCategory = 'No Person Detected';
  let helmetStatusSummary = 'Not Applicable';
  let riderStatusSummary = 'No Person Detected';

  if (riderCount === 0 && unconfirmedRiderAssociation) {
    overallStatus = 'uncertain';
    violationType = 'uncertain';
    ledCommand = 'UNCERTAIN';
    message = 'Unable to Confirm Detection. Please Capture Another Photo.';
    detectionCategory = 'Uncertain';
    helmetStatusSummary = 'Uncertain';
    riderStatusSummary = 'Unconfirmed Rider Association';
  } else if (riderCount === 0 && primaryPed) {
    if (primaryPed.activity === 'unknown_activity') {
      overallStatus = 'uncertain';
      violationType = 'uncertain';
      ledCommand = 'UNCERTAIN';
      message = 'Unable to Confirm Detection. Please Capture Another Photo.';
      detectionCategory = 'Uncertain';
      helmetStatusSummary = 'Uncertain';
      riderStatusSummary = 'Activity Unclear';
    } else {
      overallStatus = 'pedestrian_only';
      violationType = 'none';
      ledCommand = 'UNCERTAIN';
      message = primaryPed.label;
      if (primaryPed.activity === 'sitting') {
        detectionCategory = 'Sitting Person (No Violation)';
        riderStatusSummary = 'Not a Rider (Sitting Person)';
      } else if (primaryPed.activity === 'standing') {
        detectionCategory = 'Standing Person (No Violation)';
        riderStatusSummary = 'Not a Rider (Standing Person)';
      } else if (primaryPed.activity === 'walking') {
        detectionCategory = 'Walking Person (No Violation)';
        riderStatusSummary = 'Not a Rider (Walking Person)';
      } else if (primaryPed.activity === 'running') {
        detectionCategory = 'Running Person (No Violation)';
        riderStatusSummary = 'Not a Rider (Running Person)';
      } else if (primaryPed.activity === 'near_vehicle') {
        detectionCategory = 'Pedestrian Near Vehicle';
        riderStatusSummary = 'Pedestrian Near Vehicle (Not Riding)';
      } else {
        detectionCategory = 'Non-Motorized / Pedestrian';
        riderStatusSummary = 'Not a Motorized Two-Wheeler Rider';
      }
      helmetStatusSummary = 'Not Applicable (No Rider)';
    }
  } else if (riderCount === 0 && (sceneQuality === 'low_light' || sceneQuality === 'occluded')) {
    overallStatus = 'uncertain';
    violationType = 'uncertain';
    ledCommand = 'UNCERTAIN';
    message = 'Unable to Confirm Detection. Please Capture Another Photo.';
    detectionCategory = 'Uncertain (Unclear Image)';
    helmetStatusSummary = 'Uncertain';
    riderStatusSummary = 'Unable to Confirm';
  } else if (riderCount === 0) {
    overallStatus = 'no_rider';
    violationType = 'none';
    ledCommand = 'UNCERTAIN';
    message = 'No Person Detected. Please Capture Another Photo.';
    detectionCategory = 'No Person Detected';
    helmetStatusSummary = 'Not Applicable';
    riderStatusSummary = vehicles.length > 0 ? 'Unattended Vehicle (No Rider)' : 'No Person Detected';
  } else if (anyTripleRiding && noHelmetCount > 0) {
    overallStatus = 'warning';
    violationType = 'multiple';
    ledCommand = 'WARNING';
    message = 'Multiple Violations – No Helmet and Triple Riding.';
    detectionCategory = 'Traffic Safety Violation';
    helmetStatusSummary = 'No Helmet Detected';
    riderStatusSummary = 'Verified Rider · Triple Riding';
  } else if (anyTripleRiding) {
    overallStatus = 'warning';
    violationType = 'triple_riding';
    ledCommand = 'WARNING';
    message = 'Triple Riding Violation.';
    detectionCategory = 'Traffic Safety Violation';
    helmetStatusSummary = uncertainCount > 0 ? 'Uncertain' : 'Helmet Detected';
    riderStatusSummary = 'Verified Rider · Triple Riding';
  } else if (noHelmetCount > 0) {
    overallStatus = 'warning';
    violationType = 'no_helmet';
    ledCommand = 'WARNING';
    message = 'No Helmet Detected – Traffic Safety Violation.';
    detectionCategory = 'Traffic Safety Violation';
    helmetStatusSummary = helmetCount > 0 ? 'Mixed (No Helmet Detected)' : 'No Helmet Detected';
    riderStatusSummary =
      verifiedRiders[0]?.activity === 'riding_scooter'
        ? 'Verified Scooter Rider'
        : 'Verified Motorcycle Rider';
  } else if (uncertainCount > 0 || anyUncertainRiderCount) {
    overallStatus = 'uncertain';
    violationType = 'uncertain';
    ledCommand = 'UNCERTAIN';
    message = 'Unable to Confirm Detection. Please Capture Another Photo.';
    detectionCategory = 'Uncertain';
    helmetStatusSummary = 'Uncertain';
    riderStatusSummary =
      verifiedRiders[0]?.activity === 'riding_scooter'
        ? 'Verified Scooter Rider'
        : 'Verified Motorcycle Rider';
  } else {
    overallStatus = 'safe';
    violationType = 'none';
    ledCommand = 'SAFE';
    message = 'Helmet Detected – Safe Riding.';
    detectionCategory = 'Safe Riding';
    helmetStatusSummary = 'Helmet Detected';
    riderStatusSummary =
      verifiedRiders[0]?.activity === 'riding_scooter'
        ? passengerCount > 0
          ? 'Verified Scooter Rider + Passenger'
          : 'Verified Scooter Rider'
        : passengerCount > 0
          ? 'Verified Motorcycle Rider + Passenger'
          : 'Verified Motorcycle Rider';
  }

  let ridingSummary =
    primaryPed
      ? `${primaryPed.label}`
      : 'No motorcycle or scooter rider verified in frame.';
  if (vehicles.length > 0) {
    const active = vehicles
      .filter((v) => v.riderCount > 0)
      .map((v) => `${v.id} (${v.type}): ${v.riderCount} verified rider${v.riderCount === 1 ? '' : 's'} — ${v.ridingLabel}`);
    ridingSummary =
      active.length > 0
        ? active.join(' | ')
        : `${vehicles.length} parked/unattended vehicle(s) detected — no verified rider.`;
    if (pedestrians.length > 0) {
      ridingSummary += ` · ${pedestrians.length} non-rider person(s) excluded from violations.`;
    }
  }

  const averageConfidence =
    riderCount > 0
      ? Math.round((verifiedRiders.reduce((acc, r) => acc + r.confidence, 0) / riderCount) * 10) / 10
      : pedestrians.length > 0
        ? Math.round((pedestrians.reduce((acc, p) => acc + p.confidence, 0) / pedestrians.length) * 10) / 10
        : vehicles.length > 0
          ? Math.round((vehicles.reduce((acc, v) => acc + v.confidence, 0) / vehicles.length) * 10) / 10
          : 0;

  const resolvedImageQuality: ImageQualityStatus =
    parsed.image_quality === 'sharp' ||
    parsed.image_quality === 'slightly_blurry' ||
    parsed.image_quality === 'severely_blurry' ||
    parsed.image_quality === 'too_dark' ||
    parsed.image_quality === 'overexposed' ||
    parsed.image_quality === 'low_resolution'
      ? parsed.image_quality
      : 'sharp';
  const qualityWarning =
    resolvedImageQuality !== 'sharp'
      ? String(parsed.quality_note || `Image quality: ${resolvedImageQuality.replace('_', ' ')}.`).slice(0, 200)
      : null;

  return {
    detectionId,
    timestampIso,
    source,
    model: modelUsed || DETECTION_MODEL,
    confidenceThreshold: threshold,
    vehicles,
    riders: verifiedRiders,
    pedestrians,
    pedestriansIgnored: pedestrians.length,
    motorcycleCount,
    scooterCount,
    singleRidingCount,
    doubleRidingCount,
    tripleRidingCount,
    vehicleType,
    personCount,
    riderCount,
    passengerCount,
    helmetCount,
    noHelmetCount,
    uncertainCount,
    tripleRiding: anyTripleRiding,
    overallStatus,
    violationType,
    detectionCategory,
    helmetStatusSummary,
    riderStatusSummary,
    confidence: averageConfidence,
    sceneQuality,
    imageQuality: resolvedImageQuality,
    qualityWarning,
    ledCommand,
    message,
    summaryMessage: String(parsed.summary_message || message).slice(0, 320),
    ridingSummary,
    plateNumber: bestPlate.plateNumber,
    plateRecognized: bestPlate.recognized,
    plateConfidence: bestPlate.confidence,
    evidenceUrl,
  };
}
