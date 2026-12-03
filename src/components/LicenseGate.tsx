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
        const resp = await fetch(licenseUrl('/api/license/public-info'));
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

    setLoading(true);
    try {
      const identity = deviceId ? { deviceId, deviceLabel } : await getDeviceIdentity();
      const resp = await fetch(licenseUrl('/api/license/activate'), {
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
    <div className="max-w-[500px] mx-auto px-6 py-12 rc-animate-in">
      {publicInfo.announcement && (
        <div className="mb-5 p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3 text-xs text-amber-950 shadow-xs">
          <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <Megaphone className="w-3.5 h-3.5" />
          </div>
          <div className="leading-relaxed whitespace-pre-line">{publicInfo.announcement}</div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-sm rc-card-interactive">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-xs">
            <Film className="w-5 h-5 text-blue-400" />
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-900">ReelsCutter Studio</p>
            <p className="text-[11px] text-slate-500">
              Powered by{' '}
              <a
                href="https://limopancer.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 hover:underline font-semibold"
              >
                limopancer.com
              </a>
            </p>
          </div>
        </div>

        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Aktivasi Lisensi Aplikasi
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
          Masukkan kode lisensi sewa Anda untuk membuka studio pemrosesan video otomatis.
        </p>

        <div className="mt-5 grid grid-cols-2 gap-2 text-[11px] text-slate-700">
          <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-2">
            <Scissors className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>Auto Cut Video Panjang</span>
          </div>
          <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-2">
            <VolumeX className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>Auto Mute Backsound</span>
          </div>
          <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>Watermark &amp; Auto SEO</span>
          </div>
          <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-2">
            <Cpu className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>Jalan di Latar Belakang</span>
          </div>
        </div>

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
                className="w-full pl-10 pr-4 py-3 text-sm font-mono tracking-wider uppercase bg-slate-50 focus:bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2 rc-animate-in">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 px-5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold rounded-xl shadow-xs flex items-center justify-center gap-2 cursor-pointer rc-btn-press"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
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
                className="px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5 rc-btn-press"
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
                className="px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg inline-flex items-center gap-1.5 rc-btn-press"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>TikTok</span>
              </a>
            )}
            <a
              href={publicInfo.portalUrl || 'https://limopancer.com'}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg inline-flex items-center gap-1.5 rc-btn-press"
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
