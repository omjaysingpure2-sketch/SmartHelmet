import { useMemo, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
} from '@vis.gl/react-google-maps';
import { MapPin } from 'lucide-react';
import { getLocalizedVerdict } from '../lib/i18n';
import type { AppLanguage, StoredDetectionRecord } from '../types/detection';

interface ViolationMapProps {
  detections: StoredDetectionRecord[];
  language?: AppLanguage;
  heightClass?: string;
}

const DEFAULT_INDIA_CENTER = { lat: 20.5937, lng: 78.9629 };
const DEFAULT_INDIA_ZOOM = 5;

function getPinStyle(record: StoredDetectionRecord): {
  background: string;
  borderColor: string;
  glyphColor: string;
  label: string;
} {
  if (record.overallStatus === 'warning' || record.noHelmetCount > 0 || record.tripleRiding) {
    return {
      background: '#DC2626',
      borderColor: '#991B1B',
      glyphColor: '#FFFFFF',
      label: '!',
    };
  }
  if (record.overallStatus === 'safe') {
    return {
      background: '#16A34A',
      borderColor: '#166534',
      glyphColor: '#FFFFFF',
      label: '✓',
    };
  }
  return {
    background: '#D97706',
    borderColor: '#92400E',
    glyphColor: '#FFFFFF',
    label: '?',
  };
}

function DetectionMarker({
  record,
  language,
  isSelected,
  onSelect,
  onClose,
}: {
  record: StoredDetectionRecord;
  language: AppLanguage;
  isSelected: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const pin = getPinStyle(record);
  const position = {
    lat: record.latitude as number,
    lng: record.longitude as number,
  };

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        onClick={onSelect}
        title={`${record.id} — ${record.vehicleType}`}
      >
        <Pin
          background={pin.background}
          borderColor={pin.borderColor}
          glyphColor={pin.glyphColor}
          scale={1.05}
        >
          {pin.label}
        </Pin>
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={onClose}>
          <div className="space-y-1.5 text-xs text-slate-800 pr-1">
            <div className="font-semibold text-slate-900">
              {getLocalizedVerdict(language, record.overallStatus, record.violationType, record.message)}
            </div>
            <div className="font-mono text-[11px] text-slate-600">
              {record.id} · {new Date(record.timestampIso).toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-700">
              Vehicle: <span className="capitalize font-medium">{record.vehicleType}</span> · Riders:{' '}
              <span className="font-mono font-medium">{record.riderCount}</span> · Conf:{' '}
              <span className="font-mono font-medium">{Number(record.confidence || 0).toFixed(1)}%</span>
            </div>
            {record.plateRecognized && record.plateNumber && (
              <div className="font-mono text-[11px] font-semibold text-sky-700">
                Plate: {record.plateNumber}
              </div>
            )}
            <div className="font-mono text-[10px] text-slate-500">
              {position.lat.toFixed(5)}, {position.lng.toFixed(5)}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

export function ViolationMap({
  detections,
  language = 'en',
  heightClass = 'h-[360px]',
}: ViolationMapProps) {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const mappedRecords = useMemo(() => {
    return detections.filter(
      (d) =>
        typeof d.latitude === 'number' &&
        Number.isFinite(d.latitude) &&
        typeof d.longitude === 'number' &&
        Number.isFinite(d.longitude) &&
        Math.abs(d.latitude) <= 90 &&
        Math.abs(d.longitude) <= 180
    );
  }, [detections]);

  const initialCenter = useMemo(() => {
    if (mappedRecords.length === 0) return DEFAULT_INDIA_CENTER;
    const sumLat = mappedRecords.reduce((s, r) => s + (r.latitude as number), 0);
    const sumLng = mappedRecords.reduce((s, r) => s + (r.longitude as number), 0);
    return {
      lat: sumLat / mappedRecords.length,
      lng: sumLng / mappedRecords.length,
    };
  }, [mappedRecords]);

  if (!apiKey) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center space-y-1.5">
        <MapPin className="w-5 h-5 text-slate-400 mx-auto" />
        <p className="text-sm font-semibold text-slate-800">Interactive Map Unavailable</p>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Configure <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> in your environment
          settings to display GPS-tagged helmet detections on Google Maps.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          {mappedRecords.length > 0
            ? `Showing ${mappedRecords.length} GPS-tagged detection record(s) from saved history.`
            : 'No GPS-tagged detections recorded yet. Enable GPS logging in Settings to plot violation locations.'}
        </span>
        <div className="flex items-center gap-3 text-[11px] font-medium">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" />
            Violation
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
            Safe
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" />
            Uncertain
          </span>
        </div>
      </div>

      <div className={`${heightClass} w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100`}>
        <APIProvider apiKey={apiKey} libraries={['marker']} language={language} region="IN">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            defaultCenter={initialCenter}
            defaultZoom={mappedRecords.length > 0 ? 12 : DEFAULT_INDIA_ZOOM}
            gestureHandling="greedy"
            mapTypeControl={false}
            streetViewControl={false}
            fullscreenControl={true}
            className="w-full h-full"
          >
            {mappedRecords.map((record) => (
              <DetectionMarker
                key={record.id}
                record={record}
                language={language}
                isSelected={selectedId === record.id}
                onSelect={() => setSelectedId(record.id)}
                onClose={() => setSelectedId(null)}
              />
            ))}
          </GoogleMap>
        </APIProvider>
      </div>
    </div>
  );
}
