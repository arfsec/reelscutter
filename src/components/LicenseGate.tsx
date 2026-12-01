import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  FolderArchive,
  Globe,
  KeyRound,
  Lock,
  MessageCircle,
  ShieldCheck,
} from 'lucide-react';
import { ActiveLicenseSession, PublicLicenseInfo } from '../types';
import { getDeviceIdentity } from '../utils/deviceFingerprint';

interface LicenseGateProps {
  onActivated: (token: string, session: ActiveLicenseSession) => void;
  onOpenAdmin: () => void;
  onOpenExportZip: () => void;
}

export default function LicenseGate({
  onActivated,
  onOpenAdmin,
  onOpenExportZip,
}: LicenseGateProps) {
  const [licenseKey, setLicenseKey] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [deviceLabel, setDeviceLabel] = useState('Perangkat Saya');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publicInfo, setPublicInfo] = useState<PublicLicenseInfo>({
    brand: 'ReelsCutter',
    poweredBy: 'limopancer.com',
    mode: 'local',
    portalUrl: 'https://limopancer.com/reels/',
    contactWhatsapp:
      'https://wa.me/6281234567890?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter',
    contactTiktok: 'https://www.tiktok.com/@limopancer',
  });

  useEffect(() => {
    void (async () => {
      const info = await getDeviceIdentity();
      setDeviceId(info.deviceId);
      setDeviceLabel(info.deviceLabel);
    })();

    void (async () => {
      try {
        const resp = await fetch('/api/license/public-info');
        if (resp.ok) {
          const data = (await resp.json()) as Partial<PublicLicenseInfo>;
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
      const resp = await fetch('/api/license/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licenseKey: licenseKey.trim().toUpperCase(),
          deviceId: identity.deviceId,
          deviceLabel: deviceLabel.trim() || identity.deviceLabel,
        }),
      });
      const data = (await resp.json()) as {
        token?: string;
        license?: ActiveLicenseSession;
        error?: string;
      };
      if (!resp.ok || !data.token || !data.license) {
        setError(data.error || 'Kode lisensi tidak valid atau gagal diaktifkan.');
        return;
      }
      onActivated(data.token, data.license);
    } catch {
      setError('Gagal terhubung ke server lisensi. Periksa koneksi Anda.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-[1040px] mx-auto px-6 py-12">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left: License Activation Card */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-between">
          <div>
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
              Masukkan kode lisensi sewa Anda untuk membuka akses penuh pengunduhan dan pemotongan
              video Reels Facebook. Sistem menerapkan aturan <strong>1 User 1 Key</strong>.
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
                    className="w-full pl-10 pr-4 py-2.5 text-sm font-mono tracking-wider uppercase bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="device-label-input"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Nama Perangkat (Terkunci pada 1 Perangkat)
                </label>
                <input
                  id="device-label-input"
                  type="text"
                  maxLength={60}
                  value={deviceLabel}
                  onChange={(e) => setDeviceLabel(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                />
                <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  Mode verifikasi:{' '}
                  {publicInfo.mode === 'remote'
                    ? 'Server Pusat limopancer.com/reels/'
                    : 'Server Lisensi Lokal'}
                </p>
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
                <span>{loading ? 'Memverifikasi Lisensi...' : 'Aktifkan Lisensi & Buka Studio'}</span>
              </button>
            </form>

            {/* Rental Contact Options: WA, TikTok, limopancer.com */}
            <div className="mt-6 p-4 bg-slate-50 border border-slate-200 rounded-xl">
              <p className="text-xs font-semibold text-slate-900">
                Sewa Lisensi Resmi? Hubungi Kami:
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
                  href={publicInfo.portalUrl || 'https://limopancer.com/reels/'}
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

          <div className="mt-6 pt-5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <button
              type="button"
              onClick={onOpenExportZip}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-900 font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <FolderArchive className="w-3.5 h-3.5 text-blue-600" />
              <span>Unduh ZIP Hosting &amp; APK</span>
            </button>
            <button
              type="button"
              onClick={onOpenAdmin}
              className="text-slate-600 hover:text-slate-900 font-medium underline underline-offset-4 cursor-pointer"
            >
              Masuk Panel Admin
            </button>
          </div>
        </div>

        {/* Right: Rental Features & Protection Overview */}
        <div className="lg:col-span-6 bg-slate-900 text-white border border-slate-800 rounded-xl p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-blue-400 text-xs font-semibold">
              <ShieldCheck className="w-4 h-4" />
              <span>Lisensi Resmi · 1 User 1 Key</span>
            </div>
            <h2 className="font-display text-xl font-bold mt-2 text-white">
              Semua Fitur Studio Termasuk dalam Paket Sewa
            </h2>
            <p className="text-xs text-slate-300 mt-2 leading-relaxed">
              Aplikasi berjalan ringan dan cepat secara lokal tanpa biaya tambahan AI/API. Setiap
              kunci lisensi aktif hanya bisa digunakan pada satu perangkat terdaftar.
            </p>

            <div className="mt-6 divide-y divide-slate-800 border-t border-b border-slate-800 text-sm">
              <div className="py-3.5 flex items-start justify-between gap-4">
                <div>
                  <div className="font-semibold text-slate-100">Auto Cut per 15 Menit</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Pecah video panjang otomatis menjadi Part 01, Part 02, hingga Tamat.
                  </div>
                </div>
                <span className="text-xs font-mono text-slate-400 shrink-0">MP4 · H.264</span>
              </div>
              <div className="py-3.5 flex items-start justify-between gap-4">
                <div>
                  <div className="font-semibold text-slate-100">Auto Mute Backsound</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Meredam musik latar agar suara percakapan tetap jelas.
                  </div>
                </div>
                <span className="text-xs font-mono text-slate-400 shrink-0">Vocal Filter</span>
              </div>
              <div className="py-3.5 flex items-start justify-between gap-4">
                <div>
                  <div className="font-semibold text-slate-100">Penanda Part &amp; Watermark</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Label PART otomatis di atas video serta watermark teks/logo hak cipta.
                  </div>
                </div>
                <span className="text-xs font-mono text-slate-400 shrink-0">Hak Cipta</span>
              </div>
              <div className="py-3.5 flex items-start justify-between gap-4">
                <div>
                  <div className="font-semibold text-slate-100">Auto Judul SEO &amp; Upload FB</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Salin judul SEO otomatis dan langsung buka composer Facebook Reels.
                  </div>
                </div>
                <span className="text-xs font-mono text-slate-400 shrink-0">1-Klik</span>
              </div>
            </div>
          </div>

          <p className="mt-6 text-xs text-slate-400">
            Ingin ganti perangkat? Hubungi admin{' '}
            <span className="text-slate-200 font-medium">limopancer.com</span> untuk reset kunci
            perangkat Anda.
          </p>
        </div>
      </div>
    </div>
  );
}
