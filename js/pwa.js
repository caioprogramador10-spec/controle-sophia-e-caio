// Instalação do aplicativo e Service Worker.
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let installEvent = null;
export const canInstall = () => Boolean(installEvent);
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; dispatchEvent(new Event('app:installable')); });
addEventListener('appinstalled', () => { installEvent = null; dispatchEvent(new Event('app:installable')); });
export async function install() {
  if (!installEvent) return false;
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  installEvent = null;
  return outcome === 'accepted';
}
export function registerServiceWorker(onMessage) {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('service-worker.js').catch((e) => console.error('Service Worker:', e));
  navigator.serviceWorker.addEventListener('message', (e) => onMessage(e.data));
}
