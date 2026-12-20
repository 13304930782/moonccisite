import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { createPortal } from 'react-dom';
import { reducedMotion } from '../../lib/motionPreference';
import './Christmas.css';

export const theme = { className: 'christmas', styles: '' };

function Olaf() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current!;
    let timer: number;
    function look(e: PointerEvent) {
      if (e.pointerType !== 'mouse' || reducedMotion()) return;
      const box = el.getBoundingClientRect();
      const frame = Math.round(29.5 * (1 + Math.tanh((e.clientX - box.x) / 350)));
      el.style.setProperty('--look', frame * 100 / 59 + '%');
      clearTimeout(timer);
      timer = window.setTimeout(() => el.style.removeProperty('--look'), 750);
    }
    window.addEventListener('pointermove', look);
    return () => { clearTimeout(timer); window.removeEventListener('pointermove', look); };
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
      title={t('点击彩灯下雪')} onClick={toggle} />
    {play && <Golem />}
    {snow && createPortal(<div className="christmas-snow" aria-hidden="true" />, document.body)}
  </>;
}

export default function Decorations({ name }: { name: string }) {
  if (name === 'lights') return <Lights />;
  if (name === 'hat') return <Olaf />;
  if (name === 'home' || name === 'logo') return <span hidden className={`christmas-${name}`} />;
  return null;
}
