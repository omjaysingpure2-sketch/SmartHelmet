import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import type {
  DetectedPedestrian,
  DetectedRider,
  DetectedVehicle,
  DetectionAnalysisResult,
  DetectionSource,
  HelmetStatus,
  LedCommand,
  NormalizedBBox,
  OverallStatus,
  PedestrianActivity,
  PlateRecognition,
  SceneQuality,
  VehicleType,
  ViolationType,
} from '../src/types/detection.ts';

export const DETECTION_MODEL = 'gemini-helium';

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
    activity?: RawActivity;
    riding_pose_verified?: boolean;
    rider_confidence?: number;
    helmet_status?: HelmetStatus;
    confidence?: number;
    bbox?: number[];
    helmet_bbox?: number[] | null;
    reasoning?: string;
  }>;
  summary_message?: string;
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
      return 'Walking Person Detected – No Traffic Violation.';
    case 'running':
      return 'Running Person Detected – No Traffic Violation.';
    case 'near_vehicle':
      return 'Pedestrian Walking Near Vehicle – No Traffic Violation.';
    case 'bicycle':
      return 'Bicycle Rider – No Two-Wheeler Violation.';
    default:
      return 'Pedestrian Detected – Safe.';
  }
}

const DETECTION_SCHEMA = {
  type: 'object',
  properties: {
    scene_quality: {
      type: 'string',
      enum: ['clear', 'low_light', 'occluded', 'no_rider'],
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
          helmet_status: { type: 'string', enum: ['helmet', 'no_helmet', 'uncertain'] },
          confidence: { type: 'number', description: 'Confidence (0-100) for helmet classification.' },
          bbox: { type: 'array', items: { type: 'integer' } },
          helmet_bbox: { type: 'array', items: { type: 'integer' } },
          reasoning: { type: 'string' },
        },
        required: [
          'id',
          'vehicle_id',
          'activity',
          'riding_pose_verified',
          'rider_confidence',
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
  required: ['scene_quality', 'pedestrians', 'vehicles', 'riders', 'summary_message'],
} as const;

const SYSTEM_INSTRUCTION = `You are a strict Human Activity Recognition, Rider Verification, Helmet Compliance, Triple-Riding, and ANPR vision analyzer.

STAGE 1 — FIRST IDENTIFY EVERY PERSON'S REAL ACTIVITY (pose & environment):
- Sitting on a chair, sofa, desk, bench, indoors, or in front of a laptop/webcam -> pedestrians[] with activity: "sitting"
- Standing still anywhere -> pedestrians[] with activity: "standing"
- Walking on a road, footpath, room, or beside a parked vehicle -> pedestrians[] with activity: "walking" (or "near_vehicle" if next to a parked motorcycle/scooter)
- Running/jogging -> pedestrians[] with activity: "running"
- Riding a bicycle -> pedestrians[] with activity: "bicycle"
- Unclear activity -> pedestrians[] with activity: "unknown_activity"

STAGE 2 — STRICT RIDER VERIFICATION (NO FALSE VIOLATIONS!):
- NEVER classify a person sitting in front of a laptop, indoors, on a chair, standing, walking, or running as a vehicle rider!
- NEVER report "No Helmet Detected" unless a REAL motorcycle or scooter is clearly visible AND the person is physically seated on / riding THAT exact vehicle!
- Put a person into riders[] ONLY when ALL THREE hold:
  1. A motorcycle or scooter is clearly detected in vehicles[].
  2. The person's body is physically positioned ON that vehicle's seat/saddle (not merely standing/sitting next to or in front of a parked bike in the background).
  3. Their pose is clearly consistent with riding_motorcycle or riding_scooter.
- If no motorcycle or scooter exists in the frame, riders[] MUST be an empty array [].

STAGE 3 — HELMET, TRIPLE-RIDING & ANPR (ONLY FOR VERIFIED VEHICLES & RIDERS):
- Helmet status for verified riders ONLY: "helmet" (protective motorcycle crash helmet), "no_helmet" (bare head/hair/cap/beanie), or "uncertain" (blurry/dark/occluded).
- Triple-riding: count ONLY verified riders seated on the same motorcycle/scooter. Never count pedestrians as passengers.
- ANPR: extract exact characters on visible license plates (Indian formats such as MH12DE1433, DL3CAF5031, KA01AB1234, etc., or standard plates). If blurry, distant, angled, or absent, set plate_recognized: false and plate_number: "". NEVER invent or guess plate numbers.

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
    'Step 1: Identify every person\'s actual human activity (sitting, standing, walking, running, near_vehicle, bicycle, riding_motorcycle, riding_scooter, or unknown_activity). ' +
    'Step 2: Detect actual motorcycles/scooters and ONLY list a person in riders[] if they are physically seated ON that detected vehicle with a riding pose. If this is an indoor/laptop webcam scene with a person sitting or standing and NO motorcycle/scooter, put them in pedestrians[] and return riders: []. ' +
    'Step 3: For verified riders only, classify helmet status; for verified motorcycles/scooters, perform ANPR on sharply readable plates only without guessing.';

  const interaction = await ai.interactions.create({
    model: DETECTION_MODEL,
    system_instruction: SYSTEM_INSTRUCTION,
    input: [
      { type: 'image', mime_type: cleanMime, data: cleanBase64 },
      { type: 'text', text: promptText },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: DETECTION_SCHEMA as unknown as Record<string, unknown>,
    },
    store: false,
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('AI detection model returned an empty response.');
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
  });
}

function buildDeterministicResult(args: {
  parsed: RawModelResponse;
  source: DetectionSource;
  threshold: number;
  evidenceUrl?: string;
}): DetectionAnalysisResult {
  const { parsed, source, threshold, evidenceUrl } = args;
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
    const mapped: PedestrianActivity =
      p.activity === 'running' ||
      p.activity === 'sitting' ||
      p.activity === 'standing' ||
      p.activity === 'near_vehicle' ||
      p.activity === 'bicycle'
        ? p.activity
        : 'walking';
    return {
      id: (p.id && /^[a-zA-Z0-9_-]+$/.test(p.id) ? p.id : `P${idx + 1}`).slice(0, 16),
      activity: mapped,
      bbox: clampBBox(p.bbox),
      confidence: clampConfidence(p.confidence),
      label:
        p.activity === 'unknown_activity'
          ? 'Unknown Activity – No Traffic Violation.'
          : pedestrianLabel(mapped),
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
      // No motorcycle/scooter detected -> strictly downgrade to pedestrian (NO violation!)
      pedestrians.push({
        id: `P${pedestrians.length + 1}`,
        activity: matchedVeh?.type === 'bicycle' ? 'bicycle' : 'sitting',
        bbox: candidateBox,
        confidence: clampConfidence(r.confidence),
        label:
          matchedVeh?.type === 'bicycle'
            ? pedestrianLabel('bicycle')
            : 'Sitting Person Detected – Safe. No Traffic Violation.',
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

    const helmetConf = clampConfidence(r.confidence);
    const rawHelmetStatus: HelmetStatus =
      r.helmet_status === 'helmet' || r.helmet_status === 'no_helmet' ? r.helmet_status : 'uncertain';
    // Helmet status gated by confidence threshold
    const helmetStatus: HelmetStatus = helmetConf < threshold ? 'uncertain' : rawHelmetStatus;
    const helmetCandidate = r.helmet_bbox ? clampBBox(r.helmet_bbox) : null;
    const helmetBbox = helmetCandidate && hasValidBox(helmetCandidate) ? helmetCandidate : null;

    let warning: string | null = null;
    if (helmetStatus === 'no_helmet') {
      warning = `No Helmet Detected – Traffic Violation (${id}).`;
    } else if (helmetStatus === 'uncertain') {
      warning = `Helmet Status Uncertain – Please Check Again (${id}, ${helmetConf.toFixed(0)}%).`;
    }

    verifiedRiders.push({
      id,
      vehicleId: matchedVeh.id,
      helmetStatus,
      rawHelmetStatus,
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
  const helmetCount = verifiedRiders.filter((r) => r.helmetStatus === 'helmet').length;
  const noHelmetCount = verifiedRiders.filter((r) => r.helmetStatus === 'no_helmet').length;
  const uncertainCount = verifiedRiders.filter((r) => r.helmetStatus === 'uncertain').length;

  let vehicleType: VehicleType = 'none';
  if (vehicles.length === 1) vehicleType = vehicles[0].type;
  else if (vehicles.length > 1) vehicleType = 'multiple';

  let overallStatus: OverallStatus = 'no_rider';
  let violationType: ViolationType = 'none';
  let ledCommand: LedCommand = 'UNCERTAIN';
  let message = 'No Vehicle Rider Detected.';

  if (riderCount === 0 && unconfirmedRiderAssociation) {
    overallStatus = 'uncertain';
    violationType = 'uncertain';
    ledCommand = 'UNCERTAIN';
    message = 'Unable to Confirm Rider – No Violation Generated.';
  } else if (riderCount === 0 && pedestrians.length > 0) {
    overallStatus = 'pedestrian_only';
    violationType = 'none';
    ledCommand = 'UNCERTAIN';
    message = pedestrians[0].label;
  } else if (riderCount === 0) {
    overallStatus = 'no_rider';
    violationType = 'none';
    ledCommand = 'UNCERTAIN';
    message = 'No Vehicle Rider Detected.';
  } else if (anyTripleRiding && noHelmetCount > 0) {
    overallStatus = 'warning';
    violationType = 'multiple';
    ledCommand = 'WARNING';
    message = 'Multiple Violations – No Helmet and Triple Riding.';
  } else if (anyTripleRiding) {
    overallStatus = 'warning';
    violationType = 'triple_riding';
    ledCommand = 'WARNING';
    message = 'Triple Riding Violation.';
  } else if (noHelmetCount > 0) {
    overallStatus = 'warning';
    violationType = 'no_helmet';
    ledCommand = 'WARNING';
    message = 'No Helmet Detected – Traffic Violation.';
  } else if (uncertainCount > 0 || anyUncertainRiderCount) {
    overallStatus = 'uncertain';
    violationType = 'uncertain';
    ledCommand = 'UNCERTAIN';
    message = 'Helmet Status Uncertain – Please Check Again.';
  } else {
    overallStatus = 'safe';
    violationType = 'none';
    ledCommand = 'SAFE';
    if (doubleRidingCount > 0 || riderCount === 2) {
      message = 'Safe – Double Riding.';
    } else {
      message = 'Helmet Detected – Safe.';
    }
  }

  let ridingSummary =
    pedestrians.length > 0
      ? `${pedestrians[0].label}`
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
      ridingSummary += ` · ${pedestrians.length} ordinary person(s) excluded from violations.`;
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

  const sceneQuality: SceneQuality =
    riderCount === 0 && vehicles.length === 0 && pedestrians.length === 0
      ? 'no_rider'
      : parsed.scene_quality === 'low_light' || parsed.scene_quality === 'occluded' || parsed.scene_quality === 'clear'
        ? parsed.scene_quality
        : 'clear';

  return {
    detectionId,
    timestampIso,
    source,
    model: DETECTION_MODEL,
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
    riderCount,
    helmetCount,
    noHelmetCount,
    uncertainCount,
    tripleRiding: anyTripleRiding,
    overallStatus,
    violationType,
    confidence: averageConfidence,
    sceneQuality,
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
