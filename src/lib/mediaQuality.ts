export interface MediaQualityReport {
  ok: boolean;
  issue: 'none' | 'low_resolution' | 'blank' | 'too_dark' | 'overexposed' | 'blurry';
  message: string;
  width: number;
  height: number;
  meanBrightness: number;
  sharpness: number;
}

/**
 * Computes a SHA-256 hex digest of an uploaded File's bytes so renamed duplicates
 * are detected accurately alongside name/size/mtime checks.
 */
export async function computeFileHash(file: File): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return `${file.name}:${file.size}:${file.lastModified}`;
  }
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Analyzes an HTMLImageElement or HTMLCanvasElement for resolution, blank/flat frames,
 * extreme darkness/overexposure, and severe motion/focus blur (Laplacian variance).
 * Returns a gentle non-blocking report so callers can either warn or block unclear uploads.
 */
export function assessImageQuality(source: HTMLImageElement | HTMLCanvasElement): MediaQualityReport {
  const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;

  if (width < 120 || height < 120) {
    return {
      ok: false,
      issue: 'low_resolution',
      message: 'Unable to Identify! The uploaded image is unclear. Please upload a clear image showing a rider and helmet.',
      width,
      height,
      meanBrightness: 0,
      sharpness: 0,
    };
  }

  const sampleW = 160;
  const sampleH = Math.max(90, Math.min(160, Math.round((height / width) * sampleW)));
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      ok: true,
      issue: 'none',
      message: '',
      width,
      height,
      meanBrightness: 128,
      sharpness: 100,
    };
  }

  ctx.drawImage(source, 0, 0, sampleW, sampleH);
  const { data } = ctx.getImageData(0, 0, sampleW, sampleH);
  const totalPixels = sampleW * sampleH;
  const gray = new Float32Array(totalPixels);

  let sum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    gray[i] = lum;
    sum += lum;
  }
  const mean = sum / totalPixels;

  let varSum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const d = gray[i] - mean;
    varSum += d * d;
  }
  const stdDev = Math.sqrt(varSum / totalPixels);

  // Laplacian variance for focus/motion blur estimation
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < sampleH - 1; y++) {
    for (let x = 1; x < sampleW - 1; x++) {
      const i = y * sampleW + x;
      const lap =
        gray[i - sampleW] + gray[i + sampleW] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const sharpness = lapCount > 0 ? lapSqSum / lapCount - lapMean * lapMean : 0;

  if (stdDev < 5) {
    return {
      ok: false,
      issue: 'blank',
      message: 'Unable to Identify! The uploaded image is unclear. Please upload a clear image showing a rider and helmet.',
      width,
      height,
      meanBrightness: Math.round(mean),
      sharpness: Math.round(sharpness),
    };
  }
  if (mean < 22) {
    return {
      ok: false,
      issue: 'too_dark',
      message: 'Unable to Identify! The uploaded image is unclear. Please upload a clear image showing a rider and helmet.',
      width,
      height,
      meanBrightness: Math.round(mean),
      sharpness: Math.round(sharpness),
    };
  }
  if (mean > 245 && stdDev < 18) {
    return {
      ok: false,
      issue: 'overexposed',
      message: 'Unable to Identify! The uploaded image is unclear. Please upload a clear image showing a rider and helmet.',
      width,
      height,
      meanBrightness: Math.round(mean),
      sharpness: Math.round(sharpness),
    };
  }
  if (sharpness < 18) {
    return {
      ok: false,
      issue: 'blurry',
      message: 'Unable to Identify! The uploaded image is unclear. Please upload a clear image showing a rider and helmet.',
      width,
      height,
      meanBrightness: Math.round(mean),
      sharpness: Math.round(sharpness),
    };
  }

  return {
    ok: true,
    issue: 'none',
    message: '',
    width,
    height,
    meanBrightness: Math.round(mean),
    sharpness: Math.round(sharpness),
  };
}
