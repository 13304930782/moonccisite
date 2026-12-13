import {splitLocalePath} from '../lib/locale';
import {useNavigationMotion} from '../lib/floatingPreference';
import {useLocale} from '../context/LocaleContext';
import {reducedMotion} from '../lib/motionPreference';
import { LanguageSwitch } from './LanguageSwitch';
import { useI18n } from '../i18n';
import { responsiveImage } from '../lib/responsiveImage';
import {usePublishing} from '../lib/usePublishing';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {Link} from './LocaleLink';
import { FestivalSlot } from './Festivals/Entry';
import { Menu, Search, X } from 'lucide-react';
import navigationIcons from '../../assets/mobile-navigation.svg?no-inline';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from '../context/ThemeContext';
import { useSiteSettings } from '../context/SiteSettingsContext';
import { safeImageSrc } from '../lib/safeUrl';
import { preloadPage } from '../lib/preloadPage';
import {focusableWithin,loopFocus} from '../lib/focusLoop';
import '../../styles/navigation.css';
const roleNames: Record<string, string> = {
  owner: '站长', admin: '管理员', editor: '编辑', teacher: '教师', user: '普通用户',
};

// Use a static Lucide sprite to keep lazy route icons out of the initial bundle.
function MenuIcon({ name }: { name: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24"><use href={navigationIcons + '#' + name} /></svg>;
}

export function Header() {
  const { t } = useI18n();
  const navigationMotion=useNavigationMotion(),{uiLocale}=useLocale();
  const [hidden,setHidden]=useState(false);
  const header = useRef<HTMLElement>(null);
  const menuButton=useRef<HTMLButtonElement>(null),menuPanel=useRef<HTMLDivElement>(null);
  const closeAccount = () => header.current?.querySelectorAll('details[open]').forEach(item => item.removeAttribute('open'));
  const { user, logout, loggingOut, logoutError } = useAuth();
  const publishing=usePublishing();
  const { data: settings } = useSiteSettings();
  const brand = settings?.brand || {};
  const [menu, setMenu] = useState(false),
    [search, setSearch] = useState(false),
    [keyword, setKeyword] = useState('');
  const [scrolled,setScrolled]=useState(false);
  const [mobile,setMobile]=useState(false);
  function closeMenu(){setMenu(false);menuButton.current?.focus({preventScroll:true});}
  function dismissMenu() {
    // Only the contents move. Keep the opaque surface and scroll lock until exit.
    const content = menuPanel.current?.firstElementChild;
    if (!content?.animate || reducedMotion()) return closeMenu();
    const exit = content.animate(
      { transform: 'translateY(-6px)', opacity: 0.65 },
      { duration: 160, fill: 'forwards' },
    );
    exit.onfinish = () => {
      if (content.isConnected) closeMenu();
    };
  }
  useEffect(()=>{
    const media=window.matchMedia('(max-width:1100px)');
    const update=()=>{setMobile(media.matches);if(!media.matches)setMenu(false);};
    update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update);
  },[]);
  useEffect(()=>{
    const closeForReading=(event:Event)=>{if((event as CustomEvent).detail?.open)setMenu(false);};
    window.addEventListener('mooncci:reading-tools-state',closeForReading);
    return()=>window.removeEventListener('mooncci:reading-tools-state',closeForReading);
  },[]);
  useEffect(()=>{
    document.body.classList.toggle('menu-open',menu);
    window.dispatchEvent(new CustomEvent('mooncci:menu-state',{detail:{open:menu}}));
    if(!menu)return;
    const frame=requestAnimationFrame(()=>{if(menuPanel.current)focusableWithin(menuPanel.current)[0]?.focus({preventScroll:true});});
    const keys=(event:KeyboardEvent)=>{
      if(event.defaultPrevented || (event.target as Element).closest('.language-menu'))return;
      if(event.key==='Escape'){event.preventDefault();dismissMenu();}
      else if(header.current)loopFocus(event,header.current);
    };
    window.addEventListener('keydown',keys);
    return()=>{cancelAnimationFrame(frame);window.removeEventListener('keydown',keys);document.body.classList.remove('menu-open');};
  },[menu]);
  useEffect(()=>{
    let previous=window.scrollY;
    const update=()=>{const y=window.scrollY;setScrolled(y>8);if((navigationMotion&1)&&!reducedMotion()&&!menu&&!search&&Math.abs(y-previous)>3){setHidden(y>120&&y>previous);previous=y;}else if(!(navigationMotion&1)||reducedMotion()||menu||search)setHidden(false);};
    update();window.addEventListener('scroll',update,{passive:true});
    return()=>window.removeEventListener('scroll',update);
  },[navigationMotion,menu,search]);
  const navigate = useNavigate(),
    routerLocation = useLocation();
  const location={...routerLocation,pathname:splitLocalePath(routerLocation.pathname).pathname};
  useEffect(() => {
    setMenu(false);
    setSearch(false);
    closeAccount();
  }, [location.pathname, location.search]);
  useEffect(() => {
    function close(e: KeyboardEvent) {
      if (e.key === 'Escape' && !menuPanel.current) {
        closeAccount();
        setSearch(false);
      }
    }
    const outside = (event: PointerEvent) => { if (!(event.target instanceof Element) || !event.target.closest('.nav-disclosure')) closeAccount(); };
    window.addEventListener('keydown', close);
    document.addEventListener('pointerdown', outside);
    return () => { window.removeEventListener('keydown', close); document.removeEventListener('pointerdown', outside); };
  }, []);
  const admin =
    user && ['owner', 'admin', 'editor'].includes(user.role)
      ? '/admin'
      : '/admin/editor-apply';
  const links = [
    ['/articles', t("m_7d5a89f6b1"), 'Newspaper'],
    ['/updates', t("m_b067526e73"), 'Clock3'],
    ['/projects', t("m_37a3a79686"), 'LayoutGrid'],
    ['/electricity', t("m_562a442845"), 'Zap', true],
    ['https://cuegroveapp.com', 'Early Access', 'Box', true],
  ] as const;
  const accountLinks = [
    [admin, user?.role === 'user' ? t("m_6ef4c0ce0a") : t("m_d0d07d1531"), 'LayoutDashboard'],
    ['/account/settings', t("m_c2952a5ffc"), 'UserRound'],
    ['/account/submissions', t("m_aff9ef1e32"), 'FileText'],
  ] as const;
  const visibleAccountLinks = accountLinks.filter(([to]) => publishing || to !== '/account/submissions');

  function submit(e: FormEvent) {
    e.preventDefault();
    if (keyword.trim())
      navigate('/search?q=' + encodeURIComponent(keyword.trim()));
  }
  const accountMenu = (user ? (
              <details className="nav-disclosure">
                <summary>{user.username}</summary>
                <div className="nav-popover">
                  {visibleAccountLinks.map(([to, label]) => <Link key={to} to={to}>{label}</Link>)}
                  <button onClick={() => void logout()} disabled={loggingOut}>
                    {loggingOut ? t("m_0ae60dd37b") : t("m_3ab8cc1593")}
                  </button>
                </div>
              </details>
            ) : (
              <Link to="/login">{t("m_e5533fd283")}</Link>
            ));
  return (
    <header className={`site-header${scrolled?' is-scrolled':''}${hidden?' nav-auto-hidden':''}`} ref={header}>
      <div className="site-container header-inner">
        <Link className="site-brand" to="/" onClick={menu ? closeMenu : undefined}>
          {location.pathname === '/' && <FestivalSlot name="logo" />}
          {safeImageSrc(brand.logo_url) && (
            <img {...responsiveImage(safeImageSrc(brand.logo_url), true)} width={26} height={26} alt="" />
          )}
          <span>mooncci</span>
        </Link>
        <nav className="desktop-nav" aria-label={t("m_9bae680405")}>
          {links.map(([to, label]) => (
            <Link key={to} to={to} className={location.pathname===to||location.pathname.startsWith(to+'/')?'active':''} aria-current={location.pathname===to||location.pathname.startsWith(to+'/')?'page':undefined} onPointerEnter={() => preloadPage(to)} onFocus={() => preloadPage(to)} onTouchStart={() => preloadPage(to)}>
              {(navigationMotion&2)&&uiLocale==='zh-CN'&&to!=='https://cuegroveapp.com'?<span className="nav-roll" aria-label={label}><span className="nav-roll-line" aria-hidden="true">{Array.from(label).map((letter,i)=><span key={i} style={{transitionDelay:`${i*35}ms`}}>{letter}</span>)}</span><span className="nav-roll-line nav-roll-alt" aria-hidden="true">{Array.from(({ '/articles':'Articles','/updates':'Updates','/projects':'Projects','/electricity':'Electricity'} as Record<string,string>)[to]||label).map((letter,i)=><span key={i} style={{transitionDelay:`${i*35}ms`}}>{letter===' '?'\u00a0':letter}</span>)}</span></span>:label}
            </Link>
          ))}
        </nav>
        <div className="header-actions"><div className="header-language"><LanguageSwitch /></div>
          <button
            className="icon-button"
            onClick={() => {setMenu(false);setSearch(!search);}}
            aria-label={mobile?t("m_44ce7ae909"):t("m_a8322456d1")}
            aria-expanded={search}
          >
            <Search />
          </button>
          <div className="header-theme"><ThemeToggle label={mobile?t("m_dde7e3dbce"):undefined}/></div>
          <div className="header-account">
            {accountMenu}
          </div>
          <button
            ref={menuButton}
            className="icon-button mobile-menu-button"
            aria-expanded={menu}
            aria-controls="mobile-navigation"
            aria-label={menu ? t("m_be0d5706c6") : t("m_edb9858183")}
            onClick={() => {if(menu)dismissMenu();else{setSearch(false);setMenu(true);}}}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </div>
      {search && (
        <form className="site-container header-search" onSubmit={submit}>
          <label className="sr-only" htmlFor="header-query">
             {t("m_a8322456d1")} </label>
          <input
            id="header-query"
            autoFocus
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={t("m_eeb50b770d")}
          />
          <button className="quiet-button">{t("m_44ce7ae909")}</button>
        </form>
      )}
      {menu && (
        <div id="mobile-navigation" className="m-panel" ref={menuPanel}>
          <div className="m-content">
            <nav className="mobile-navigation" aria-label={t("m_d4d72cf314")}>
              <h2 className="m-caption">{t("m_c7ed249504")}</h2>
              {links.map(([to, label, icon, secondary]) => {
                const current = to === '/articles'
                  ? /^\/articles?(\/|$)/.test(location.pathname)
                  : location.pathname === to || location.pathname.startsWith(to + '/');
                return (
                  <Link key={to} to={to} className={`m-link${secondary ? ' m-sub' : ''}`}
                    aria-current={current ? 'page' : undefined} onClick={closeMenu}>
                    <MenuIcon name={icon} />{label}
                  </Link>
                );
              })}
            </nav>
            <div className="navigation-language-row">
              <span><MenuIcon name="Globe" />{t("m_3d13868593")}</span>
              <LanguageSwitch />
            </div>
            {user ? (
              <>
                <section className="m-account">
                  <div className="m-account-heading">
                    <h2 className="m-caption">{t("m_c3d92b20c8")}</h2>
                    <div><bdi>{user.username}</bdi><small>{t(roleNames[user.role] || roleNames.user)}</small></div>
                  </div>
                  {visibleAccountLinks.map(([to, label, icon]) => (
                    <Link key={to} className="m-link" to={to} onClick={closeMenu}>
                      <MenuIcon name={icon} />{label}<MenuIcon name="ChevronRight" />
                    </Link>
                  ))}
                </section>
                <div className="m-signout">
                  {logoutError && <p role="alert" className="text-sm text-destructive">{t(logoutError)}</p>}
                  <button className="m-link" onClick={() => void logout()} disabled={loggingOut}>
                    <MenuIcon name="LogOut" />{loggingOut ? t("m_0ae60dd37b") : t("m_3ab8cc1593")}
                  </button>
                </div>
              </>
            ) : (
              <Link className="m-link m-login" to="/login" onClick={closeMenu}>
                <MenuIcon name="LogIn" />{t("m_1e2df9c307")}
              </Link>
            )}
          </div>
        </div>
      )}
      {!menu && logoutError && (
        <p
          className="site-container py-2 text-sm text-destructive"
          role="alert"
        >
          {t(logoutError || '')}
        </p>
      )}
    </header>
  );
}
