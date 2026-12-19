import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Camera, Cpu, ImageUp, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { getLocalizedVerdict, I18N } from '../lib/i18n';
import { getDailySafetyTip } from '../lib/safetyEducation';
import type { AppLanguage, HardwareState, StoredDetectionRecord } from '../types/detection';
import type { AppPage } from './HomePage';

interface Props {
  detections: StoredDetectionRecord[];
  hardware: HardwareState | null;
  loading: boolean;
  language?: AppLanguage;
  onNavigate: (page: AppPage) => void;
}

export function DashboardPage({
  detections,
  hardware,
  loading,
  language = 'en',
  onNavigate,
}: Props) {
  const t = I18N[language || 'en'];
  const [range, setRange] = useState<'all' | 'daily' | 'weekly' | 'monthly'>('all');

  const scopedDetections = useMemo(() => {
    if (range === 'all') return detections;
    const now = Date.now();
    const msWindow =
      range === 'daily'
        ? 24 * 60 * 60 * 1000
        : range === 'weekly'
          ? 7 * 24 * 60 * 60 * 1000
          : 30 * 24 * 60 * 60 * 1000;
    return detections.filter((d) => {
      const ts = new Date(d.timestampIso).getTime();
      return !Number.isNaN(ts) && now - ts <= msWindow;
    });
  }, [detections, range]);

  const totalRiders = scopedDetections.reduce((s, d) => s + (d.riderCount || 0), 0);
  const totalPedestrians = scopedDetections.reduce((s, d) => s + (d.pedestriansIgnored || 0), 0);
  const helmetDetected = scopedDetections.reduce((s, d) => s + (d.helmetCount || 0), 0);
  const noHelmetDetected = scopedDetections.reduce((s, d) => s + (d.noHelmetCount || 0), 0);
  const uncertainDetected = scopedDetections.reduce((s, d) => s + (d.uncertainCount || 0), 0);
  const tripleRidingCount = scopedDetections.filter((d) => d.tripleRiding).length;
  const totalViolations = scopedDetections.filter((d) => d.overallStatus === 'warning').length;
  const totalVehicles = scopedDetections.filter((d) => d.vehicleType && d.vehicleType !== 'none').length;
  const motorcycles = scopedDetections.reduce(
    (s, d) => s + (d.motorcycleCount ?? (d.vehicleType === 'motorcycle' ? 1 : 0)),
    0
  );
  const scooters = scopedDetections.reduce(
    (s, d) => s + (d.scooterCount ?? (d.vehicleType === 'scooter' ? 1 : 0)),
    0
  );
  const singleRiding = scopedDetections.reduce(
    (s, d) => s + (d.singleRidingCount ?? (d.riderCount === 1 && d.overallStatus !== 'pedestrian_only' ? 1 : 0)),
    0
  );
  const doubleRiding = scopedDetections.reduce(
    (s, d) => s + (d.doubleRidingCount ?? (d.riderCount === 2 ? 1 : 0)),
    0
  );

  const definiteTotal = helmetDetected + noHelmetDetected;
  const compliancePct = definiteTotal > 0 ? Math.round((helmetDetected / definiteTotal) * 1000) / 10 : 0;

  const chartSeries = useMemo(() => {
    const byDay = new Map<
      string,
      { day: string; helmet: number; noHelmet: number; triple: number; uncertain: number }
    >();
    scopedDetections.forEach((d) => {
      const dt = new Date(d.timestampIso);
      const day = Number.isNaN(dt.getTime()) ? 'Unknown' : dt.toISOString().slice(0, 10);
      const cur = byDay.get(day) || { day, helmet: 0, noHelmet: 0, triple: 0, uncertain: 0 };
      cur.helmet += d.helmetCount || 0;
      cur.noHelmet += d.noHelmetCount || 0;
      if (d.tripleRiding) cur.triple += 1;
      cur.uncertain += d.uncertainCount || 0;
      byDay.set(day, cur);
    });
    return Array.from(byDay.values()).sort((a, b) => a.day.localeCompare(b.day));
  }, [scopedDetections]);

  const latest = scopedDetections[0] || null;
  const recentRows = scopedDetections.slice(0, 8);
  const dailyTip = useMemo(() => getDailySafetyTip(language || 'en'), [language]);

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {t.dashboard.title}
          </h1>
          <p className="text-sm text-slate-600 mt-1">{t.dashboard.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['daily', 'weekly', 'monthly', 'all'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                className={`px-3 py-1.5 text-xs font-semibold capitalize rounded-md transition-colors whitespace-nowrap ${
                  range === key
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.dashboard[key]}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('live')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Camera className="w-4 h-4" />
            {t.nav.live}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('image')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <ImageUp className="w-4 h-4" />
            {t.camera.uploadImage}
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">{t.dashboard.totalVehicles}</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {loading ? '—' : totalVehicles}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {motorcycles} motorcycles · {scooters} scooters · {totalRiders} {t.common.riders}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">{t.dashboard.helmetDetected}</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
            {loading ? '—' : helmetDetected}
          </div>
          <div className="text-xs text-emerald-700 mt-1 tabular-nums">
            {definiteTotal > 0 ? `${compliancePct}% safe riding rate` : t.dashboard.noDetections}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">{t.dashboard.totalViolations}</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-red-700 mt-1.5">
            {loading ? '—' : totalViolations}
          </div>
          <div className="text-xs text-red-700 mt-1 tabular-nums">
            {noHelmetDetected} {t.common.noHelmet} · {tripleRidingCount} triple-riding
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">{t.dashboard.pedestriansSafe}</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {loading ? '—' : totalPedestrians}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {singleRiding} single · {doubleRiding} double · {uncertainDetected} uncertain
          </div>
        </div>
      </section>

      {/* Latest Status & ESP32-S3 Connection Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-500">{t.dashboard.latestVerdict}</div>
            {latest ? (
              <>
                <div className="flex items-center gap-2.5">
                  {latest.overallStatus === 'safe' || latest.overallStatus === 'pedestrian_only' ? (
                    <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                  ) : (
                    <ShieldAlert
                      className={`w-5 h-5 shrink-0 ${
                        latest.overallStatus === 'warning' ? 'text-red-600' : 'text-amber-600'
                      }`}
                    />
                  )}
                  <h2 className="text-lg font-semibold text-slate-900">
                    {getLocalizedVerdict(language, latest.overallStatus, latest.violationType, latest.message)}
                  </h2>
                </div>
                <p className="text-xs text-slate-600 font-mono tabular-nums">
                  {latest.id}
                  {latest.plateRecognized && latest.plateNumber ? ` · ${t.common.plate}: ${latest.plateNumber}` : ''}
                  {latest.trackingId ? ` · Track: ${latest.trackingId}` : ''} · {t.common.confidence}{' '}
                  {Number(latest.confidence || 0).toFixed(1)}% ·{' '}
                  {new Date(latest.timestampIso).toLocaleString()}
                </p>
              </>
            ) : (
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{t.dashboard.noDetections}</h2>
                <p className="text-sm text-slate-600 mt-1">
                  {t.dashboard.subtitle}
                </p>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('live')}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 hover:underline underline-offset-4"
            >
              {t.dashboard.launchLive}
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
            >
              {t.dashboard.viewAnalytics}
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 bg-slate-900 text-white rounded-xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-300 font-medium">
                <Cpu className="w-4 h-4" />
                ESP32-S3 Hardware Indicator
              </div>
              <span
                className={`text-xs font-mono font-semibold ${
                  hardware?.online ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {hardware?.online ? 'Online' : 'Offline / Standby'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="border border-slate-700 rounded-lg p-3 bg-slate-800/60">
                <div className="text-xs text-slate-400">Green LED (GPIO 15)</div>
                <div className={`text-sm font-semibold mt-1 ${hardware?.greenLed ? 'text-emerald-400' : 'text-slate-500'}`}>
                  {hardware?.greenLed ? 'ON · Safe' : 'OFF'}
                </div>
              </div>
              <div className="border border-slate-700 rounded-lg p-3 bg-slate-800/60">
                <div className="text-xs text-slate-400">Red LED (GPIO 16)</div>
                <div className={`text-sm font-semibold mt-1 ${hardware?.redLed ? 'text-red-400' : 'text-slate-500'}`}>
                  {hardware?.redLed ? 'ON · Warning' : 'OFF'}
                </div>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>Buzzer-free visual alert design</span>
            <button
              type="button"
              onClick={() => onNavigate('hardware')}
              className="font-semibold text-white hover:underline underline-offset-4 whitespace-nowrap"
            >
              Configure Board
            </button>
          </div>
        </div>
      </section>

      {/* Daily Road Safety Tip */}
      <section className="bg-emerald-50 border border-emerald-200 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-sm text-emerald-900">
          <Sparkles className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
          <span>
            <span className="font-semibold">{t.dashboard.dailyTip}: </span>
            {dailyTip}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('safety')}
          className="text-xs font-semibold text-emerald-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 self-start sm:self-center"
        >
          {t.nav.safety} →
        </button>
      </section>

      {/* Traffic Safety Chart (real saved detection counts only) */}
      {chartSeries.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">
              {t.dashboard.trends} ({t.dashboard[range]})
            </h2>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {scopedDetections.length}
            </span>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="helmet" name={t.common.helmetOn} fill="#16A34A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="noHelmet" name={t.common.noHelmet} fill="#DC2626" radius={[4, 4, 0, 0]} />
                <Bar dataKey="triple" name={t.verdicts.tripleRiding} fill="#991B1B" radius={[4, 4, 0, 0]} />
                <Bar dataKey="uncertain" name={t.verdicts.uncertain} fill="#D97706" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Recent Detection History Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-900">{t.dashboard.recentHistory}</h2>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-xs font-semibold text-slate-700 hover:text-slate-900 hover:underline underline-offset-2 whitespace-nowrap"
          >
            {t.dashboard.viewAll}
          </button>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-9 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : recentRows.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-900">No saved detections yet</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Every real AI analysis from Live Camera, Image Upload, or Video Analysis is logged
              here automatically when auto-save is enabled.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('live')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors"
            >
              Run First Detection
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Detection ID</th>
                  <th className="px-4 py-3 font-medium">Date & Time</th>
                  <th className="px-4 py-3 font-medium">Plate / Track</th>
                  <th className="px-4 py-3 font-medium text-right">Riders</th>
                  <th className="px-4 py-3 font-medium">Result</th>
                  <th className="px-4 py-3 font-medium text-right">Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">
                      {row.id}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 font-mono tabular-nums whitespace-nowrap">
                      {new Date(row.timestampIso).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono text-slate-700 whitespace-nowrap">
                      {row.plateRecognized && row.plateNumber ? row.plateNumber : row.trackingId || '—'}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-900">
                      {row.riderCount}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`text-xs font-semibold ${
                          row.overallStatus === 'safe' || row.overallStatus === 'pedestrian_only'
                            ? 'text-emerald-700'
                            : row.overallStatus === 'warning'
                              ? 'text-red-700'
                              : row.overallStatus === 'uncertain'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                        }`}
                      >
                        {getLocalizedVerdict(language, row.overallStatus, row.violationType, row.message)}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-800">
                      {Number(row.confidence || 0).toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
