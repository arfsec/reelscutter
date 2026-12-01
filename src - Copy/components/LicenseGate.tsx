import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Globe,
  KeyRound,
  Lock,
  Megaphone,
  MessageCircle,
} from 'lucide-react';
import { ActiveLicenseSession, PublicLicenseInfo } from '../types';
import { apiUrl, isCapacitorWithoutServerUrl, parseJsonSafe } from '../utils/apiBase';
import { getDeviceIdentity } from '../utils/deviceFingerprint';

interface LicenseGateProps {
  onActivated: (token: string, session: ActiveLicenseSession) => void;
}

export default function LicenseGate({ onActivated }: LicenseGateProps) {
  const [licenseKey, setLicenseKey] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [deviceLabel, setDeviceLabel] = useState('Perangkat Pengguna');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publicInfo, setPublicInfo] = useState<PublicLicenseInfo>({
    brand: 'ReelsCutter',
    poweredBy: 'limopancer.com',
    mode: 'local',
    portalUrl: 'https://limopancer.com',
    contactWhatsapp:
      'https://wa.me/6281234567890?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter',
    contactTiktok: 'https://www.tiktok.com/@limopancer',
    announcement: '',
  });

  useEffect(() => {
    void (async () => {
      const info = await getDeviceIdentity();
      setDeviceId(info.deviceId);
      setDeviceLabel(info.deviceLabel);
    })();

    void (async () => {
      try {
        const resp = await fetch(apiUrl('/api/license/public-info'));
        if (resp.ok) {
          const data = await parseJsonSafe<Partial<PublicLicenseInfo>>(resp);
          setPublicInfo((prev) => ({
            ...prev,
            ...data,
          }));
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!licenseKey.trim()) {
      setError('Masukkan kode lisensi sewa Anda (contoh: RC-XXXX-XXXX-XXXX).');
      return;
    }

    if (isCapacitorWithoutServerUrl()) {
      setError(
        'APK belum terhubung ke URL Server Hosting Anda. Unduh ReelsCutter-New-APK-GitHub.zip dari Panel Admin dan isi URL Server Backend Anda saat membuat APK.'
      );
      return;
    }

    setLoading(true);
    try {
      const identity = deviceId ? { deviceId, deviceLabel } : await getDeviceIdentity();
      const resp = await fetch(apiUrl('/api/license/activate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licenseKey: licenseKey.trim().toUpperCase(),
          deviceId: identity.deviceId,
          deviceLabel: identity.deviceLabel,
        }),
      });
      const data = await parseJsonSafe<{
        token?: string;
        license?: ActiveLicenseSession;
        error?: string;
      }>(resp);
      if (!resp.ok || !data.token || !data.license) {
        setError(data.error || 'Kode lisensi tidak valid atau gagal diaktifkan.');
        return;
      }
      onActivated(data.token, data.license);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Gagal terhubung ke server lisensi. Periksa koneksi internet dan URL server Anda.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-[460px] mx-auto px-6 py-12">
      {publicInfo.announcement && (
        <div className="mb-5 p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3 text-xs text-amber-950">
          <Megaphone className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="leading-relaxed whitespace-pre-line">{publicInfo.announcement}</div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-8">
        <p className="text-xs font-medium text-slate-500 mb-2">
          ReelsCutter · Powered by{' '}
          <a
            href="https://limopancer.com"
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 hover:underline font-semibold"
          >
            limopancer.com
          </a>
        </p>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Aktivasi Lisensi Aplikasi
        </h1>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          Masukkan kode lisensi sewa Anda untuk membuka aplikasi.
        </p>

        <form onSubmit={handleActivate} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="license-key-input"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Kode Lisensi Sewa
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="license-key-input"
                type="text"
                value={licenseKey}
                onChange={(e) => {
                  setLicenseKey(e.target.value.toUpperCase());
                  setError(null);
                }}
                placeholder="RC-XXXX-XXXX-XXXX"
                autoComplete="off"
                className="w-full pl-10 pr-4 py-3 text-sm font-mono tracking-wider uppercase bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 px-5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Lock className="w-4 h-4" />
            <span>{loading ? 'Memverifikasi Lisensi...' : 'Aktifkan Lisensi'}</span>
          </button>
        </form>

        <div className="mt-7 pt-6 border-t border-slate-200">
          <p className="text-xs font-semibold text-slate-900">
            Sewa Lisensi / Hubungi Admin:
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {publicInfo.contactWhatsapp && (
              <a
                href={publicInfo.contactWhatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5 transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp</span>
              </a>
            )}
            {publicInfo.contactTiktok && (
              <a
                href={publicInfo.contactTiktok}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg inline-flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>TikTok</span>
              </a>
            )}
            <a
              href={publicInfo.portalUrl || 'https://limopancer.com'}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              <Globe className="w-3.5 h-3.5 text-blue-600" />
              <span>limopancer.com</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
