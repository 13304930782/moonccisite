import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
export function RoutePreload() {
  const navigate = useNavigate();
  useEffect(() => {
    let disposed = false, cleanup: (() => void) | undefined;
    void import('../lib/navigationIntent').then(({listen}) => {
      if (!disposed) cleanup = listen();
    }).catch(() => {});
    return () => { disposed = true; cleanup?.(); };
  }, []);
  useEffect(() => {
    const followHash = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.hasAttribute('download') || (link.target && link.target !== '_self') || link.closest('.detail-preview,.article-full-preview') || /^\/(?:admin|account)(?:\/|$)/.test(location.pathname)) return;
      if (link.origin !== location.origin || link.pathname !== location.pathname || link.search !== location.search || !link.href.includes('#')) return;
      // Router-owned entries keep hash navigation compatible with back/scroll/blockers.
      event.preventDefault();
      navigate(link.pathname + link.search + link.hash, { replace: link.hash === location.hash });
    };
    document.addEventListener('click', followHash);
    return () => document.removeEventListener('click', followHash);
  }, [navigate]);
  return null;
}
