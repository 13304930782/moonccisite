import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { rememberSiteVisit, type SiteVisit } from '../lib/siteHistory';
const positions = new Map<string, number>();
const PreviousSiteVisit = createContext<SiteVisit | null>(null);
export const usePreviousSiteVisit = () => useContext(PreviousSiteVisit);
export function RoutePosition({ children }: { children?: ReactNode }) {
  const location = useLocation(), navigation = useNavigationType();
  const visits = useRef(new Map<number, SiteVisit>());
  const [previousVisit, setPreviousVisit] = useState<SiteVisit | null>(null);
  useLayoutEffect(() => {
    setPreviousVisit(rememberSiteVisit(visits.current, history.state?.idx, location, navigation));
  }, [location.key, location.pathname, location.search, location.hash, navigation]);
  useLayoutEffect(() => {
    if (location.key !== 'default') delete document.documentElement.dataset.documentHydrating;
    const previous = history.scrollRestoration; history.scrollRestoration = 'manual';
    const languageReplace = navigation === 'REPLACE' && location.state?.mooncciLanguageReplace;
    const target = languageReplace ? Number(location.state?.mooncciLanguageScroll) || 0 : navigation === 'POP' ? positions.get(location.key) || 0 : 0;
    let restoring = (navigation === 'POP' || languageReplace) && target > 0;
    let timer: ReturnType<typeof setTimeout>;
    let anchorObserver: MutationObserver | undefined;
    const restore = () => { if (restoring) window.scrollTo({ top: target, behavior: 'instant' }); };
    const save = () => { if (!restoring) { if (positions.size > 100) positions.delete(positions.keys().next().value!); positions.set(location.key, window.scrollY); } };
    const stop = () => { restoring = false; observer.disconnect(); anchorObserver?.disconnect(); };
    const observer = new ResizeObserver(restore);
    // Body is viewport-height; only the content layer grows when lazy content loads.
    if (restoring) {
      restore();
      observer.observe(document.querySelector('.moon-app-layer') || document.body);
      // Slow public lists can take up to the read timeout. User input always wins.
      timer = setTimeout(stop, 20000);
    } else if (location.hash) {
      let anchor = '';
      try { anchor = decodeURIComponent(location.hash.slice(1)); } catch { /* Invalid fragments must not break navigation. */ }
      const reveal = () => {
        const element = anchor && document.getElementById(anchor);
        if (!element) return false;
        element.scrollIntoView({ block:'start', behavior:'instant' });
        anchorObserver?.disconnect();
        return true;
      };
      if (anchor && !reveal()) {
        anchorObserver = new MutationObserver(reveal);
        anchorObserver.observe(document.body, { childList:true, subtree:true });
        timer = setTimeout(() => anchorObserver?.disconnect(), 5000);
      }
    } else window.scrollTo({ top: 0, behavior: 'instant' });
    window.addEventListener('scroll', save, { passive: true });
    window.addEventListener('pointerdown', stop, { passive:true });
    window.addEventListener('wheel', stop, { passive: true }); window.addEventListener('touchstart', stop, { passive: true }); window.addEventListener('keydown', stop);
    // Scroll events saved this page before the next page's DOM could clamp scrollY.
    return () => { clearTimeout(timer); observer.disconnect(); anchorObserver?.disconnect(); window.removeEventListener('scroll', save); window.removeEventListener('pointerdown', stop); window.removeEventListener('wheel', stop); window.removeEventListener('touchstart', stop); window.removeEventListener('keydown', stop); history.scrollRestoration = previous; };
  }, [location.key, navigation, location.hash]);
  return <PreviousSiteVisit.Provider value={previousVisit}>{children}</PreviousSiteVisit.Provider>;
}
