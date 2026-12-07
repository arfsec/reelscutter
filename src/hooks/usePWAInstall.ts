import { useEffect, useState } from 'react';
import { isCapacitorNative } from '../utils/apiBase';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const isNative = isCapacitorNative();
    let offlineTimer: number | null = null;
    const clearOfflineTimer = () => {
      if (offlineTimer !== null) {
        window.clearTimeout(offlineTimer);
        offlineTimer = null;
      }
    };
    const handleOnline = () => {
      clearOfflineTimer();
      setIsOnline(true);
    };
    const handleOffline = () => {
      // Android WebView often fires transient 'offline' events while backgrounded
      if (isNative && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      clearOfflineTimer();
      offlineTimer = window.setTimeout(() => {
        offlineTimer = null;
        if (
          !navigator.onLine &&
          (!isNative || (typeof document !== 'undefined' && document.visibilityState === 'visible'))
        ) {
          setIsOnline(false);
        }
      }, isNative ? 6000 : 2500);
    };
    const handleForegroundCheck = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (navigator.onLine) {
        clearOfflineTimer();
        setIsOnline(true);
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleForegroundCheck);
    window.addEventListener('pageshow', handleForegroundCheck);
    window.addEventListener('focus', handleForegroundCheck);
    return () => {
      clearOfflineTimer();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleForegroundCheck);
      window.removeEventListener('pageshow', handleForegroundCheck);
      window.removeEventListener('focus', handleForegroundCheck);
    };
  }, []);

  return isOnline;
}
