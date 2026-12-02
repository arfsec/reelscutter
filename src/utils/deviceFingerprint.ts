const DEVICE_ID_STORAGE_KEY = 'rc_device_id_v1';

export async function getDeviceIdentity(): Promise<{
  deviceId: string;
  deviceLabel: string;
}> {
  const ua = navigator.userAgent || 'Browser';
  let browser = 'Browser';
  if (ua.includes('Edg/')) browser = 'Edge';
  else if (ua.includes('Chrome/')) browser = 'Chrome';
  else if (ua.includes('Firefox/')) browser = 'Firefox';
  else if (ua.includes('Safari/')) browser = 'Safari';

  let os = 'Desktop';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  const deviceLabel = `${browser} · ${os}`;

  try {
    const cached = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (cached && cached.startsWith('dev_') && cached.length >= 12) {
      return { deviceId: cached, deviceLabel };
    }
  } catch {
    // ignore storage restriction
  }

  const w = Number(window.screen?.width || 0);
  const h = Number(window.screen?.height || 0);
  const rawFingerprint = [
    ua,
    navigator.language || 'id',
    String(Math.min(w, h)),
    String(Math.max(w, h)),
    String(navigator.hardwareConcurrency || 0),
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  ].join('|');

  let deviceId = '';
  if (window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(rawFingerprint);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    deviceId = `dev_${hex.slice(0, 32)}`;
  } else {
    let hash = 2166136261;
    for (let i = 0; i < rawFingerprint.length; i++) {
      hash ^= rawFingerprint.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    deviceId = `dev_${(hash >>> 0).toString(16).padStart(12, '0')}`;
  }

  try {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
  } catch {
    // ignore storage restriction
  }

  return { deviceId, deviceLabel };
}
