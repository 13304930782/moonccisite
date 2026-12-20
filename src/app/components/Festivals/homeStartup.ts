import { api } from '../../lib/api';
import { getFloatingControl } from '../../lib/floatingPreference';
import { reducedMotion } from '../../lib/motionPreference';
import idle from '../Christmas/olaf-idle.webp';

// Only the companion waits for the first theme decision. Keep the page interactive.
let release: (() => void) | undefined;
export let homeThemeReady: Promise<void> | undefined;
export function finishHomeTheme() {
  release?.();
  release = undefined;
}

let initial: ReturnType<typeof api> | undefined;

// Start alongside the message catalogs. The festival runtime consumes this same request.
export function prepareHomeFestival() {
  try {
    if (sessionStorage.getItem('mooncci-festival-preview')) return;
  } catch { return; }
  const request = api('/settings/festivals/active', {cache:'no-store',readOnly:true});
  initial = request;
  homeThemeReady = new Promise(resolve => { release = resolve; });
  request.then(({active}) => {
    if (active?.id !== 'christmas' || !active.options.hat || reducedMotion() ||
        getFloatingControl() !== 'ball' || localStorage.getItem('mooncci-christmas') === 'off' ||
        sessionStorage.getItem('mooncci-companion-collapsed') === 'true') return;
    const image = new Image();
    image.src = idle;
    void import('../WeatherCompanion').catch(() => {});
  }).catch(() => {});
  setTimeout(() => { if (initial === request) initial = undefined; finishHomeTheme(); }, 5000);
}

export function takeHomeFestival() {
  const request = initial;
  initial = undefined;
  return request;
}
