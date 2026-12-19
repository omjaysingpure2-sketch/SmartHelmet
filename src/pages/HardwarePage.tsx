import { useEffect, useState } from 'react';
import { Check, Copy, Cpu, Download, RefreshCw, Save, Wifi, WifiOff } from 'lucide-react';
import { ESP32_ARDUINO_INO } from '../lib/codeArtifacts';
import { I18N } from '../lib/i18n';
import type { AppLanguage, HardwareConfigData, HardwareState, LedCommand } from '../types/detection';

interface Props {
  config: HardwareConfigData;
  hardware: HardwareState | null;
  language?: AppLanguage;
  onSaveConfig: (cfg: HardwareConfigData) => Promise<void>;
  onSendCommand: (state: LedCommand, message: string) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
}

export function HardwarePage({
  config,
  hardware,
  language = 'en',
  onSaveConfig,
  onSendCommand,
  onRefreshStatus,
}: Props) {
  const hw = I18N[language || 'en'].hardware;
  const [deviceName, setDeviceName] = useState(config.deviceName);
  const [deviceIp, setDeviceIp] = useState(config.deviceIp);
  const [mode, setMode] = useState<'http_poll' | 'http_push'>(config.communicationMode);
  const [autoSync, setAutoSync] = useState(config.autoSyncAlerts);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sending, setSending] = useState<LedCommand | null>(null);

  useEffect(() => {
    setDeviceName(config.deviceName);
    setDeviceIp(config.deviceIp);
    setMode(config.communicationMode);
    setAutoSync(config.autoSyncAlerts);
  }, [config]);

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveConfig({
        ...config,
        deviceName: deviceName.trim() || 'ESP32-S3 Safety Beacon',
        deviceIp: deviceIp.trim(),
        communicationMode: mode,
        autoSyncAlerts: autoSync,
      });
      setFeedback('ESP32-S3 configuration saved.');
    } finally {
      setSaving(false);
    }
  };

  const triggerLed = async (cmd: LedCommand, msg: string) => {
    setSending(cmd);
    setFeedback(null);
    try {
      await onSendCommand(cmd, msg);
      setFeedback(`Dispatched ${cmd} command to hardware controller.`);
    } finally {
      setSending(null);
    }
  };

  const copyFirmware = async () => {
    await navigator.clipboard.writeText(ESP32_ARDUINO_INO);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const downloadFirmware = () => {
    const blob = new Blob([ESP32_ARDUINO_INO], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'helmguard_esp32_s3.ino';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {hw.title}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {hw.subtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefreshStatus}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {hw.checkConn}
        </button>
      </div>

      {/* Live Device State + LED Test Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 bg-slate-900 text-white rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-sm font-semibold">
                <Cpu className="w-4 h-4 text-slate-300" />
                {hardware?.deviceName || deviceName}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-mono font-semibold ${
                  hardware?.online ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {hardware?.online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                {hardware?.online ? hw.online : hw.offline}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-700 p-4 bg-slate-800/70">
                <div className="text-xs text-slate-400">Green LED · GPIO 15</div>
                <div className={`text-lg font-bold mt-1 ${hardware?.greenLed ? 'text-emerald-400' : 'text-slate-500'}`}>
                  {hardware?.greenLed ? 'ON (SAFE)' : 'OFF'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-700 p-4 bg-slate-800/70">
                <div className="text-xs text-slate-400">Red LED · GPIO 16</div>
                <div className={`text-lg font-bold mt-1 ${hardware?.redLed ? 'text-red-400' : 'text-slate-500'}`}>
                  {hardware?.redLed ? 'ON (ALERT)' : 'OFF'}
                </div>
              </div>
            </div>

            <div className="text-xs text-slate-400 space-y-1 font-mono">
              <div>Last Command: <span className="text-slate-200">{hardware?.lastCommand || 'UNCERTAIN'}</span></div>
              <div>Buzzer Installed: <span className="text-slate-200">No (LED-Only Design)</span></div>
              {hardware?.rssi !== null && hardware?.rssi !== undefined && (
                <div>Wi-Fi RSSI: <span className="text-slate-200">{hardware.rssi} dBm</span></div>
              )}
              {hardware?.pushDeliveryError && (
                <div className="text-amber-300 font-sans pt-1">
                  Note: {hardware.pushDeliveryError}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2">
            <button
              type="button"
              disabled={sending !== null}
              onClick={() => triggerLed('SAFE', 'Manual test: SAFE RIDING! Helmet Detected.')}
              className="px-2.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Safe (Green)
            </button>
            <button
              type="button"
              disabled={sending !== null}
              onClick={() => triggerLed('WARNING', 'Manual test: WARNING! Helmet Not Detected.')}
              className="px-2.5 py-2 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              Warn (Red)
            </button>
            <button
              type="button"
              disabled={sending !== null}
              onClick={() => triggerLed('UNCERTAIN', 'Manual test: Detection Uncertain (Both OFF).')}
              className="px-2.5 py-2 text-xs font-semibold rounded-lg bg-slate-700 text-white hover:bg-slate-600 disabled:opacity-50"
            >
              Both OFF
            </button>
          </div>
        </div>

        {/* Configuration Form */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Wi-Fi Communication Settings</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Device Name</label>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                ESP32-S3 IP Address (Optional for Push)
              </label>
              <input
                type="text"
                value={deviceIp}
                onChange={(e) => setDeviceIp(e.target.value)}
                placeholder="e.g. 192.168.1.42"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Communication Mode</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'http_poll' | 'http_push')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="http_poll">HTTP Polling (Recommended — GET /api/hardware/command)</option>
                <option value="http_push">HTTP Direct Push (POST http://ESP32_IP/led)</option>
              </select>
            </div>
            <label className="flex items-center gap-2.5 text-sm text-slate-700 pt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSync}
                onChange={(e) => setAutoSync(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-slate-900"
              />
              Auto-send LED signal after each detection
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              {saving ? '…' : hw.save}
            </button>
            {feedback && <span className="text-xs text-emerald-700 font-medium">{feedback}</span>}
          </div>
        </div>
      </div>

      {/* Hardware Photo + Wiring Diagram */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Reference Breadboard Layout (No Buzzer)
          </div>
          <img
            src="/src/assets/images/esp32_hardware_setup_1797684093567.jpg"
            alt="ESP32-S3 wired to green and red LEDs on a breadboard without a buzzer"
            referrerPolicy="no-referrer"
            className="w-full h-64 object-cover"
          />
          <div className="p-4 text-xs text-slate-600 leading-relaxed">
            Power the ESP32-S3 via USB-C. Connect GPIO 15 to the Green LED and GPIO 16 to the Red
            LED using 220 Ω current-limiting resistors tied to common GND.
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Pin-to-Pin Connection Diagram
          </div>
          <div className="p-5 flex-1 flex items-center justify-center bg-slate-50">
            <svg viewBox="0 0 460 220" className="w-full max-w-md h-auto" role="img" aria-label="ESP32-S3 wiring diagram for Green and Red LEDs">
              <rect x="20" y="30" width="150" height="160" rx="10" fill="#0F172A" />
              <text x="95" y="60" textAnchor="middle" fill="#FFFFFF" fontSize="14" fontWeight="700">ESP32-S3</text>
              <text x="95" y="78" textAnchor="middle" fill="#94A3B8" fontSize="10">DevKitC-1 · Wi-Fi</text>
              <text x="155" y="108" textAnchor="end" fill="#86EFAC" fontSize="11" fontFamily="monospace">GPIO 15</text>
              <text x="155" y="140" textAnchor="end" fill="#FCA5A5" fontSize="11" fontFamily="monospace">GPIO 16</text>
              <text x="155" y="172" textAnchor="end" fill="#CBD5E1" fontSize="11" fontFamily="monospace">GND</text>

              {/* Green LED branch */}
              <line x1="170" y1="104" x2="235" y2="104" stroke="#16A34A" strokeWidth="3" />
              <rect x="235" y="96" width="52" height="16" rx="3" fill="#E2E8F0" stroke="#475569" />
              <text x="261" y="108" textAnchor="middle" fontSize="9" fill="#0F172A" fontFamily="monospace">220 Ω</text>
              <line x1="287" y1="104" x2="335" y2="104" stroke="#16A34A" strokeWidth="3" />
              <circle cx="352" cy="104" r="14" fill="#16A34A" />
              <text x="380" y="108" fontSize="11" fill="#0F172A" fontWeight="600">Green LED (Safe)</text>

              {/* Red LED branch */}
              <line x1="170" y1="136" x2="235" y2="136" stroke="#DC2626" strokeWidth="3" />
              <rect x="235" y="128" width="52" height="16" rx="3" fill="#E2E8F0" stroke="#475569" />
              <text x="261" y="140" textAnchor="middle" fontSize="9" fill="#0F172A" fontFamily="monospace">220 Ω</text>
              <line x1="287" y1="136" x2="335" y2="136" stroke="#DC2626" strokeWidth="3" />
              <circle cx="352" cy="136" r="14" fill="#DC2626" />
              <text x="380" y="140" fontSize="11" fill="#0F172A" fontWeight="600">Red LED (Alert)</text>

              {/* GND return */}
              <line x1="170" y1="168" x2="352" y2="168" stroke="#334155" strokeWidth="2.5" />
              <line x1="352" y1="118" x2="352" y2="168" stroke="#334155" strokeWidth="2" strokeDasharray="3 3" />
              <text x="260" y="185" textAnchor="middle" fontSize="10" fill="#475569">Common Ground (Cathodes)</text>
            </svg>
          </div>
        </div>
      </div>

      {/* Complete Arduino IDE Firmware */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Complete ESP32-S3 Arduino IDE Firmware (.ino)
            </h2>
            <p className="text-xs text-slate-500">
              Requires ArduinoJson library and esp32 board package. Auto-reconnects on Wi-Fi drop.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyFirmware}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-800 hover:bg-slate-50"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Code'}
            </button>
            <button
              type="button"
              onClick={downloadFirmware}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Download .ino
            </button>
          </div>
        </div>
        <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto max-h-[420px]">
          {ESP32_ARDUINO_INO}
        </pre>
      </div>
    </div>
  );
}
