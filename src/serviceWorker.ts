/**
 * Registers the production offline shell. Development is intentionally left
 * unregistered so Vite HMR and the API proxy are never served from a cache.
 */
export async function registerSW(): Promise<ServiceWorkerRegistration | null> {
  if (!import.meta.env.PROD) return null;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return registration;
  } catch (error) {
    console.warn('[spime] service worker registration failed', error);
    return null;
  }
}
