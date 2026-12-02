const rawConfiguredVideoBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const rawConfiguredLicenseBase = (import.meta.env.VITE_LICENSE_API_URL || '').trim().replace(/\/+$/, '');

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const capNative = (
    window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }
  ).Capacitor?.isNativePlatform?.();
  if (capNative) return true;
  const { protocol, hostname, port } = window.location;
  if (protocol === 'capacitor:' || protocol === 'ionic:') return true;
  return hostname === 'localhost' && !port;
}

export function getConfiguredApiBaseUrl(): string {
  return rawConfiguredVideoBase;
}

export function getConfiguredLicenseBaseUrl(): string {
  if (rawConfiguredLicenseBase) return rawConfiguredLicenseBase;
  if (rawConfiguredVideoBase) return rawConfiguredVideoBase;
  if (isCapacitorNative()) return 'https://limopancer.com/reels/api.php';
  return '';
}

export function hasVideoBackendServer(): boolean {
  if (rawConfiguredVideoBase) return true;
  return !isCapacitorNative();
}

export function apiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path) || path.startsWith('blob:') || path.startsWith('data:')) {
    return path;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return rawConfiguredVideoBase ? `${rawConfiguredVideoBase}${normalized}` : normalized;
}

export function licenseUrl(route: string): string {
  const normalized = route.startsWith('/') ? route : `/${route}`;
  const base = getConfiguredLicenseBaseUrl();
  if (!base) return normalized;
  if (base.toLowerCase().endsWith('.php')) {
    return `${base}?route=${encodeURIComponent(normalized)}`;
  }
  return `${base}${normalized}`;
}

export function isCapacitorWithoutServerUrl(): boolean {
  return false;
}

export async function parseJsonSafe<T>(resp: Response): Promise<T> {
  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    const text = await resp.text().catch(() => '');
    if (text.trim().startsWith('<')) {
      throw new Error(
        `Server mengembalikan halaman HTML (${resp.status}), bukan API JSON. Pastikan URL panel admin https://limopancer.com/reels/api.php dapat diakses.`
      );
    }
    throw new Error(`Respons server tidak valid (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as T;
}
