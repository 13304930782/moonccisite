import { api } from '../../lib/api';
import { getFloatingControl } from '../../lib/floatingPreference';
import { reducedMotion } from '../../lib/motionPreference';
import idle from '../Christmas/olaf-idle.webp';

let initial: ReturnType<typeof api> | undefined;

// Start alongside the message catalogs. The festival runtime consumes this same request.
export function prepareHomeFestival() {
  try {
    if (sessionStorage.getItem('mooncci-festival-preview')) return;
  } catch { return; }
  const request = api('/settings/festivals/active', {cache:'no-store',readOnly:true});
  initial = request;
  request.then(({active}) => {
    if (active?.id !== 'christmas' || !active.options.hat || reducedMotion() ||
        getFloatingControl() !== 'ball' || localStorage.getItem('mooncci-christmas') === 'off' ||
        sessionStorage.getItem('mooncci-companion-collapsed') === 'true') return;
    const image = new Image();
    image.src = idle;
    void import('../WeatherCompanion').catch(() => {});
  }).catch(() => {});
  setTimeout(() => { if (initial === request) initial = undefined; }, 5000);
}

export function takeHomeFestival() {
  const request = initial;
  initial = undefined;
  return request;
}
