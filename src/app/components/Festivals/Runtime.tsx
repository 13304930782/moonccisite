import { useI18n } from '../../i18n';
import {Component, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ComponentType, type ReactNode} from 'react';
import {finishHomeTheme,takeHomeFestival} from './homeStartup';
import {api} from '../../lib/api';
import type {SlotName} from './Entry';
import {installTheme,environment,type FestivalEnvironment,type ThemeEffects} from './lifecycle';
type Active = {id:string; label:string; windowLabel:string; level:string; options:Record<string,boolean>};
type Theme = ComponentType<{name:string; options:Record<string,boolean>; environment:FestivalEnvironment}>;
const modules: Record<string, () => Promise<{default:Theme;theme:ThemeEffects}>> = {halloween: () => import('../Halloween/Decorations'), christmas: () => import('../Christmas/Decorations')};
const previewKey = 'mooncci-festival-preview';
const useClientLayoutEffect = typeof window === 'undefined' || !window.document ? useEffect : useLayoutEffect;
const listeners = new Set<() => void>();
const empty = {active:null as Active|null, Theme:null as Theme|null, off:false, preview:false, effects:null as ThemeEffects|null};
let state = empty;
const subscribe = (fn: () => void) => { listeners.add(fn); return () => {listeners.delete(fn);}; };
function publish(next: typeof state) { state = next; listeners.forEach(fn => fn()); }
function preference(id:string) { return `mooncci-${id}`; }
const preferences = new Map<string,boolean>();
function readOff(id:string) { if (preferences.has(id)) return preferences.get(id)!; try {return localStorage.getItem(preference(id)) === 'off';} catch {return false;} }
function clearPreview() { try {sessionStorage.removeItem(previewKey);} catch {} window.dispatchEvent(new Event('mooncci:festival-preview')); }
class SafeTheme extends Component<{children:ReactNode},{failed:boolean}> {
  state = {failed:false};
  static getDerivedStateFromError() {return {failed:true};}
  render() {return this.state.failed ? null : this.props.children;}
}
function start() {
  let interior: boolean | undefined, previewRequested = false, homeOnly = false;
  let closed = false, generation = 0, timer: ReturnType<typeof setTimeout>, controller: AbortController;
  const refresh = async () => {
    const version = ++generation;
    clearTimeout(timer); controller?.abort(); controller = new AbortController();
    if (document.hidden) return;
    let preview: {festivalId:string; at:string; expiresAt:number}|null = null;
    if (!interior) try {preview = JSON.parse(sessionStorage.getItem(previewKey) || 'null');} catch {}
    if (preview && (!Number.isFinite(preview.expiresAt) || preview.expiresAt <= Date.now())) {try {sessionStorage.removeItem(previewKey);} catch {} preview = null;}
    previewRequested = !!preview;
    let delay = 60000;
    const requestedAt = performance.now();
    try {
      const pending = takeHomeFestival();
      const result = await ((!preview && !interior && pending) || api(preview ? '/settings/festivals/preview' : '/settings/festivals/active', {
        method:preview ? 'POST' : 'GET', readOnly:true, cache:'no-store', signal:controller.signal,
        ...(preview ? {body:JSON.stringify({festivalId:preview.festivalId,at:preview.at})} : {}),
      }));
      if (closed || version !== generation) return;
      homeOnly = !!result.active && !result.active.options.interior;
      const active:Active|null = interior && homeOnly ? null : result.active;
      delay = preview ? Math.min(60000,preview.expiresAt-Date.now()) : Math.min(60000,Date.parse(result.nextCheckAt)-Date.parse(result.serverTime));
      const off = active ? readOff(active.id) : false;
      let Theme:Theme|null = null, effects:ThemeEffects|null = null;
      if (active && modules[active.id] && !off) {
        // Remove the previous theme before waiting for a different module.
        if (state.active?.id !== active.id) publish({...empty,preview:!!preview});
        const loaded = await modules[active.id](); Theme = loaded.default; effects = loaded.theme;
      }
      if (!closed && version === generation) publish({active,Theme,off,preview:!!preview,effects});
    } catch {
      if (!closed && version === generation) publish({...empty,preview:!!preview});
    } finally {
      if (!closed && version === generation) finishHomeTheme();
      if (!closed && version === generation && !document.hidden) timer = setTimeout(refresh,Number.isFinite(delay) ? Math.max(100,delay-(performance.now()-requestedAt)) : 60000);
    }
  };
  const visible = () => {
    if (document.hidden) clearTimeout(timer);
    else void refresh();
  };
  const storage = (event:StorageEvent) => {if (!event.key || event.key === preference(state.active?.id || '')) {preferences.clear();void refresh();}};
  const events = ['online','site-settings-updated','mooncci:festivals-updated','mooncci:festival-preview'];
  events.forEach(event => window.addEventListener(event,refresh));
  window.addEventListener('storage',storage); document.addEventListener('visibilitychange',visible);
  function navigate(next: boolean) {
    if (interior === next) return;
    interior = next;
    // A private preview never follows the visitor away from the homepage.
    let preview = false;
    if (!next) try {preview = !!sessionStorage.getItem(previewKey);} catch {}
    if (generation && !preview && !previewRequested && !state.preview && !homeOnly &&
        (!state.active || state.active.options.interior)) return;
    publish(empty);
    void refresh();
  }
  function stop() {finishHomeTheme(); closed = true;generation++;clearTimeout(timer);controller?.abort();events.forEach(event => window.removeEventListener(event,refresh));window.removeEventListener('storage',storage);document.removeEventListener('visibilitychange',visible);publish(empty);}
  return {navigate, stop};
}
import './controls.css';
let greeted = '';
function rememberGreeting(period: string) {
  greeted = period;
  try { localStorage.setItem('mooncci-christmas-greeting',period); } catch {}
}
function ChristmasCard({period, preview, disable}: {period:string; preview:boolean; disable:()=>void}) {
  const {t, locale} = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const card = ref.current!;
    if (preview || !period || greeted === period || !card.closest('.home-v2')) return;
    try { if (localStorage.getItem('mooncci-christmas-greeting') === period) return; } catch {}
    function welcome(event: MouseEvent) {
      const target = event.target;
      if (greeted === period || !event.isTrusted || event.defaultPrevented || !(target instanceof Element) ||
          !target.closest('.home-main') || target.closest('a,button,input,textarea,select,label,form,summary,[role="button"],[contenteditable]') ||
          document.querySelector(':modal') || !window.getSelection()?.isCollapsed) return;
      card.showModal();
      rememberGreeting(period);
      document.removeEventListener('click',welcome);
    }
    document.addEventListener('click',welcome);
    return () => document.removeEventListener('click',welcome);
  },[period,preview]);
  const dates = period.split(' — ').map(day => day && new Date(day+'T00:00:00').toLocaleDateString(locale,{month:locale === 'en' ? 'short' : 'long',day:'numeric'})).join(locale === 'en' ? ' – ' : '至');
  return <>
    <button className="christmas-link" aria-haspopup="dialog" onClick={() => {ref.current?.showModal(); if (!preview && period) rememberGreeting(period);}}>{t('圣诞庆祝')}</button>
    <dialog ref={ref} className="christmas-card" aria-labelledby="christmas-wish">
      <form method="dialog">
        <h2 id="christmas-wish">{t('祝你圣诞快乐！')}</h2>
        {period && <p>{t('圣诞装饰展示时间')}<br/><span>{dates}</span></p>}
        <button>{t('收下祝福')}</button>
        <button type="button" onClick={() => {ref.current?.close(); disable();}}>{t('关闭圣诞庆祝')}</button>
      </form>
    </dialog>
  </>;
}
export default function Slot({name}: {name:SlotName}) {
  const { t } = useI18n();
  const current = useSyncExternalStore(subscribe,() => state,() => empty);
  const owner = name === 'global' || name === 'interior';
  const runtime = useRef<ReturnType<typeof start> | null>(null);
  useClientLayoutEffect(() => {
    if (!owner) return;
    runtime.current = start();
    return () => { runtime.current?.stop(); runtime.current = null; };
  }, [owner]);
  useClientLayoutEffect(() => runtime.current?.navigate(name === 'interior'), [name]);
  const {active,Theme,off,preview,effects} = current;
  useEffect(() => {
    if (!owner || !effects || off) return;
    try {return installTheme(effects,!!active?.options.favicon);} catch {publish(empty);}
  },[owner,effects,off,active?.options.favicon]);
  if (name === 'global' && preview) return <><aside aria-label={t("m_c16c907c20")} className="festival-preview">{t("m_342e5259b2")} {active?.label || t("m_761f2e01e4")} <button type="button" className="quiet-button" onClick={clearPreview}>{t("m_fc3d93776f")}</button></aside>{Theme && active && !off && <SafeTheme key={active.id}><Theme name="global" options={active.options} environment={environment}/></SafeTheme>}</>;
  if (!active) return null;
  const toggle = () => {preferences.set(active.id,!off);try {localStorage.setItem(preference(active.id),off ? 'on' : 'off');} catch {} publish({...current,off:!off});window.dispatchEvent(new Event('mooncci:festivals-updated'));};
  if (name === 'greeting') {
    if (active.id !== 'christmas') return null;
    return off ? <button className="christmas-link" onClick={toggle}>{t('开启圣诞庆祝')}</button>
      : <ChristmasCard period={active.windowLabel} preview={preview} disable={toggle}/>;
  }
  if (name === 'footer' && active.id === 'christmas') return null;
  if (name === 'footer') return <div data-halloween={active.id === 'halloween' ? 'footer' : undefined} className="site-container festival-controls" >
    {active.windowLabel ? t("m_838e89d575", {v0: active.windowLabel.replace(/\d{4}-(\d+)-(\d+)/g,(_,m,d) => `${Number(m)} 月 ${Number(d)} 日`).replace(' — ',t("m_65edbf9f1c"))}) : t("m_705bb7d038", {v0: active.label})} · <button type="button" onClick={toggle}>{off ? t("m_e24f7d2b62") : t("m_a38fbb9e4b")}</button>
  </div>;
  const option = ({logo:'header',lights:'header',hat:'hat',home:'home',page:'pageAccent'} as Partial<Record<SlotName,string>>)[name];
  if (name === 'page' || off || !Theme || (option && !active.options[option])) return null;
  const decoration = <SafeTheme key={active.id+JSON.stringify(active.options)}><Theme name={name} options={active.options} environment={environment}/></SafeTheme>;
  return decoration;
}
