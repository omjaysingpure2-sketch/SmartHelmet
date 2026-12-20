import { AlertOctagon, AlertTriangle, CheckCircle2, HelpCircle, MapPin, ShieldCheck, Users } from 'lucide-react';
import { getLocalizedVerdict, I18N } from '../lib/i18n';
import type { AppLanguage, DetectionAnalysisResult } from '../types/detection';

interface Props {
  result: DetectionAnalysisResult;
  language?: AppLanguage;
  compact?: boolean;
}

export function DetectionResultCard({ result, language = 'en', compact = false }: Props) {
  const c = I18N[language || 'en'].common;
  const verdictText = getLocalizedVerdict(
    language,
    result.overallStatus,
    result.violationType,
    result.message
  );

  const statusStyles =
    result.overallStatus === 'safe' || result.overallStatus === 'pedestrian_only'
      ? {
          bg: 'bg-emerald-50 border-emerald-200',
          text: 'text-emerald-900',
          sub: 'text-emerald-700',
          icon:
            result.overallStatus === 'pedestrian_only' ? (
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ),
          label: result.overallStatus === 'pedestrian_only' ? 'PEDESTRIAN · SAFE' : 'SAFE',
        }
      : result.overallStatus === 'warning'
        ? {
            bg: 'bg-red-50 border-red-200',
            text: 'text-red-900',
            sub: 'text-red-700',
            icon: <AlertOctagon className="w-5 h-5 text-red-600 shrink-0" />,
            label: 'WARNING',
          }
        : result.overallStatus === 'uncertain'
          ? {
              bg: 'bg-amber-50 border-amber-200',
              text: 'text-amber-900',
              sub: 'text-amber-800',
              icon: <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />,
              label: 'UNCERTAIN',
            }
          : {
              bg: 'bg-slate-100 border-slate-200',
              text: 'text-slate-900',
              sub: 'text-slate-600',
              icon: <HelpCircle className="w-5 h-5 text-slate-500 shrink-0" />,
              label: 'NO RIDER',
            };

  return (
    <div className="space-y-5">
      {/* Primary Verdict Banner */}
      <div className={`border rounded-xl p-4 sm:p-5 ${statusStyles.bg}`}>
        <div className="flex items-start gap-3">
          <div className="mt-0.5">{statusStyles.icon}</div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium uppercase tracking-wider mb-1">
              <span className={statusStyles.sub}>
                {result.detectionCategory || statusStyles.label}
              </span>
              <span className="text-slate-400" aria-hidden="true">·</span>
              <span className={`${statusStyles.sub} font-mono tabular-nums`}>
                Confidence {result.confidence.toFixed(1)}%
              </span>
              <span className="text-slate-400" aria-hidden="true">·</span>
              <span className={`${statusStyles.sub} font-mono`}>
                ESP32 LED:{' '}
                {result.ledCommand === 'SAFE'
                  ? 'Green ON'
                  : result.ledCommand === 'WARNING'
                    ? 'Red ON'
                    : 'Both OFF'}
              </span>
            </div>
            <p className={`text-base font-semibold leading-snug ${statusStyles.text}`}>
              {verdictText}
            </p>
            <div className={`text-xs mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 ${statusStyles.sub}`}>
              <span>
                <span className="font-semibold">Helmet Status:</span>{' '}
                {result.helmetStatusSummary ||
                  (result.noHelmetCount > 0
                    ? 'No Helmet Detected'
                    : result.helmetCount > 0
                      ? 'Helmet Detected'
                      : result.overallStatus === 'uncertain'
                        ? 'Uncertain'
                        : 'Not Applicable')}
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span>
                <span className="font-semibold">Rider Status:</span>{' '}
                {result.riderStatusSummary ||
                  (result.riderCount > 0
                    ? 'Verified Rider'
                    : result.pedestriansIgnored > 0
                      ? 'Not a Rider'
                      : 'No Rider')}
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span>
                <span className="font-semibold">Detected People:</span>{' '}
                <span className="font-mono tabular-nums">
                  {typeof result.personCount === 'number'
                    ? result.personCount
                    : result.riderCount + result.pedestriansIgnored}
                </span>
              </span>
            </div>
            {result.ridingSummary && (
              <p className={`text-sm mt-1.5 ${statusStyles.sub}`}>{result.ridingSummary}</p>
            )}
            {result.imageQuality && result.imageQuality !== 'sharp' && (
              <p className="text-xs mt-2 font-medium text-amber-800">
                Quality check ({result.imageQuality.replace('_', ' ')}):{' '}
                {result.qualityWarning || 'Frame clarity is reduced; low-confidence headwear is marked Uncertain.'}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Counts & ANPR Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">{c.riders}</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {result.riderCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">{c.helmetOn}</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
            {result.helmetCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">{c.noHelmet}</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-0.5">
            {result.noHelmetCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">{c.pedestrians}</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-700 mt-0.5">
            {result.pedestriansIgnored}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500">{c.plate}</div>
          <div
            className={`text-sm font-bold font-mono mt-1.5 truncate ${
              result.plateRecognized ? 'text-sky-700' : 'text-slate-500'
            }`}
            title={result.plateNumber}
          >
            {result.plateRecognized ? result.plateNumber : c.notRecognized}
          </div>
          {result.plateRecognized && (
            <div className="text-[11px] font-mono text-slate-500 tabular-nums">
              {result.plateConfidence.toFixed(0)}% conf
            </div>
          )}
        </div>
      </div>

      {/* GPS Location Bar (when captured) */}
      {result.gps && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-slate-500" />
            <span className="font-medium">GPS:</span>
            <span className="font-mono tabular-nums">{result.gps.statusMessage}</span>
          </span>
          {result.gps.available && result.gps.latitude !== null && result.gps.longitude !== null && (
            <a
              href={`https://www.google.com/maps?q=${result.gps.latitude},${result.gps.longitude}`}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-sky-700 hover:underline"
            >
              Open on Map
            </a>
          )}
        </div>
      )}

      {!compact && (
        <>
          {/* Vehicles & Triple-Riding Breakdown */}
          {result.vehicles.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Vehicle Tracking, ANPR & Rider Count
                </h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {result.vehicles.length} vehicle{result.vehicles.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">ID / Track</th>
                      <th className="px-4 py-2.5 font-medium">Type</th>
                      <th className="px-4 py-2.5 font-medium">Number Plate</th>
                      <th className="px-4 py-2.5 font-medium text-right">Riders</th>
                      <th className="px-4 py-2.5 font-medium">Riding Rule</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.vehicles.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-900 whitespace-nowrap">
                          {v.trackingId ? `${v.trackingId} (${v.id})` : v.id}
                        </td>
                        <td className="px-4 py-2.5 capitalize text-slate-700">{v.type}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {v.plate?.recognized ? (
                            <span className="text-sky-700 font-semibold">
                              {v.plate.plateNumber} ({v.plate.confidence.toFixed(0)}%)
                            </span>
                          ) : (
                            <span className="text-slate-400">Number Plate Not Recognized</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-900">
                          {v.riderCount}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`text-xs font-medium ${
                              v.tripleRiding
                                ? 'text-red-700'
                                : v.riderCountStatus === 'uncertain'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }`}
                          >
                            {v.ridingLabel}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Individual Rider Helmet Table */}
          {result.riders.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-500" />
                  Actual Two-Wheeler Riders
                </h3>
                <span className="text-xs text-slate-500 font-mono tabular-nums">
                  Threshold {result.confidenceThreshold}%
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Rider ID</th>
                      <th className="px-4 py-2.5 font-medium">Vehicle</th>
                      <th className="px-4 py-2.5 font-medium">Helmet Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Confidence</th>
                      <th className="px-4 py-2.5 font-medium">Observation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.riders.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-900">
                          {r.id}{' '}
                          <span className="font-sans text-[11px] text-slate-500 capitalize">
                            ({r.role || 'rider'})
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600">
                          {r.trackingId || r.vehicleId || 'Close-up'}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`text-xs font-semibold ${
                              r.helmetStatus === 'helmet'
                                ? 'text-emerald-700'
                                : r.helmetStatus === 'no_helmet'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {r.helmetStatus === 'helmet'
                              ? 'Helmet Detected'
                              : r.helmetStatus === 'no_helmet'
                                ? 'No Helmet'
                                : 'Uncertain'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-800">
                          {r.confidence.toFixed(1)}%
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600 max-w-xs">
                          {r.headwearType && (
                            <span className="inline-block mr-1.5 font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                              {r.headwearType.replace(/_/g, ' ')}
                            </span>
                          )}
                          {r.warning || r.reasoning || 'Clear visual confirmation.'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Excluded Pedestrian Activities Table */}
          {result.pedestrians && result.pedestrians.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Excluded Ordinary People (No Traffic Violation)
                </h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {result.pedestrians.length} excluded
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">ID</th>
                      <th className="px-4 py-2.5 font-medium">Activity</th>
                      <th className="px-4 py-2.5 font-medium">Classification</th>
                      <th className="px-4 py-2.5 font-medium text-right">Confidence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.pedestrians.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{p.id}</td>
                        <td className="px-4 py-2.5 capitalize text-slate-700">
                          {p.activity.replace('_', ' ')}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium text-emerald-700">
                          {p.label}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-right tabular-nums text-slate-700">
                          {p.confidence.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      <p className="text-xs text-slate-500">
        Detection ID: <span className="font-mono text-slate-700">{result.detectionId}</span>
        <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
        Scene: <span className="capitalize">{result.sceneQuality.replace('_', ' ')}</span>
        <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
        Detected: <span className="font-mono text-slate-700">{new Date(result.timestampIso).toLocaleString()}</span>
      </p>
    </div>
  );
}
