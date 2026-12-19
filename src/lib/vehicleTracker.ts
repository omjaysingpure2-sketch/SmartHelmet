import type { DetectedVehicle, DetectionAnalysisResult, NormalizedBBox } from '../types/detection';

interface TrackedEntry {
  trackingId: string;
  bbox: NormalizedBBox;
  vehicleType: DetectedVehicle['type'];
  lastSeenMs: number;
  alertedViolationKey: string | null;
}

function iou(a: NormalizedBBox, b: NormalizedBBox): number {
  const iy1 = Math.max(a[0], b[0]);
  const ix1 = Math.max(a[1], b[1]);
  const iy2 = Math.min(a[2], b[2]);
  const ix2 = Math.min(a[3], b[3]);
  if (iy2 <= iy1 || ix2 <= ix1) return 0;
  const inter = (iy2 - iy1) * (ix2 - ix1);
  const areaA = Math.max(1, (a[2] - a[0]) * (a[3] - a[1]));
  const areaB = Math.max(1, (b[2] - b[0]) * (b[3] - b[1]));
  return inter / (areaA + areaB - inter);
}

function centroidDistance(a: NormalizedBBox, b: NormalizedBBox): number {
  const cyA = (a[0] + a[2]) / 2;
  const cxA = (a[1] + a[3]) / 2;
  const cyB = (b[0] + b[2]) / 2;
  const cxB = (b[1] + b[3]) / 2;
  return Math.hypot(cyA - cyB, cxA - cxB);
}

/**
 * Lightweight IoU + centroid multi-frame vehicle tracker (inspired by ByteTrack association).
 * Assigns stable temporary tracking IDs across consecutive live frames and deduplicates
 * repeated alerts/logs for the same vehicle while it stays in camera view.
 */
export class VehicleTracker {
  private tracks: TrackedEntry[] = [];
  private nextSeq = 1;
  private readonly maxAgeMs = 15000;

  public reset(): void {
    this.tracks = [];
  }

  public getActiveCount(): number {
    this.prune(Date.now());
    return this.tracks.length;
  }

  private prune(now: number): void {
    this.tracks = this.tracks.filter((t) => now - t.lastSeenMs <= this.maxAgeMs);
  }

  public update(result: DetectionAnalysisResult): {
    enriched: DetectionAnalysisResult;
    isDuplicateViolation: boolean;
    activeTracks: number;
  } {
    const now = Date.now();
    this.prune(now);

    const usedTrackIds = new Set<string>();
    const vehicleToTrackId = new Map<string, string>();
    const trackingIds: string[] = [];
    let hasNewViolationForAnyTrack = false;

    const updatedVehicles = result.vehicles.map((v) => {
      let bestTrack: TrackedEntry | null = null;
      let bestScore = -1;

      for (const t of this.tracks) {
        if (usedTrackIds.has(t.trackingId)) continue;
        const overlap = iou(v.bbox, t.bbox);
        const dist = centroidDistance(v.bbox, t.bbox);
        if (overlap >= 0.25 || dist <= 180) {
          const score = overlap * 2 + Math.max(0, 1 - dist / 200);
          if (score > bestScore) {
            bestScore = score;
            bestTrack = t;
          }
        }
      }

      if (!bestTrack) {
        bestTrack = {
          trackingId: `TRK-${String(this.nextSeq++).padStart(3, '0')}`,
          bbox: v.bbox,
          vehicleType: v.type,
          lastSeenMs: now,
          alertedViolationKey: null,
        };
        this.tracks.push(bestTrack);
      } else {
        bestTrack.bbox = v.bbox;
        bestTrack.vehicleType = v.type;
        bestTrack.lastSeenMs = now;
      }

      usedTrackIds.add(bestTrack.trackingId);
      vehicleToTrackId.set(v.id, bestTrack.trackingId);
      trackingIds.push(bestTrack.trackingId);

      const vRiders = result.riders.filter((r) => r.vehicleId === v.id);
      const hasNoHelmet = vRiders.some((r) => r.helmetStatus === 'no_helmet');
      const vKey = v.tripleRiding && hasNoHelmet
        ? 'multiple'
        : v.tripleRiding
          ? 'triple'
          : hasNoHelmet
            ? 'no_helmet'
            : null;

      if (vKey && bestTrack.alertedViolationKey !== vKey) {
        bestTrack.alertedViolationKey = vKey;
        hasNewViolationForAnyTrack = true;
      }

      return { ...v, trackingId: bestTrack.trackingId };
    });

    const updatedRiders = result.riders.map((r) => ({
      ...r,
      trackingId: r.vehicleId ? vehicleToTrackId.get(r.vehicleId) || null : null,
    }));

    const isDuplicateViolation =
      result.overallStatus === 'warning' &&
      updatedVehicles.length > 0 &&
      !hasNewViolationForAnyTrack;

    return {
      enriched: {
        ...result,
        vehicles: updatedVehicles,
        riders: updatedRiders,
        trackingIds,
      },
      isDuplicateViolation,
      activeTracks: this.tracks.length,
    };
  }
}

interface ActivitySample {
  overallStatus: DetectionAnalysisResult['overallStatus'];
  primaryActivity: string | null;
  primaryLabel: string;
  hasVerifiedRider: boolean;
}

/**
 * Temporal consistency stabilizer for live auto-scan frames.
 * - Smooths ordinary activity labels (sitting/standing/walking/running/near_vehicle)
 *   across a short rolling window of 3 frames so labels don't flicker.
 * - Requires multi-frame confirmation for borderline auto-scan rider warnings
 *   while letting high-confidence violations (>=85%) or fresh manual scans pass immediately.
 */
export class ActivityStabilizer {
  private readonly windowSize = 3;
  private samples: ActivitySample[] = [];
  private consecutiveRiderFrames = 0;

  public reset(): void {
    this.samples = [];
    this.consecutiveRiderFrames = 0;
  }

  public stabilize(
    result: DetectionAnalysisResult,
    options: { isAutoScan: boolean }
  ): DetectionAnalysisResult {
    const hasVerifiedRider = result.riderCount > 0;
    if (hasVerifiedRider) {
      this.consecutiveRiderFrames += 1;
    } else {
      this.consecutiveRiderFrames = 0;
    }

    const primaryPed = result.pedestrians?.[0];
    const sample: ActivitySample = {
      overallStatus: result.overallStatus,
      primaryActivity: primaryPed ? primaryPed.activity : null,
      primaryLabel: primaryPed ? primaryPed.label : result.message,
      hasVerifiedRider,
    };

    this.samples.push(sample);
    if (this.samples.length > this.windowSize) {
      this.samples.shift();
    }

    // Manual Scan Again always returns the fresh direct analysis for that frame
    if (!options.isAutoScan) {
      return result;
    }

    // Temporal guard: for borderline auto-scan rider warnings on the very first frame,
    // wait for a second consistent frame before triggering a violation alert.
    if (
      result.overallStatus === 'warning' &&
      this.consecutiveRiderFrames < 2 &&
      result.confidence < 85
    ) {
      return {
        ...result,
        overallStatus: 'uncertain',
        violationType: 'uncertain',
        ledCommand: 'UNCERTAIN',
        message: 'Unable to Confirm Rider – No Violation Generated.',
      };
    }

    // Smooth non-rider activity labels across recent pedestrian_only frames (majority vote, tie -> latest)
    if (result.overallStatus === 'pedestrian_only' && primaryPed) {
      const pedSamples = this.samples.filter(
        (s) => s.overallStatus === 'pedestrian_only' && s.primaryActivity
      );
      if (pedSamples.length >= 2) {
        const counts = new Map<string, { count: number; label: string; lastIdx: number }>();
        pedSamples.forEach((s, idx) => {
          const key = s.primaryActivity!;
          const existing = counts.get(key);
          counts.set(key, {
            count: (existing?.count || 0) + 1,
            label: s.primaryLabel,
            lastIdx: idx,
          });
        });

        let bestLabel = result.message;
        let bestCount = -1;
        let bestLastIdx = -1;
        counts.forEach((val) => {
          if (val.count > bestCount || (val.count === bestCount && val.lastIdx > bestLastIdx)) {
            bestCount = val.count;
            bestLastIdx = val.lastIdx;
            bestLabel = val.label;
          }
        });

        if (bestLabel && bestLabel !== result.message) {
          return {
            ...result,
            message: bestLabel,
          };
        }
      }
    }

    return result;
  }
}

