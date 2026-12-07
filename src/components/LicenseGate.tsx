import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Cpu,
  ExternalLink,
  Film,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Megaphone,
  MessageCircle,
  Scissors,
  ShieldCheck,
  VolumeX,
} from 'lucide-react';
import { ActiveLicenseSession, PublicLicenseInfo } from '../types';
import { licenseUrl, parseJsonSafe } from '../utils/apiBase';
import { resilientJsonFetch } from '../utils/browserVideoProcessor';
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
        const resp = await resilientJsonFetch(licenseUrl('/api/license/public-info'));
        if (resp.ok) {
          const data = await parseJsonSafe<Partial<PublicLicenseInfo>>(resp);
          setPublicInfo((prev) => ({
            ...prev,
            ...data,
          }));
        }
      } catch {
        // ignore non-fatal public metadata fetch error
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

    setLoading(true);
    try {
      const identity = deviceId ? { deviceId, deviceLabel } : await getDeviceIdentity();
      const resp = await resilientJsonFetch(licenseUrl('/api/license/activate'), {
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
          : 'Gagal terhubung ke server lisensi. Periksa koneksi internet Anda.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-[520px] mx-auto px-4 sm:px-6 py-8 sm:py-12 rc-animate-in">
      {publicInfo.announcement && (
        <div
          role="note"
          className="mb-5 p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3 text-xs text-amber-950 shadow-xs"
        >
          <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
            <Megaphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-amber-950 mb-0.5">Informasi Admin</p>
            <p className="leading-relaxed whitespace-pre-line text-amber-900">
              {publicInfo.announcement}
            </p>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between gap-3 pb-5 mb-5 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Film className="w-5 h-5 text-blue-400" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 truncate">ReelsCutter Studio</p>
              <p className="text-xs text-slate-600 truncate">
                Powered by{' '}
                <a
                  href="https://limopancer.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-700 hover:underline font-semibold"
                >
                  limopancer.com
                </a>
              </p>
            </div>
          </div>
          <span className="shrink-0 px-2.5 py-1 text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 rounded-md">
            Lisensi Resmi
          </span>
        </div>

        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Aktivasi Lisensi Aplikasi
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
          Masukkan kode lisensi sewa Anda untuk membuka studio pemotongan dan unggahan video Reels.
        </p>

        <dl className="mt-5 grid grid-cols-1 sm:grid-cols-2 border border-slate-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-slate-50/70">
          <div className="p-3 space-y-2.5">
            <div className="flex items-center gap-2.5">
              <Scissors className="w-4 h-4 text-blue-600 shrink-0" />
              <dd className="text-xs font-medium text-slate-800">Auto Cut Video Panjang</dd>
            </div>
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
              <dd className="text-xs font-medium text-slate-800">Watermark &amp; Auto SEO</dd>
            </div>
          </div>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center gap-2.5">
              <VolumeX className="w-4 h-4 text-blue-600 shrink-0" />
              <dd className="text-xs font-medium text-slate-800">Auto Mute Backsound</dd>
            </div>
            <div className="flex items-center gap-2.5">
              <Cpu className="w-4 h-4 text-blue-600 shrink-0" />
              <dd className="text-xs font-medium text-slate-800">Jalan di Latar Belakang</dd>
            </div>
          </div>
        </dl>

        <form onSubmit={handleActivate} className="mt-6 space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="license-key-input"
                className="block text-xs font-semibold text-slate-800"
              >
                Kode Lisensi Sewa
              </label>
              <span className="text-[11px] font-medium text-slate-500">
                1 Kode = 1 Perangkat Aktif
              </span>
            </div>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                aria-describedby="license-key-help"
                className="w-full min-h-[46px] pl-10 pr-4 py-3 text-sm font-mono tracking-wider uppercase bg-slate-50 focus:bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
              />
            </div>
            <p id="license-key-help" className="mt-1.5 text-[11px] text-slate-600">
              Terhubung otomatis sebagai <span className="font-semibold text-slate-800">{deviceLabel}</span>.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2.5 rc-animate-in"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[46px] py-3 px-5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold rounded-xl shadow-xs flex items-center justify-center gap-2 cursor-pointer rc-btn-press"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
            <span>{loading ? 'Memverifikasi Lisensi...' : 'Aktifkan Lisensi'}</span>
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-200">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
            <p className="text-xs font-semibold text-slate-900">
              Belum punya lisensi atau butuh bantuan?
            </p>
            <span className="text-[11px] text-slate-600">Hubungi Admin Resmi</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {publicInfo.contactWhatsapp && (
              <a
                href={publicInfo.contactWhatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl inline-flex items-center justify-center gap-1.5 rc-btn-press"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>WhatsApp</span>
              </a>
            )}
            {publicInfo.contactTiktok && (
              <a
                href={publicInfo.contactTiktok}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl inline-flex items-center justify-center gap-1.5 rc-btn-press"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                <span>TikTok</span>
              </a>
            )}
            <a
              href={publicInfo.portalUrl || 'https://limopancer.com'}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3.5 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl inline-flex items-center justify-center gap-1.5 rc-btn-press"
            >
              <Globe className="w-4 h-4 text-blue-600 shrink-0" />
              <span>limopancer.com</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
