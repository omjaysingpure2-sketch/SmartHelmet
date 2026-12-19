import { useState } from 'react';
import { Bell, Check, Trash2 } from 'lucide-react';
import { I18N } from '../lib/i18n';
import type { AppLanguage, NotificationRecord } from '../types/detection';

interface Props {
  notifications: NotificationRecord[];
  language?: AppLanguage;
  onMarkRead: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}

export function NotificationsPage({ notifications, language = 'en', onMarkRead, onDelete, onClearAll }: Props) {
  const nDict = I18N[language || 'en'].notifications;
  const [permState, setPermState] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const requestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    const res = await Notification.requestPermission();
    setPermState(res);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {nDict.title}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {nDict.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permState !== 'unsupported' && permState !== 'granted' && (
            <button
              type="button"
              onClick={requestBrowserNotifications}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5" />
              {nDict.enableAlerts}
            </button>
          )}
          {notifications.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-red-700 rounded-lg hover:bg-red-50 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {nDict.clearAll}
            </button>
          )}
        </div>
      </div>

      {permState === 'granted' && (
        <p className="text-xs text-emerald-700">
          Browser notifications are enabled for no-helmet and triple-riding safety alerts.
        </p>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {notifications.length === 0 ? (
          <div className="p-10 text-center space-y-1">
            <p className="text-sm font-semibold text-slate-900">{nDict.empty}</p>
            <p className="text-xs text-slate-500">
              {nDict.subtitle}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {notifications.map((n) => (
              <li
                key={n.id}
                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  n.read ? 'bg-white' : 'bg-slate-50/80'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-xs font-semibold ${
                        n.severity === 'safe'
                          ? 'text-emerald-700'
                          : n.severity === 'warning'
                            ? 'text-red-700'
                            : n.severity === 'uncertain'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                      }`}
                    >
                      {n.severity.toUpperCase()}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-sm font-semibold text-slate-900">{n.title}</span>
                    {!n.read && (
                      <span className="text-xs font-medium text-slate-500">{nDict.unread}</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600">{n.message}</p>
                  <p className="text-xs font-mono text-slate-400 tabular-nums">
                    {new Date(n.timestampIso).toLocaleString()}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => onMarkRead(n.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                    >
                      <Check className="w-3 h-3" />
                      {nDict.markRead}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDelete(n.id)}
                    title="Delete notification"
                    className="p-1.5 rounded-md border border-slate-200 text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
