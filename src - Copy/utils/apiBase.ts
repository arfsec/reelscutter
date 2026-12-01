const rawConfiguredBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function getConfiguredApiBaseUrl(): string {
  return rawConfiguredBase;
}

export function apiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return rawConfiguredBase ? `${rawConfiguredBase}${normalized}` : normalized;
}

export function isCapacitorWithoutServerUrl(): boolean {
  if (rawConfiguredBase) return false;
  if (typeof window === 'undefined') return false;
  const { protocol, hostname, port } = window.location;
  if (protocol === 'capacitor:' || protocol === 'ionic:') return true;
  // Standard Capacitor Android serves bundled dist at https://localhost or http://localhost without port
  return hostname === 'localhost' && !port;
}

export async function parseJsonSafe<T>(resp: Response): Promise<T> {
  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    const text = await resp.text().catch(() => '');
    if (text.trim().startsWith('<')) {
      throw new Error(
        isCapacitorWithoutServerUrl()
          ? 'APK belum terhubung ke server backend ReelsCutter. Build ulang New APK dengan mengisi URL Server Hosting Anda.'
          : `Server mengembalikan respons HTML (${resp.status}), bukan JSON.`
      );
    }
    throw new Error(`Respons server tidak valid (HTTP ${resp.status}).`);
  }
  return (await resp.json()) as T;
}
