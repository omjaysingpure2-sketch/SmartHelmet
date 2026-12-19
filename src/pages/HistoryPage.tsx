import { useMemo, useState } from 'react';
import { Eye, Search, Trash2, X } from 'lucide-react';
import { getLocalizedVerdict, I18N } from '../lib/i18n';
import type { AppLanguage, StoredDetectionRecord } from '../types/detection';

interface Props {
  detections: StoredDetectionRecord[];
  language?: AppLanguage;
  onDelete: (id: string, evidenceUrl?: string) => Promise<void>;
}

type FilterKey = 'all' | 'safe' | 'no_helmet' | 'triple_riding' | 'evidence' | 'uncertain' | 'no_rider';
type SortKey = 'newest' | 'oldest' | 'conf_high' | 'conf_low';

export function HistoryPage({ detections, language = 'en', onDelete }: Props) {
  const t = I18N[language || 'en'];
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sort, setSort] = useState<SortKey>('newest');
  const [previewRecord, setPreviewRecord] = useState<StoredDetectionRecord | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = detections.filter((d) => {
      if (filter === 'safe' && d.overallStatus !== 'safe') return false;
      if (filter === 'no_helmet' && d.noHelmetCount <= 0) return false;
      if (filter === 'triple_riding' && !d.tripleRiding) return false;
      if (filter === 'evidence' && !d.evidenceUrl) return false;
      if (filter === 'uncertain' && d.overallStatus !== 'uncertain') return false;
      if (filter === 'no_rider' && d.overallStatus !== 'no_rider') return false;
      if (q) {
        const hay = `${d.id} ${d.source} ${d.vehicleType} ${d.plateNumber || ''} ${d.trackingId || ''} ${d.locationStatus || ''} ${d.message} ${d.violationType}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });

    return list.sort((a, b) => {
      if (sort === 'newest') return (b.timestampIso || '').localeCompare(a.timestampIso || '');
      if (sort === 'oldest') return (a.timestampIso || '').localeCompare(b.timestampIso || '');
      if (sort === 'conf_high') return (b.confidence || 0) - (a.confidence || 0);
      return (a.confidence || 0) - (b.confidence || 0);
    });
  }, [detections, search, filter, sort]);

  const handleDelete = async (row: StoredDetectionRecord) => {
    setDeletingId(row.id);
    try {
      await onDelete(row.id, row.evidenceUrl);
      if (previewRecord?.id === row.id) setPreviewRecord(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          {t.history.title}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          {t.history.subtitle}
        </p>
      </div>

      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.history.searchPlaceholder}
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="newest">Sort: Newest First</option>
            <option value="oldest">Sort: Oldest First</option>
            <option value="conf_high">Confidence: High to Low</option>
            <option value="conf_low">Confidence: Low to High</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', t.history.allEvents],
              ['safe', t.dashboard.helmetDetected],
              ['no_helmet', t.common.noHelmet],
              ['triple_riding', t.verdicts.tripleRiding],
              ['evidence', t.history.evidenceSaved],
              ['uncertain', t.verdicts.uncertain],
              ['no_rider', t.verdicts.noRider],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                filter === key
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-1">
            <p className="text-sm font-semibold text-slate-900">{t.history.noMatches}</p>
            <p className="text-xs text-slate-500">
              {t.history.subtitle}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">ID</th>
                  <th className="px-4 py-3 font-medium">{t.common.date}</th>
                  <th className="px-4 py-3 font-medium">{t.common.time}</th>
                  <th className="px-4 py-3 font-medium">{t.common.vehicle}</th>
                  <th className="px-4 py-3 font-medium text-right">{t.common.riders}</th>
                  <th className="px-4 py-3 font-medium">{t.common.result}</th>
                  <th className="px-4 py-3 font-medium text-right">{t.common.confidence}</th>
                  <th className="px-4 py-3 font-medium text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((row) => {
                  const dt = new Date(row.timestampIso);
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-xs text-slate-900 whitespace-nowrap">
                        {row.id}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {dt.toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {dt.toLocaleTimeString()}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 capitalize whitespace-nowrap">
                        <div>{row.vehicleType}</div>
                        {row.plateRecognized && row.plateNumber && (
                          <div className="font-mono text-[11px] font-semibold text-sky-700">
                            {row.plateNumber}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-right tabular-nums text-slate-900">
                        {row.riderCount}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold ${
                            row.overallStatus === 'safe'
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
                      <td className="px-4 py-3 font-mono text-xs text-right tabular-nums text-slate-800">
                        {Number(row.confidence || 0).toFixed(1)}%
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewRecord(row)}
                            title="Inspect record & evidence"
                            className="p-1.5 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === row.id}
                            onClick={() => handleDelete(row)}
                            title="Delete record and evidence"
                            className="p-1.5 rounded-md border border-slate-200 text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Evidence Preview Modal */}
      {previewRecord && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setPreviewRecord(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {getLocalizedVerdict(
                    language,
                    previewRecord.overallStatus,
                    previewRecord.violationType,
                    previewRecord.message
                  )}
                </h2>
                <p className="text-xs font-mono text-slate-500 mt-0.5 tabular-nums">
                  {previewRecord.id} · {new Date(previewRecord.timestampIso).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewRecord(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {previewRecord.evidenceUrl ? (
              <img
                src={previewRecord.evidenceUrl}
                alt={`Evidence snapshot for ${previewRecord.id}`}
                className="w-full max-h-[380px] object-contain rounded-lg bg-slate-950 border border-slate-200"
              />
            ) : (
              <div className="p-8 rounded-lg bg-slate-100 text-center text-xs text-slate-600">
                No evidence image was stored for this event.
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Riders</span>
                <span className="font-mono font-semibold text-slate-900">{previewRecord.riderCount}</span>
              </div>
              <div className="border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Helmet / No Helmet</span>
                <span className="font-mono font-semibold text-slate-900">
                  {previewRecord.helmetCount} / {previewRecord.noHelmetCount}
                </span>
              </div>
              <div className="border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Number Plate</span>
                <span className="font-mono font-semibold text-slate-900 truncate block">
                  {previewRecord.plateRecognized && previewRecord.plateNumber
                    ? previewRecord.plateNumber
                    : 'Not Recognized'}
                </span>
              </div>
              <div className="border border-slate-200 rounded-lg p-2.5">
                <span className="text-slate-500 block">Confidence</span>
                <span className="font-mono font-semibold text-slate-900">
                  {Number(previewRecord.confidence || 0).toFixed(1)}%
                </span>
              </div>
            </div>

            {(previewRecord.locationStatus || previewRecord.trackingId) && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1 border-t border-slate-100">
                <span>
                  {previewRecord.trackingId ? `Track ID: ${previewRecord.trackingId}` : ''}
                  {previewRecord.trackingId && previewRecord.locationStatus ? ' · ' : ''}
                  {previewRecord.locationStatus ? `GPS: ${previewRecord.locationStatus}` : ''}
                </span>
                {typeof previewRecord.latitude === 'number' && typeof previewRecord.longitude === 'number' && (
                  <a
                    href={`https://www.google.com/maps?q=${previewRecord.latitude},${previewRecord.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-sky-700 hover:underline"
                  >
                    Open on Map
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
