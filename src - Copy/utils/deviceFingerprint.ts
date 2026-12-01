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
  const rawFingerprint = [
    ua,
    navigator.language || 'id',
    String(window.screen?.width || 0),
    String(window.screen?.height || 0),
    String(navigator.hardwareConcurrency || 0),
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  ].join('|');

  if (window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(rawFingerprint);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return {
      deviceId: `dev_${hex.slice(0, 32)}`,
      deviceLabel,
    };
  }

  // Fallback deterministic hash if subtle crypto unavailable
  let hash = 2166136261;
  for (let i = 0; i < rawFingerprint.length; i++) {
    hash ^= rawFingerprint.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return {
    deviceId: `dev_${(hash >>> 0).toString(16).padStart(12, '0')}`,
    deviceLabel,
  };
}
