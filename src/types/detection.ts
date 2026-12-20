export type AppLanguage = 'en' | 'hi' | 'mr';
export type DetectionSource = 'live_camera' | 'image_upload' | 'video_upload';
export type HelmetStatus = 'helmet' | 'no_helmet' | 'uncertain';
export type VehicleType = 'motorcycle' | 'scooter' | 'bicycle' | 'none' | 'multiple' | 'unknown';
export type OverallStatus = 'safe' | 'warning' | 'uncertain' | 'no_rider' | 'pedestrian_only';
export type ViolationType = 'none' | 'no_helmet' | 'triple_riding' | 'multiple' | 'uncertain';
export type SceneQuality = 'clear' | 'low_light' | 'occluded' | 'no_rider';
export type LedCommand = 'SAFE' | 'WARNING' | 'UNCERTAIN';
export type ReviewStatus = 'pending' | 'verified' | 'dismissed';
export type HeadwearType =
  | 'protective_helmet'
  | 'cap_or_hat'
  | 'beanie_or_hood'
  | 'scarf_or_turban'
  | 'bare_head'
  | 'occluded_or_unclear';
export type ImageQualityStatus =
  | 'sharp'
  | 'slightly_blurry'
  | 'severely_blurry'
  | 'too_dark'
  | 'overexposed'
  | 'low_resolution';

export type PedestrianActivity =
  | 'walking'
  | 'running'
  | 'sitting'
  | 'standing'
  | 'near_vehicle'
  | 'bicycle'
  | 'unknown_activity';

/** Bounding box normalized to [ymin, xmin, ymax, xmax] in range 0..1000 */
export type NormalizedBBox = [number, number, number, number];

export interface PlateRecognition {
  recognized: boolean;
  plateNumber: string; // Empty string or "Number Plate Not Recognized" if unclear
  confidence: number;
  bbox?: NormalizedBBox | null;
  statusMessage: string;
}

export interface DetectedVehicle {
  id: string;
  trackingId?: string;
  type: 'motorcycle' | 'scooter' | 'bicycle' | 'unknown';
  bbox: NormalizedBBox;
  confidence: number;
  riderCount: number;
  riderCountStatus: 'confirmed' | 'uncertain';
  tripleRiding: boolean;
  ridingLabel: string;
  plate?: PlateRecognition;
}

export interface DetectedRider {
  id: string;
  vehicleId: string | null;
  trackingId?: string | null;
  role?: 'rider' | 'passenger';
  activity?: 'riding_motorcycle' | 'riding_scooter' | 'unknown_activity';
  helmetStatus: HelmetStatus;
  rawHelmetStatus: HelmetStatus;
  headwearType?: HeadwearType;
  confidence: number;
  bbox: NormalizedBBox;
  helmetBbox?: NormalizedBBox | null;
  reasoning: string;
  warning?: string | null;
}

export interface DetectedPedestrian {
  id: string;
  activity: PedestrianActivity;
  bbox: NormalizedBBox;
  confidence: number;
  label: string;
}

export interface GpsLocationData {
  available: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  timestampIso: string;
  statusMessage: string;
}

export interface DetectionAnalysisResult {
  detectionId: string;
  timestampIso: string;
  source: DetectionSource;
  model: string;
  confidenceThreshold: number;
  vehicles: DetectedVehicle[];
  riders: DetectedRider[];
  pedestrians: DetectedPedestrian[];
  pedestriansIgnored: number;
  motorcycleCount: number;
  scooterCount: number;
  singleRidingCount: number;
  doubleRidingCount: number;
  tripleRidingCount: number;
  vehicleType: VehicleType;
  personCount?: number;
  riderCount: number;
  passengerCount?: number;
  helmetCount: number;
  noHelmetCount: number;
  uncertainCount: number;
  tripleRiding: boolean;
  overallStatus: OverallStatus;
  violationType: ViolationType;
  detectionCategory?: string;
  helmetStatusSummary?: string;
  riderStatusSummary?: string;
  confidence: number;
  sceneQuality: SceneQuality;
  imageQuality?: ImageQualityStatus;
  qualityWarning?: string | null;
  ledCommand: LedCommand;
  message: string;
  summaryMessage: string;
  ridingSummary: string;
  plateNumber: string;
  plateRecognized: boolean;
  plateConfidence: number;
  trackingIds?: string[];
  evidenceUrl?: string;
  annotatedEvidenceUrl?: string;
  gps?: GpsLocationData;
}

export interface VideoFrameAnalysis {
  timestampSec: number;
  result: DetectionAnalysisResult;
  framePreviewDataUrl?: string;
}

export interface VideoDetectionSummary {
  totalFramesAnalyzed: number;
  framesWithRiders: number;
  safeFrames: number;
  warningFrames: number;
  uncertainFrames: number;
  noRiderFrames: number;
  maxRiderCount: number;
  helmetCount: number;
  noHelmetCount: number;
  tripleRidingEvents: number;
  overallStatus: OverallStatus;
  violationType: ViolationType;
  ledCommand: LedCommand;
  averageConfidence: number;
  message: string;
  frames: VideoFrameAnalysis[];
}

export interface StoredDetectionRecord {
  id: string;
  ownerId: string;
  source: DetectionSource;
  vehicleType: VehicleType;
  riderCount: number;
  helmetCount: number;
  noHelmetCount: number;
  uncertainCount: number;
  pedestriansIgnored: number;
  motorcycleCount?: number;
  scooterCount?: number;
  singleRidingCount?: number;
  doubleRidingCount?: number;
  tripleRiding: boolean;
  overallStatus: OverallStatus;
  violationType: ViolationType;
  confidence: number;
  sceneQuality: SceneQuality;
  ledCommand: LedCommand;
  message: string;
  evidenceUrl?: string;
  annotatedEvidenceUrl?: string;
  plateNumber?: string;
  plateRecognized?: boolean;
  plateConfidence?: number;
  trackingId?: string;
  latitude?: number;
  longitude?: number;
  locationStatus?: string;
  reviewStatus?: ReviewStatus;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAtIso?: string;
  timestampIso: string;
  createdAt?: unknown;
}

export type NotificationType =
  | 'helmet_safe'
  | 'no_helmet'
  | 'triple_riding'
  | 'violation_saved'
  | 'hardware_connected'
  | 'hardware_disconnected'
  | 'camera_error'
  | 'ai_error'
  | 'uncertain';

export interface NotificationRecord {
  id: string;
  ownerId: string;
  type: NotificationType;
  title: string;
  message: string;
  severity: 'safe' | 'warning' | 'uncertain' | 'info';
  read: boolean;
  timestampIso: string;
  createdAt?: unknown;
}

export interface HardwareState {
  deviceName: string;
  deviceIp: string;
  communicationMode: 'http_poll' | 'http_push';
  online: boolean;
  statusSource: 'heartbeat' | 'push_ok' | 'push_unreachable' | 'awaiting_device';
  lastHeartbeatIso: string | null;
  lastCommand: LedCommand;
  lastCommandAtIso: string | null;
  lastCommandMessage: string;
  greenLed: boolean;
  redLed: boolean;
  buzzerInstalled: false;
  rssi: number | null;
  firmwareVersion: string | null;
  pushDeliveryError: string | null;
}

export interface HardwareConfigData {
  ownerId: string;
  deviceName: string;
  deviceIp: string;
  communicationMode: 'http_poll' | 'http_push';
  autoSyncAlerts: boolean;
}

export interface UserSettingsData {
  ownerId: string;
  confidenceThreshold: number;
  captureEvidence: boolean;
  autoSaveDetections: boolean;
  autoAnalyzeIntervalSec: number;
  browserNotifications: boolean;
  voiceAlertsEnabled: boolean;
  gpsEnabled: boolean;
  language: AppLanguage;
}

export interface UserProfileData {
  uid: string;
  displayName: string;
  email: string;
  organization: string;
  siteLabel: string;
  role: 'operator' | 'admin';
}

export interface ModelStatusResponse {
  available: boolean;
  engine: string;
  model: string;
  defaultConfidenceThreshold: number;
  message: string;
  supportedModes: string[];
  capabilities?: {
    helmetDetection: boolean;
    activityRecognition: boolean;
    anpr: boolean;
    vehicleTracking: boolean;
    customYoloLoaded: boolean;
    missingSetupMessage?: string;
  };
}
