import { prefetchArticle, articleResourceForUrl } from './articlePreload';
import { preloadPage } from './preloadPage';
import { reducedMotion } from './motionPreference';

function eligible(event: Event) {
  const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]');
  if (!link || link.origin !== location.origin || link.hasAttribute('download') ||
      (link.target && link.target !== '_self') || link.closest('.detail-preview,.article-full-preview,[inert]') ||
      /^\/(?:en\/)?(?:admin|account)(?:\/|$)/.test(location.pathname)) return;
  return link;
}

const hero = '.article-presentation .hero-card';
const thumbnail = 'img.card-cover-image,.home-activity-thumbnail img,.updates-cover img';
const visible = (rect: DOMRect) => rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight;

// Capture the source before Router replaces it. Wait for the destination
// layout, without ever holding navigation or taking control of scrolling.
function fly(source: HTMLImageElement | null, path: string, back?: string) {
  if (!source?.naturalWidth || reducedMotion() || !source.animate) return;
  const from = source.getBoundingClientRect();
  if (!visible(from)) return;
  const copy = new Image();
  copy.alt = '';
  copy.src = source.currentSrc;
  const deadline = performance.now() + 450;
  let animation: Animation | undefined;
  let frame = requestAnimationFrame(find);
  // Router may dispatch a queued scroll event after restoring the destination.
  let startY = 0;
  const onScroll = () => { if (scrollY !== startY) stop(); };
  const stop = () => {
    cancelAnimationFrame(frame);
    animation?.cancel();
    copy.remove();
    window.removeEventListener('scroll', onScroll);
  };
  function find() {
    if (location.pathname !== path || performance.now() > deadline || reducedMotion()) return;
    const target = back
      ? Array.from(document.links).find(a => a.href === back)?.querySelector(thumbnail)
      : document.querySelector('.article-loading-cover,' + hero);
    const to = target?.getBoundingClientRect();
    if (!target || !to || !visible(to)) {
      frame = requestAnimationFrame(find);
      return;
    }
    Object.assign(copy.style, {
      position:'fixed', zIndex:'10', pointerEvents:'none', objectFit:'cover', borderRadius:'12px',
      left:to.x+'px', top:to.y+'px', width:to.width+'px', height:to.height+'px', maxWidth:'none',
      transformOrigin:'top left',
    });
    document.body.append(copy);
    animation = copy.animate([
      {transform:'translate('+(from.x-to.x)+'px,'+(from.y-to.y)+'px) scale('+(from.width/to.width)+','+(from.height/to.height)+')'},
      {transform:'none'},
    ], {duration:260, easing:'cubic-bezier(.2,.75,.25,1)'});
    animation.onfinish = () => {
      window.removeEventListener('scroll', onScroll);
      copy.remove();
      const slot = !back && location.pathname === path && document.querySelector<HTMLElement>('.article-loading-cover');
      if (slot) {
        slot.style.position = 'relative';
        copy.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit';
        slot.append(copy);
      }
    };
    startY = scrollY;
    window.addEventListener('scroll', onScroll, {passive:true});
  }
  return stop;
}

export function listen() {
  let timer: number, cancel: (() => void) | undefined;
  let origin: {list: string; article: string} | undefined;
  const controller = new AbortController();
  const options = {signal:controller.signal, passive:true};
  const clear = () => window.clearTimeout(timer);
  const prepare = (event: Event) => {
    const link = eligible(event);
    const network = (navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}).connection;
    if (!link || network?.saveData || network?.effectiveType?.endsWith('2g')) return;
    const run = () => {
      if (!link.isConnected) return;
      preloadPage(link.pathname);
      prefetchArticle(link.pathname);
    };
    clear();
    if (event.type === 'pointerover') timer = window.setTimeout(run, 100);
    else run();
  };
  document.addEventListener('pointerover', prepare, options);
  document.addEventListener('pointerout', clear, options);
  document.addEventListener('focusin', prepare, options);
  document.addEventListener('touchstart', prepare, options);
  document.addEventListener('click', event => {
    clear();
    const link = eligible(event);
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!articleResourceForUrl(link.pathname)) return;
    cancel?.();
    origin = {list:location.href, article:link.href};
    cancel = fly(link.querySelector(thumbnail), link.pathname);
  }, {...options, capture:true});
  window.addEventListener('popstate', () => {
    cancel?.();
    if (origin?.list === location.href) {
      cancel = fly(document.querySelector(hero+' img'), location.pathname, origin.article);
    }
  }, {...options, capture:true});
  return () => { clear(); cancel?.(); controller.abort(); };
}
