import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { splitLocalePath } from '../../lib/locale';
import keepsakes from './keepsakes.svg';
import idle from './olaf-idle.webp';
import nose from './olaf-nose.webp';
import dance from './olaf-dance.webp';
import feet from './olaf-feet.webp';
import carrot from './olaf-carrot.webp';
import rebuild from './olaf-rebuild.webp';
import lookAround from './olaf-look.webp';
import wave from './olaf-wave.webp';
import spin from './olaf-spin.webp';
import ice from './olaf-ice.webp';
import shake from './olaf-shake.webp';
import reply from './olaf-throw.webp';
import { reducedMotion } from '../../lib/motionPreference';
import './Christmas.css';

export const theme = { className: 'christmas', styles: '' };

const idleLoop = [idle, nose, idle, dance, idle, feet, idle, carrot, idle, rebuild, idle, nose];
const decoded = new Map<string,Promise<void>>();
function loadStrip(url: string) {
  let ready = decoded.get(url);
  if (!ready) {
    const image = new Image();
    image.src = url;
    ready = image.decode().catch(error => { decoded.delete(url); throw error; });
    decoded.set(url,ready);
  }
  return ready;
}

function Olaf() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const button = el.closest('button')!;
    let stopped = false;
    let step = 0;
    let nextReady = false;
    let timer: number;
    function prepare(name: string, url: string) {
      loadStrip(url).then(() => {
        if (!stopped) el.style.setProperty(name, 'url("' + url + '")');
      }).catch(() => {}); // Keep the current pose if an optional strip fails.
    }
    function next() {
      const upcoming = idleLoop[(step + 1) % idleLoop.length];
      nextReady = false;
      loadStrip(upcoming).then(() => { nextReady = true; }).catch(() => {
        // Skip an unavailable pose and continue the sequence with the idle strip.
        step = (step + 1) % idleLoop.length;
        nextReady = true;
      });
    }
    function advance(e: AnimationEvent) {
      if (e.animationName !== 'winter-poses' || !nextReady) return;
      step = (step + 1) % idleLoop.length;
      el.style.setProperty('--rest', 'url("' + idleLoop[step] + '")');
      next();
    }
    function motion() {
      el.style.animationPlayState = document.hidden ? 'paused' : '';
      if (document.hidden) return;
      if (reducedMotion()) {
        el.classList.remove('poses-ready');
        return;
      }
      loadStrip(idle).then(() => {
        if (stopped || document.hidden || reducedMotion()) return;
        el.classList.add('poses-ready');
        if (matchMedia('(any-pointer:fine)').matches) prepare('--gaze',lookAround);
        next();
      }).catch(() => {});
    }
    function interact() {
      if (reducedMotion()) return;
      prepare('--wave',wave);
      prepare('--spin',spin);
      prepare('--ice',ice);
    }
    motion();
    document.addEventListener('visibilitychange', motion);
    window.addEventListener('mooncci:motion-change', motion);
    el.addEventListener('animationiteration',advance);
    button.addEventListener('pointerenter',interact);
    button.addEventListener('focus',interact);
    let frame = 0, pointer = 0;
    function look(e: PointerEvent) {
      if (e.pointerType !== 'mouse' || !el.classList.contains('poses-ready')) return;
      if (!el.style.getPropertyValue('--gaze')) return;
      pointer = e.clientX;
      if (!frame) frame = requestAnimationFrame(updateGaze);
    }
    function updateGaze() {
      frame = 0;
      const box = el.getBoundingClientRect();
      const pose = Math.round(29.5 * (1 + Math.tanh((pointer - box.x) / 350)));
      el.style.setProperty('--look', pose * 100 / 59 + '%');
      clearTimeout(timer);
      timer = window.setTimeout(() => el.style.removeProperty('--look'), 750);
    }
    window.addEventListener('pointermove', look);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      el.removeEventListener('animationiteration',advance);
      button.removeEventListener('pointerenter',interact);
      button.removeEventListener('focus',interact);
      window.removeEventListener('pointermove', look);
      document.removeEventListener('visibilitychange', motion);
      window.removeEventListener('mooncci:motion-change', motion);
    };
  }, []);
  return <span ref={ref} className="olaf" aria-hidden="true"
    onAnimationEnd={e => { e.currentTarget.classList.remove(e.animationName); }} />;
}

function Golem() {
  const { t } = useI18n();
  const ref = useRef<HTMLButtonElement>(null);
  const [bare, setBare] = useState(false);
  const home = document.querySelector('.home-hero:has(.christmas-home)');
  useEffect(() => {
    const golem = ref.current!;
    const target = document.querySelector<HTMLElement>('.olaf');
    if (!reducedMotion() && target) {
      for (const [name,strip] of [['--shake',shake],['--reply',reply]]) {
        loadStrip(strip).then(() => target.style.setProperty(name, 'url("' + strip + '")')).catch(() => {});
      }
    }
    const ball = document.createElement('i');
    ball.className = 'winter-ball';
    document.body.append(ball);
    let frame: number;
    const counter = Math.floor(Math.random() * 4);
    function fire(round: number) {
      const reply = round < 0;
      const camera = round === 3;
      const olaf = document.querySelector<HTMLElement>('.olaf');
      if (reducedMotion() || document.hidden) return;
      const start = (reply ? olaf : golem)?.getBoundingClientRect();
      if (!start || start.bottom < 0 || start.top > innerHeight) return;
      const target = camera ? null : reply ? golem : olaf;
      const time = performance.now();
      const x = reply ? start.left + 19 : start.right - 12, y = start.top + (reply ? 44 : 28);
      function fly(now: number) {
        if (reducedMotion()) { ball.style.transform = ''; return; }
        const k = Math.min(1, Math.max(0, now - time) / 760);
        const end = target?.getBoundingClientRect();
        const dx = end ? end.left + end.width / 2 : innerWidth / 2;
        const dy = end ? end.top + end.height * (reply ? .25 : .42) : innerHeight / 2;
        ball.style.transform = `translate(${x+(dx-x)*k}px,${y+(dy-y)*k-300*k*(1-k)}px) scale(${end?1:1/(1-.945*k)})`;
        if (k < 1) frame = requestAnimationFrame(fly);
        else {
          ball.style.transform = '';
          if (camera) {
            ball.classList.add('splat');
            if (olaf && !olaf.closest('button[aria-hidden=true]')) {
              const box = olaf.getBoundingClientRect();
              const helper = document.createElement('b');
              helper.style.setProperty('--x', box.x + box.width / 2 + 'px');
              helper.style.setProperty('--y', box.y + box.height / 2 + 'px');
              ball.append(helper);
            }
          } else if (reply) {
            if (golem.ariaPressed === 'false') {
              setBare(true);
              golem.classList.add('knocked');
            }
          } else if (olaf) {
            olaf.classList.add('shake-snow');
            if (round === counter && golem.ariaPressed === 'false') {
              timers.push(window.setTimeout(() => olaf.classList.add('return-snow'), 930),
                window.setTimeout(fire, 1800, -1));
            }
          }
        }
      }
      frame = requestAnimationFrame(fly);
    }
    // The throwing hand peaks 43% into each 3.6s loop after a 1.5s entrance.
    const timers = [0, 1, 2, 3].map(i => window.setTimeout(fire, 3050 + 3600 * i, i));
    return () => { timers.forEach(clearTimeout); cancelAnimationFrame(frame); ball.remove(); };
  }, []);
  return createPortal(<button type="button" className="snow-golem" aria-label={t('摘戴南瓜头')}
    aria-pressed={bare} ref={ref} onClick={() => setBare(!bare)} />, home || document.body);
}

function useTimedFlag(ms: number) {
  const [on, set] = useState(false);
  useEffect(() => {
    if (!on) return;
    const id = setTimeout(() => set(false), ms);
    return () => clearTimeout(id);
  }, [on, ms]);
  return [on, set] as const;
}

const scenes: Record<string, [string,string]> = {
  updates: ['cocoa','scarf'], 'updates/detail': ['scarf','cookie'],
  projects: ['gift','train'], 'projects/detail': ['train','tree'],
  electricity: ['lantern','tree'], 'node-monitor': ['tree','lantern'],
  about: ['cookie','cocoa'], links: ['cane','cookie'],
  archives: ['books','lantern'], articles: ['books','tree'], article: ['tree','books'],
  series: ['train','books'], 'series/detail': ['books','cocoa'],
  categories: ['stocking','gift'], category: ['gift','stocking'],
  tags: ['cane','stocking'], tag: ['stocking','cane'], search: ['lantern','books'],
  rss: ['bell','letter'], 'mail-setup': ['letter','stocking'], subscription: ['letter','bell'],
  'early-access': ['gift','bell'], diagnostics: ['lantern','star'],
};

function Keepsakes({compact = false}: {compact?: boolean}) {
  const {pathname} = splitLocalePath(useLocation().pathname);
  const [,section,detail] = pathname.split('/');
  if (!section) return null;
  const pair = (detail && scenes[section+'/detail']) || (Object.prototype.hasOwnProperty.call(scenes,section) ? scenes[section] : ['star','scarf']);
  if (compact) return <svg aria-hidden="true" className="winter-charm" viewBox="0 0 90 64">
    <use href={keepsakes+'#'+pair[0]} transform="rotate(-7 32 32)"/>
    <use href={keepsakes+'#'+pair[1]} transform="translate(49 23) scale(.62) rotate(8 32 32)"/>
  </svg>;
  if (section === 'article') return null;
  return <div className="winter-margins" aria-hidden="true">
    {pair.map((item,i) => <svg key={item} viewBox="0 0 100 130">
      <use href={keepsakes+'#spark'} x="24" y="27"/>
      <use href={keepsakes+'#spark'} x="83" y="47"/>
      <g fill="#92bbbe"><circle cx="60" cy="15" r="2"/><circle cx="12" cy="76" r="2"/><circle cx="72" cy="122" r="2.4"/></g>
      <path d="M2 106q18-15 43-9 36-7 53 9-47 8-96 0" fill="#a8d1d2" opacity=".55"/>
      <use href={keepsakes+'#'+item} transform={i ? 'translate(18 42) rotate(6 32 54)' : 'translate(18 42) rotate(-6 32 54)'}/>
    </svg>)}
  </div>;
}

function Lights() {
  const { t } = useI18n();
  const taps = useRef<number[]>([]);
  const [snow, setSnow] = useTimedFlag(6000);
  const [play, setPlay] = useTimedFlag(20400);
  function toggle() {
    const now = performance.now();
    taps.current = [...taps.current.filter(at => now - at < 2000), now];
    if (taps.current.length >= 3) {
      taps.current = [];
      setPlay(true);
    }
    setSnow(!snow);
  }
  return <>
    <button className="christmas-lights" type="button" aria-pressed={snow}
      title={t('点击彩灯下雪')} onClick={toggle}><Keepsakes compact /></button>
    {play && <Golem />}
    {snow && createPortal(<div className="christmas-snow" aria-hidden="true" />, document.body)}
  </>;
}

export default function Decorations({ name }: { name: string }) {
  if (name === 'interior') return <Keepsakes />;
  if (name === 'lights') return <Lights />;
  if (name === 'hat') return <Olaf />;
  if (name === 'home' || name === 'logo') return <span hidden className={`christmas-${name}`} />;
  return null;
}
