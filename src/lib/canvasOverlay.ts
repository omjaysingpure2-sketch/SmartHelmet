import type { DetectionAnalysisResult, NormalizedBBox } from '../types/detection';

function drawRoundedLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bgColor: string,
  textColor = '#FFFFFF'
) {
  ctx.font = '600 12px "DM Sans", sans-serif';
  const metrics = ctx.measureText(text);
  const padX = 7;
  const h = 21;
  const w = metrics.width + padX * 2;
  const drawX = Math.max(2, Math.min(ctx.canvas.width - w - 2, x));
  const drawY = y - h >= 2 ? y - h : y + 2;

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(drawX, drawY, w, h, 4);
  ctx.fill();

  ctx.fillStyle = textColor;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, drawX + padX, drawY + h / 2 + 0.5);
}

function toPixelRect(bbox: NormalizedBBox, w: number, h: number) {
  const [ymin, xmin, ymax, xmax] = bbox;
  return {
    x: (xmin / 1000) * w,
    y: (ymin / 1000) * h,
    w: ((xmax - xmin) / 1000) * w,
    h: ((ymax - ymin) / 1000) * h,
  };
}

export function drawDetectionsOnCanvas(
  canvas: HTMLCanvasElement,
  result: DetectionAnalysisResult | null,
  options?: { sourceImage?: HTMLImageElement | HTMLVideoElement | null }
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (options?.sourceImage) {
    ctx.drawImage(options.sourceImage, 0, 0, w, h);
  }

  if (!result) return;

  // Draw pedestrian / ordinary activity boxes first in neutral slate (NO violation)
  (result.pedestrians || []).forEach((p) => {
    const rect = toPixelRect(p.bbox, w, h);
    if (rect.w < 8 || rect.h < 8) return;
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    ctx.setLineDash([]);
    drawRoundedLabel(
      ctx,
      `${p.id} ${p.activity.replace('_', ' ')} · Safe (Not Rider)`,
      rect.x,
      rect.y,
      '#475569'
    );
  });

  // Draw vehicle boxes with Tracking ID + ANPR plate box
  result.vehicles.forEach((v) => {
    const rect = toPixelRect(v.bbox, w, h);
    if (rect.w < 8 || rect.h < 8) return;
    const color = v.tripleRiding ? '#DC2626' : '#0F172A';
    ctx.strokeStyle = color;
    ctx.lineWidth = v.tripleRiding ? 3 : 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    ctx.setLineDash([]);

    const trk = v.trackingId ? `${v.trackingId} · ` : '';
    const label = v.tripleRiding
      ? `${trk}${v.id} ${v.type} · ${v.riderCount} Riders · TRIPLE RIDING`
      : `${trk}${v.id} ${v.type} · ${v.riderCount} Rider${v.riderCount === 1 ? '' : 's'} (${Math.round(v.confidence)}%)`;
    drawRoundedLabel(ctx, label, rect.x, rect.y + rect.h + 22, color);

    if (v.plate?.bbox && v.plate.recognized) {
      const pRect = toPixelRect(v.plate.bbox, w, h);
      if (pRect.w >= 6 && pRect.h >= 6) {
        ctx.strokeStyle = '#0284C7';
        ctx.lineWidth = 2;
        ctx.strokeRect(pRect.x, pRect.y, pRect.w, pRect.h);
        drawRoundedLabel(ctx, `PLATE ${v.plate.plateNumber}`, pRect.x, pRect.y, '#0369A1');
      }
    }
  });

  // Draw rider and helmet boxes
  result.riders.forEach((r) => {
    const color =
      r.helmetStatus === 'helmet'
        ? '#16A34A'
        : r.helmetStatus === 'no_helmet'
          ? '#DC2626'
          : '#D97706';

    const statusText =
      r.helmetStatus === 'helmet'
        ? 'Helmet'
        : r.helmetStatus === 'no_helmet'
          ? 'No Helmet'
          : 'Uncertain';

    const riderRect = toPixelRect(r.bbox, w, h);
    if (riderRect.w >= 6 && riderRect.h >= 6) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(riderRect.x, riderRect.y, riderRect.w, riderRect.h);

      const vehTag = r.vehicleId ? ` · ${r.vehicleId}` : '';
      const roleTag = r.role === 'passenger' ? 'Passenger' : 'Rider';
      drawRoundedLabel(
        ctx,
        `${r.id} ${roleTag}${vehTag} · ${statusText} ${Math.round(r.confidence)}%`,
        riderRect.x,
        riderRect.y,
        color
      );
    }

    if (r.helmetBbox) {
      const hRect = toPixelRect(r.helmetBbox, w, h);
      if (hRect.w >= 6 && hRect.h >= 6) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.fillStyle =
          r.helmetStatus === 'helmet'
            ? 'rgba(22, 163, 74, 0.14)'
            : r.helmetStatus === 'no_helmet'
              ? 'rgba(220, 38, 38, 0.16)'
              : 'rgba(217, 119, 6, 0.16)';
        ctx.fillRect(hRect.x, hRect.y, hRect.w, hRect.h);
        ctx.strokeRect(hRect.x, hRect.y, hRect.w, hRect.h);
      }
    }
  });
}
