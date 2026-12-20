import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileText } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getLocalizedVerdict, I18N } from '../lib/i18n';
import { ViolationMap } from '../components/ViolationMap';
import type { AppLanguage, StoredDetectionRecord } from '../types/detection';
import type { AppPage } from './HomePage';

interface Props {
  detections: StoredDetectionRecord[];
  language?: AppLanguage;
  onNavigate: (page: AppPage) => void;
}

type Period = 'daily' | 'weekly' | 'monthly';

function bucketKey(iso: string, period: Period): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Unknown';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  if (period === 'daily') return `${y}-${m}-${d}`;
  if (period === 'monthly') return `${y}-${m}`;
  // ISO-style week start (Monday)
  const copy = new Date(dt);
  const day = copy.getDay();
  const diff = copy.getDate() - day + (day === 0 ? -6 : 1);
  copy.setDate(diff);
  return `Wk ${copy.getFullYear()}-${String(copy.getMonth() + 1).padStart(2, '0')}-${String(copy.getDate()).padStart(2, '0')}`;
}

export function ReportsPage({ detections, language = 'en', onNavigate }: Props) {
  const t = I18N[language || 'en'];
  const [period, setPeriod] = useState<Period>('daily');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [reportStatus, setReportStatus] = useState<string | null>(null);

  const filteredDetections = useMemo(() => {
    return detections.filter((d) => {
      const dt = new Date(d.timestampIso);
      if (Number.isNaN(dt.getTime())) return false;
      const ymd = dt.toISOString().slice(0, 10);
      if (dateFrom && ymd < dateFrom) return false;
      if (dateTo && ymd > dateTo) return false;
      return true;
    });
  }, [detections, dateFrom, dateTo]);

  const totals = useMemo(() => {
    const totalVehicles = filteredDetections.filter((d) => d.vehicleType && d.vehicleType !== 'none').length;
    const motorcycles = filteredDetections.reduce(
      (s, d) => s + (d.motorcycleCount ?? (d.vehicleType === 'motorcycle' ? 1 : 0)),
      0
    );
    const scooters = filteredDetections.reduce(
      (s, d) => s + (d.scooterCount ?? (d.vehicleType === 'scooter' ? 1 : 0)),
      0
    );
    const totalRiders = filteredDetections.reduce((s, d) => s + (d.riderCount || 0), 0);
    const helmetUsers = filteredDetections.reduce((s, d) => s + (d.helmetCount || 0), 0);
    const nonHelmetUsers = filteredDetections.reduce((s, d) => s + (d.noHelmetCount || 0), 0);
    const uncertain = filteredDetections.reduce((s, d) => s + (d.uncertainCount || 0), 0);
    const tripleRiding = filteredDetections.filter((d) => d.tripleRiding).length;
    const combinedViolations = filteredDetections.filter((d) => d.tripleRiding && d.noHelmetCount > 0).length;
    const definite = helmetUsers + nonHelmetUsers;
    const compliancePct = definite > 0 ? Math.round((helmetUsers / definite) * 1000) / 10 : 0;
    return {
      totalVehicles,
      motorcycles,
      scooters,
      totalRiders,
      helmetUsers,
      nonHelmetUsers,
      uncertain,
      tripleRiding,
      combinedViolations,
      compliancePct,
    };
  }, [filteredDetections]);

  const timeSeries = useMemo(() => {
    const map = new Map<
      string,
      { label: string; helmet: number; noHelmet: number; uncertain: number; triple: number; compliance: number }
    >();
    filteredDetections.forEach((d) => {
      const k = bucketKey(d.timestampIso, period);
      const cur = map.get(k) || { label: k, helmet: 0, noHelmet: 0, uncertain: 0, triple: 0, compliance: 0 };
      cur.helmet += d.helmetCount || 0;
      cur.noHelmet += d.noHelmetCount || 0;
      cur.uncertain += d.uncertainCount || 0;
      if (d.tripleRiding) cur.triple += 1;
      map.set(k, cur);
    });
    return Array.from(map.values())
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((item) => {
        const def = item.helmet + item.noHelmet;
        return {
          ...item,
          compliance: def > 0 ? Math.round((item.helmet / def) * 1000) / 10 : 0,
        };
      });
  }, [filteredDetections, period]);

  const distributionData = useMemo(
    () =>
      [
        { name: 'Helmet On', value: totals.helmetUsers, color: '#16A34A' },
        { name: 'No Helmet', value: totals.nonHelmetUsers, color: '#DC2626' },
        { name: 'Uncertain', value: totals.uncertain, color: '#D97706' },
      ].filter((x) => x.value > 0),
    [totals]
  );

  const exportCsv = () => {
    const headers = [
      'Detection ID',
      'Timestamp',
      'Source',
      'Vehicle Type',
      'Number Plate',
      'Track ID',
      'Rider Count',
      'Helmet Count',
      'No Helmet Count',
      'Uncertain Count',
      'Pedestrians Safe',
      'Triple Riding',
      'Overall Status',
      'Violation Type',
      'Confidence (%)',
      'Review Status',
      'Review Note',
      'LED Command',
      'GPS Location',
      'Message',
    ];
    const escape = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = filteredDetections.map((d) =>
      [
        d.id,
        d.timestampIso,
        d.source,
        d.vehicleType,
        d.plateRecognized && d.plateNumber ? d.plateNumber : 'Number Plate Not Recognized',
        d.trackingId || '',
        d.riderCount,
        d.helmetCount,
        d.noHelmetCount,
        d.uncertainCount,
        d.pedestriansIgnored || 0,
        d.tripleRiding ? 'Yes' : 'No',
        d.overallStatus,
        d.violationType,
        d.confidence,
        d.reviewStatus || (d.overallStatus === 'warning' ? 'pending' : 'verified'),
        d.reviewNote || '',
        d.ledCommand,
        d.locationStatus || 'Location unavailable',
        getLocalizedVerdict(language, d.overallStatus, d.violationType, d.message),
      ]
        .map(escape)
        .join(',')
    );
    // Prepend UTF-8 BOM so Excel renders Hindi/Marathi Devanagari Unicode cleanly
    const csv = `\uFEFF${[headers.join(','), ...rows].join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `helmguard-safety-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setReportStatus(`CSV report generated with ${filteredDetections.length} record(s).`);
  };

  const exportPdf = () => {
    try {
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const generatedAt = new Date().toLocaleString();
      const rangeLabel =
        dateFrom || dateTo
          ? `${dateFrom || 'Start'} to ${dateTo || 'Present'}`
          : 'All Saved Dates';

      // Header Banner
      pdf.setFillColor(15, 23, 42);
      pdf.rect(0, 0, pageWidth, 24, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFontSize(15);
      pdf.text('HelmGuard AI — Traffic Monitoring & Violation Report', 14, 11);
      pdf.setFontSize(9);
      pdf.setTextColor(203, 213, 225);
      pdf.text(
        `Generated: ${generatedAt}   |   Period View: ${period.toUpperCase()}   |   Date Range: ${rangeLabel}   |   Records: ${filteredDetections.length}`,
        14,
        18
      );

      // Section 1: Summary KPI Table
      pdf.setTextColor(15, 23, 42);
      pdf.setFontSize(11);
      pdf.text('1. Executive Summary', 14, 32);

      autoTable(pdf, {
        startY: 35,
        head: [[
          'Total Vehicles',
          'Motorcycles',
          'Scooters',
          'Total Riders',
          'Helmet On (Safe)',
          'No Helmet',
          'Uncertain',
          'Triple Riding',
          'Combined',
          'Compliance %',
        ]],
        body: [[
          totals.totalVehicles,
          totals.motorcycles,
          totals.scooters,
          totals.totalRiders,
          totals.helmetUsers,
          totals.nonHelmetUsers,
          totals.uncertain,
          totals.tripleRiding,
          totals.combinedViolations,
          `${totals.compliancePct}%`,
        ]],
        styles: { fontSize: 8, halign: 'center', cellPadding: 2.5 },
        headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
        margin: { left: 14, right: 14 },
      });

      const afterSummaryY = (pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 55;

      // Section 2: Period Breakdown
      let nextY = afterSummaryY + 8;
      if (timeSeries.length > 0) {
        pdf.setFontSize(11);
        pdf.setTextColor(15, 23, 42);
        pdf.text(`2. ${period.charAt(0).toUpperCase() + period.slice(1)} Traffic Breakdown`, 14, nextY);

        autoTable(pdf, {
          startY: nextY + 3,
          head: [['Period', 'Helmet On (Safe)', 'No Helmet Violations', 'Uncertain', 'Triple Riding', 'Compliance %']],
          body: timeSeries.map((row) => [
            row.label,
            row.helmet,
            row.noHelmet,
            row.uncertain,
            row.triple,
            `${row.compliance}%`,
          ]),
          styles: { fontSize: 8, halign: 'center', cellPadding: 2 },
          headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255] },
          margin: { left: 14, right: 14 },
        });
        nextY = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? nextY + 20) + 8;
      }

      // Section 3: Violation Records Only
      const violationRows = filteredDetections.filter(
        (d) => d.overallStatus === 'warning' || d.tripleRiding || d.noHelmetCount > 0
      );
      if (nextY > pageHeight - 40) {
        pdf.addPage();
        nextY = 18;
      }
      pdf.setFontSize(11);
      pdf.setTextColor(153, 27, 27);
      pdf.text(`3. Violation Records (${violationRows.length})`, 14, nextY);

      if (violationRows.length > 0) {
        autoTable(pdf, {
          startY: nextY + 3,
          head: [['Detection ID', 'Date / Time', 'Vehicle', 'Plate', 'Violation Type', 'Riders', 'No Helmet', 'Conf %', 'Review', 'GPS Location']],
          body: violationRows.map((d) => [
            d.id,
            new Date(d.timestampIso).toLocaleString(),
            d.vehicleType || 'unknown',
            d.plateRecognized && d.plateNumber ? d.plateNumber : 'Not Recognized',
            d.tripleRiding && d.noHelmetCount > 0
              ? 'Triple + No Helmet'
              : d.tripleRiding
                ? 'Triple Riding'
                : 'No Helmet',
            d.riderCount,
            d.noHelmetCount,
            `${Number(d.confidence || 0).toFixed(1)}%`,
            d.reviewStatus || 'pending',
            d.locationStatus || 'Unavailable',
          ]),
          styles: { fontSize: 7.5, cellPadding: 2 },
          headStyles: { fillColor: [153, 27, 27], textColor: [255, 255, 255] },
          margin: { left: 14, right: 14 },
        });
        nextY = ((pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? nextY + 20) + 8;
      } else {
        pdf.setFontSize(8.5);
        pdf.setTextColor(71, 85, 105);
        pdf.text('No traffic violations recorded in the selected date range.', 14, nextY + 6);
        nextY += 13;
      }

      // Section 4: Complete Detection Log
      if (nextY > pageHeight - 40) {
        pdf.addPage();
        nextY = 18;
      }
      pdf.setFontSize(11);
      pdf.setTextColor(15, 23, 42);
      pdf.text(`4. All Monitoring Events (${filteredDetections.length})`, 14, nextY);

      autoTable(pdf, {
        startY: nextY + 3,
        head: [['Detection ID', 'Date / Time', 'Source', 'Vehicle', 'Plate', 'Riders', 'Helmet', 'No Helmet', 'Status', 'Conf %', 'GPS']],
        body: filteredDetections.map((d) => [
          d.id,
          new Date(d.timestampIso).toLocaleString(),
          d.source.replace(/_/g, ' '),
          d.vehicleType || 'none',
          d.plateRecognized && d.plateNumber ? d.plateNumber : 'N/R',
          d.riderCount,
          d.helmetCount,
          d.noHelmetCount,
          d.overallStatus,
          `${Number(d.confidence || 0).toFixed(1)}%`,
          d.locationStatus || 'N/A',
        ]),
        styles: { fontSize: 7, cellPadding: 1.8 },
        headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
        margin: { left: 14, right: 14 },
      });

      // Footer & Page Numbers
      const totalPages = pdf.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        pdf.setPage(i);
        pdf.setFontSize(7.5);
        pdf.setTextColor(100, 116, 139);
        pdf.text(
          'HelmGuard AI — Generated from stored detection records (no fabricated entries). Use CSV export for Devanagari Unicode text.',
          14,
          pageHeight - 7
        );
        pdf.text(`Page ${i} of ${totalPages}`, pageWidth - 14, pageHeight - 7, { align: 'right' });
      }

      const fileDate = new Date().toISOString().slice(0, 10);
      pdf.save(`helmguard-traffic-violation-report-${fileDate}.pdf`);
      setReportStatus(
        language !== 'en'
          ? `PDF report exported (${filteredDetections.length} records, ${violationRows.length} violations). Note: PDF uses standard Latin fonts; use CSV export for Hindi/Marathi Devanagari text.`
          : `PDF report exported with ${filteredDetections.length} record(s) and ${violationRows.length} violation(s).`
      );
    } catch (err) {
      setReportStatus(
        `Failed to export PDF: ${err instanceof Error ? err.message : 'Unexpected error.'}`
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {t.reports.title}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {t.reports.subtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filteredDetections.length === 0}
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {t.reports.exportCsv}
          </button>
          <button
            type="button"
            disabled={filteredDetections.length === 0}
            onClick={exportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            {t.reports.exportPdf}
          </button>
        </div>
      </div>

      {/* Period Switcher & Date Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {(['daily', 'weekly', 'monthly'] as Period[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`px-3.5 py-1.5 text-xs font-semibold capitalize rounded-md transition-colors whitespace-nowrap ${
                period === p ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Filter from date"
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800"
          />
          <span>to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Filter to date"
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800"
          />
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="px-2.5 py-1.5 font-semibold text-slate-700 hover:text-slate-900 underline"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {reportStatus && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
          {reportStatus}
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Total Vehicles · Riders</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {totals.totalVehicles}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {totals.motorcycles} motorcycles · {totals.scooters} scooters · {totals.totalRiders} riders
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Safe Riders (Helmet On)</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {totals.helmetUsers}
          </div>
          <div className="text-xs text-emerald-700 mt-1 tabular-nums">
            {totals.compliancePct}% safe riding rate
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Helmet Violations</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {totals.nonHelmetUsers}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {totals.uncertain} uncertain excluded
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Triple & Combined</div>
          <div className="text-3xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {totals.tripleRiding}
          </div>
          <div className="text-xs text-red-700 mt-1 tabular-nums">
            {totals.combinedViolations} combined (no helmet + triple)
          </div>
        </div>
      </div>

      {filteredDetections.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <p className="text-base font-semibold text-slate-900">No analytics data yet</p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Run live camera detections or upload road images/videos to populate daily, weekly, and
            monthly charts and enable CSV/PDF report downloads.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('live')}
            className="inline-flex items-center px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
          >
            Go to Live Detection
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Bar Chart: Detections Over Time */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 capitalize">
              {period} Helmet vs. Non-Helmet Counts
            </h2>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timeSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="helmet" name="Helmet On" fill="#16A34A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="noHelmet" name="No Helmet" fill="#DC2626" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="uncertain" name="Uncertain" fill="#D97706" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Pie Chart: Distribution */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Outcome Share</h2>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={distributionData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={88}
                    paddingAngle={2}
                  >
                    {distributionData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Compliance Trend Line */}
          <div className="lg:col-span-12 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 capitalize">
              {period} Compliance Rate (%)
            </h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={timeSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip />
                  <Line
                    type="monotone"
                    dataKey="compliance"
                    name="Compliance %"
                    stroke="#0F172A"
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: '#0F172A' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Google Maps View (Real GPS-tagged Detections Only) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Detection &amp; Violation Location Map
          </h2>
          <span className="text-xs text-slate-500">Google Maps Platform</span>
        </div>
        <ViolationMap detections={filteredDetections} language={language} heightClass="h-[360px]" />
      </div>
    </div>
  );
}
