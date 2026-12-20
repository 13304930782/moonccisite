import {splitLocalePath} from '../lib/locale';
import { useI18n } from '../i18n';
import { reducedMotion } from '../lib/motionPreference';
import { FestivalSlot } from './Festivals/Entry';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type HTMLAttributes } from 'react';
import { useLocation } from 'react-router-dom';
import { Link } from './LocaleLink';
import { CloudSun, X } from 'lucide-react';
import GrokBall, {
  type GrokBallEngine,
} from '../../vendor/grok-ball/grok-ball.ts';
import { api } from '../lib/api';
import { interactionSpeech, reactionDuration, pageSpeech, idleSpeechKind, publicNewsTitle } from '../lib/companionSpeech';
import { articleAsideStore } from '../lib/articleAside';
import { useLocale } from '../context/LocaleContext';
import { useMoonTheme } from '../context/ThemeContext';
import { WeatherCityPicker } from './WeatherCityPicker';
import { DailyQuestionCard, DailyQuestionResult, useDailyQuestion } from './DailyQuestion';
import {
  loadWeatherLocation,
  saveWeatherLocation,
  type WeatherLocationSource,
  type WeatherLocation,
} from '../lib/weatherLocation';
import {
  createCompanionGesture,
  createCompanionPointer,
  reactionEmotion,
  DOUBLE_TAP_MS,
  type CompanionReaction,
} from '../lib/companionInteraction';
import '../../styles/weather-companion.css';
// Animation IDs are upstream presets; only the small speech captions are site copy.
const ambientMoments = [
  { id: '00', text: '眯一小会儿，马上回来。' },
  { id: '01', text: '醒啦，继续陪你。' },
  { id: '02', text: '没什么事，就是待在你旁边。' },
  { id: '05', text: '一只眼醒了，另一只还在赖床。' },
  { id: '06', text: '困意偷偷跑来了。' },
  { id: '12', text: '有一点点低落，缓一缓就好。' },
  { id: '15', text: '看累了的话，一起歇歇眼睛。' },
  { id: '17', text: '哎呀，差点忘了刚才想说什么。' },
  { id: '18', text: '有时候，发个呆也挺好。' },
  { id: '21', text: '哼，气鼓鼓一下。' },
  { id: '03', text: '咦，你在看什么？' },
  { id: '04', text: '发一会儿呆。' },
  { id: '10', text: '今天也有值得开心的小事。' },
  { id: '11', text: '让我想想……' },
  { id: '13', text: '哦！发现新东西。' },
  { id: '14', text: '被你发现了。' },
  { id: '16', text: '陪你认真看一会儿。' },
  { id: '19', text: '这样就很好。' },
  { id: '20', text: '脑袋里冒出一个问号。' },
];
type Speech =
  | { kind: 'chat'; text: string }
  | { kind: 'status'; text: string }
  | { kind: 'aside'; text: string }
  | { kind: 'question'; id: number; text: string }
  | { kind: 'daily-summary'; text: string }
  | { kind: 'pulse'; title: string; href: string; type: 'post' | 'release' };

function SpeechBubble({ speech, onQuestion, ...props }: { speech: Speech; onQuestion: () => void } & HTMLAttributes<HTMLDivElement>) {
  const { t } = useI18n();
  return (
    <div {...props} className={`companion-bubble companion-bubble--${speech.kind}${props.className ? ` ${props.className}` : ''}`} role="status">
      {speech.kind === 'question' ? <><span className="companion-bubble-question-label">{t('今日一问')}</span><p className="companion-bubble-question-title">{speech.text}</p><button type="button" className="companion-bubble-question-action" onClick={onQuestion}>{t('去回答')}</button></> : speech.kind === 'status' || speech.kind === 'aside' || speech.kind === 'daily-summary' ? <p className="companion-bubble-chat">{speech.text}</p> : speech.kind === 'chat' ? <p className="companion-bubble-chat">{t(speech.text)}</p> : <>
        <span className="companion-bubble-kicker">{t(speech.type === 'post' ? '最近更新：文章' : '最近更新：项目版本')}</span>
        <p className="companion-bubble-title">{speech.title}</p>
        <Link className="companion-bubble-go" to={speech.href}>{t('去看看')}</Link>
      </>}
    </div>
  );
}

type InteractionStats = { date: string; pets: number; hits: number };

type DailyMood = {
  status: 'ready' | 'unavailable' | 'disabled' | 'needs_location';
  date: string;
  city: { name: string; region: string } | null;
  timezone: string;
  weatherSource?: 'amap' | 'open-meteo';
  weather: {
    label: string;
    min: number | null;
    max: number | null;
    dayTemperature?: number | null;
    nightTemperature?: number | null;
  } | null;
  mood: { emotionId: string; name: string; message: string } | null;
  refreshAt: string;
  mode: 'weather' | 'manual';
  overrideEndsAt?: string | null;
  statusLine?: string;
  statusEndsAt?: string;
};

function isPhoneViewport() {
  const ipad = /iPad/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return !ipad && /iPhone|iPod|Android.*Mobile|Windows Phone/i.test(navigator.userAgent) &&
    matchMedia('(max-width: 640px)').matches;
}

export default function WeatherCompanion() {
  const { t, locale } = useI18n();
  const { contentLocale } = useLocale();
  const { theme } = useMoonTheme();
  const daily = useDailyQuestion();
  const routeLocation = useLocation();
  const {pathname}=splitLocalePath(routeLocation.pathname);
  const articleAside = useSyncExternalStore(articleAsideStore.subscribe, articleAsideStore.getSnapshot, () => null);
  const aside = /^\/article\/[^/]+\/?$/.test(pathname) && articleAside?.path === routeLocation.pathname && articleAside.locale === contentLocale ? articleAside.text : '';
  const [phoneViewport, setPhoneViewport] = useState(isPhoneViewport);
  const edgeMode = phoneViewport && /^\/article\/[^/]+/.test(pathname);
  const [edgeVisible, setEdgeVisible] = useState(false);
  const edgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const media = matchMedia('(max-width: 640px)');
    const sync = () => setPhoneViewport(isPhoneViewport());
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  const authPage = ['/login', '/admin-login', '/register', '/forgot-password', '/reset-password', '/complete-registration'].includes(pathname);
  const [inputMood, setInputMood] = useState<'account' | 'password' | null>(null);
  const [ambient, setAmbient] = useState<(typeof ambientMoments)[number] | null>(null);
  const [focusSpeech, setFocusSpeech] = useState('');
  const [ambientSpeech, setAmbientSpeech] = useState('');
  const [reactionSpeech, setReactionSpeech] = useState('');
  const [thankSpeech, setThankSpeech] = useState('');
  const thankTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pageAwareSpeech, setPageAwareSpeech] = useState<Speech | null>(null);
  const visiblePageSpeech = pageAwareSpeech?.kind === 'aside' && pageAwareSpeech.text !== aside || pageAwareSpeech?.kind === 'question' && (!daily.question || daily.question.answered || daily.question.id !== pageAwareSpeech.id) || pageAwareSpeech?.kind === 'daily-summary' && pageAwareSpeech.text !== daily.summary ? null : pageAwareSpeech;
  const speechRestore = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechHeld = useRef(false);
  const idleTurn = useRef(0);
  const asideIdleTurn = useRef(0);
  const dailyIdleTurn = useRef(0);
  const summaryIdleTurn = useRef(0);
  const regularIdleTurn = useRef(0);
  const newsCache = useRef<{ at: number; value: { title: string; path: string; type: 'post' | 'release' } | null }>({ at: 0, value: null });
  const reactionVersion = useRef(0);
  const speechVersion = useRef(0);
  const mounted = useRef(true);
  const [displayedEmotion, setDisplayedEmotion] = useState('02');
  const lastMoment = useRef(-1);
  const momentBag = useRef<number[]>([]);
  const passwordFocused = useRef(false);
  const [data, setData] = useState<DailyMood | null>(null);
  const [location, setLocation] = useState<WeatherLocation | null>(
    loadWeatherLocation,
  );
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [cityAttribution, setCityAttribution] = useState<
    'amap' | 'nominatim' | 'geonames' | 'photon' | 'dbip' | null
  >(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpPosition, setHelpPosition] = useState({ left: 12, top: 12 });
  const helpButton = useRef<HTMLButtonElement>(null);
  const helpPopup = useRef<HTMLDivElement>(null);
  const helpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function showHelp() {
    if (helpTimer.current) clearTimeout(helpTimer.current);
    const button = helpButton.current?.getBoundingClientRect();
    const panel = root.current
      ?.querySelector('.weather-companion-panel')
      ?.getBoundingClientRect();
    if (!button || !panel) return;
    const width = Math.min(236, innerWidth - 24);
    const left =
      panel.left - width - 12 >= 12
        ? panel.left - width - 12
        : Math.max(12, Math.min(innerWidth - width - 12, button.right - width));
    setHelpPosition({
      left,
      top: Math.max(12, Math.min(innerHeight - 150, button.top - 126)),
    });
    setHelpOpen(true);
  }
  function hideHelpSoon() {
    if (helpTimer.current) clearTimeout(helpTimer.current);
    helpTimer.current = setTimeout(() => setHelpOpen(false), 180);
  }
  useEffect(() => {
    if (!open) setHelpOpen(false);
  }, [open]);
  useEffect(() => {
    if (!helpOpen) return;
    const outside = (event: PointerEvent) => {
      if (
        !helpButton.current?.contains(event.target as Node) &&
        !helpPopup.current?.contains(event.target as Node)
      )
        setHelpOpen(false);
    };
    const hide = () => setHelpOpen(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setHelpOpen(false);
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', hide, true);
    };
  }, [helpOpen]);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return sessionStorage.getItem('mooncci-companion-collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const revealEdge = useCallback(() => {
    if (!edgeMode || collapsed) return;
    setEdgeVisible(true);
    if (edgeTimer.current) clearTimeout(edgeTimer.current);
    edgeTimer.current = open ? null : setTimeout(() => {
      edgeTimer.current = null;
      if (!root.current?.contains(document.activeElement)) setEdgeVisible(false);
    }, 4000);
  }, [edgeMode, collapsed, open]);
  useEffect(() => {
    if (!edgeMode || collapsed) {
      if (edgeTimer.current) clearTimeout(edgeTimer.current);
      edgeTimer.current = null;
      setEdgeVisible(false);
      return;
    }
    if (open) {
      if (edgeTimer.current) clearTimeout(edgeTimer.current);
      edgeTimer.current = null;
      setEdgeVisible(true);
    } else if (edgeVisible && !edgeTimer.current) {
      edgeTimer.current = setTimeout(() => {
        edgeTimer.current = null;
        if (!root.current?.contains(document.activeElement)) setEdgeVisible(false);
      }, 4000);
    }
  }, [edgeMode, collapsed, open, edgeVisible]);
  useEffect(() => {
    if (!edgeMode || collapsed) return;
    let anchor = window.scrollY;
    const onScroll = () => {
      if (Math.abs(window.scrollY - anchor) < 24) return;
      anchor = window.scrollY;
      revealEdge();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [edgeMode, collapsed, revealEdge]);
  useEffect(() => () => {
    if (edgeTimer.current) clearTimeout(edgeTimer.current);
  }, []);
  const [reaction, setReaction] = useState<CompanionReaction>(null);
  const [stats, setStats] = useState<InteractionStats | null>(null);
  const [statsError, setStatsError] = useState('');
  const gesture = useRef(createCompanionGesture());
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const angryUntil = useRef(0);
  const [reduced, setReduced] = useState(
    () => reducedMotion(),
  );
  const mount = useRef<HTMLSpanElement>(null);
  const root = useRef<HTMLElement>(null);
  const ball = useRef<GrokBallEngine | null>(null);
  const petTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointer = useRef(createCompanionPointer());
  const pointerClick = useRef(-Infinity);
  const disabled = data?.status === 'disabled';
  const emotion = inputMood === 'password' ? '00' : inputMood === 'account' ? '03' : reactionEmotion(reaction, (data?.mode === 'manual' ? data.mood?.emotionId : ambient?.id) || '02');
  useEffect(() => () => { if (thankTimer.current) clearTimeout(thankTimer.current); }, []);
  useEffect(() => {
    if (!data?.statusEndsAt) return;
    const delay = Date.parse(data.statusEndsAt) - Date.now();
    const timer = setTimeout(() => setPageAwareSpeech(speech => speech?.kind === 'status' ? null : speech), Math.max(0, Math.min(delay, 2147483647)));
    return () => clearTimeout(timer);
  }, [data?.statusEndsAt]);
  useEffect(() => {
    let messageTimer: ReturnType<typeof setTimeout> | undefined;
    const syncFocus = () => {
      const field = document.activeElement;
      // Inspect field semantics only: never read or retain account/password values.
      const input = field instanceof HTMLInputElement ? field : null;
      const password = Boolean(authPage && input && (input.type === 'password' || /password/.test(input.autocomplete)));
      const account = Boolean(authPage && input && (input.type === 'email' || ['username','email'].includes(input.autocomplete) || input.name === 'username'));
      passwordFocused.current = password;
      setInputMood(password ? 'password' : account ? 'account' : null);
      setAmbientSpeech('');
      clearTimeout(messageTimer);
      setFocusSpeech(password ? t("m_eefdaae28d") : account ? t("m_d1690be34d") : '');
      if(password || account) messageTimer = setTimeout(() => setFocusSpeech(''), 4200);
    };
    document.addEventListener('focusin', syncFocus);
    document.addEventListener('focusout', syncFocus);
    syncFocus();
    return () => { clearTimeout(messageTimer); passwordFocused.current = false; document.removeEventListener('focusin', syncFocus); document.removeEventListener('focusout', syncFocus); };
  }, [authPage, pathname]);

  useEffect(() => {
    setAmbientSpeech('');
    setPageAwareSpeech(null);
    speechHeld.current = false;
    if (reduced || collapsed || disabled || open || (edgeMode && !aside && !daily.question && !daily.summary) || reaction || inputMood || (data?.mode === 'manual' && !data.statusLine && !aside && !daily.question && !daily.summary)) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => { timer = setTimeout(play, 28000 + Math.random() * 27000); };
    let stopped = false;
    const play = () => {
      const active = document.activeElement;
      if (speechHeld.current || document.hidden || active?.matches('input,textarea,select,[contenteditable="true"]')) { schedule(); return; }
      if (Date.now() - newsCache.current.at >= 600000) {
        newsCache.current = { at: Date.now(), value: null };
        void api(`/activity?page=1&pageSize=1${locale === 'en' ? '&locale=en' : ''}`, { timeoutMs: 8000, credentials: 'omit' }).then(response => {
          const item = response?.items?.[0];
          const title = publicNewsTitle(item?.type === 'update' ? '' : item?.title);
          if (!stopped && title && item && ['post', 'release'].includes(item.type) && typeof item.path === 'string' && /^\/(?:en\/)?(?:article|updates|projects)\/[^\s\\?#]+(?:[?#][^\s\\]*)?$/.test(item.path)) {
            newsCache.current.value = { title, path: item.path, type: item.type };
          }
        }).catch(() => {});
      }
      clearTimeout(speechRestore.current ?? undefined);
      const page = pageSpeech(pathname);
      const status = data?.statusLine && data.statusEndsAt && Date.parse(data.statusEndsAt) > Date.now() ? data.statusLine : '';
      const choice = ++asideIdleTurn.current % 3 === 0 && aside ? 'aside' : ++idleTurn.current % 3 === 0 && status ? 'status' : ++dailyIdleTurn.current % 3 === 0 && daily.question && !daily.question.answered ? 'question' : ++summaryIdleTurn.current % 4 === 0 && daily.summary ? 'daily-summary' : idleSpeechKind(++regularIdleTurn.current, Boolean(page), Boolean(newsCache.current.value));
      if ((edgeMode && choice !== 'aside' && choice !== 'question' && choice !== 'daily-summary') || (data?.mode === 'manual' && choice !== 'aside' && choice !== 'status' && choice !== 'question' && choice !== 'daily-summary')) { schedule(); return; }
      if (choice !== 'ambient') {
        setAmbientSpeech('');
        const news = newsCache.current.value;
        if (edgeMode && (choice === 'aside' || choice === 'question' || choice === 'daily-summary')) {
            setEdgeVisible(true);
            if (edgeTimer.current) clearTimeout(edgeTimer.current);
            edgeTimer.current = setTimeout(() => { edgeTimer.current = null; if (!root.current?.contains(document.activeElement)) setEdgeVisible(false); }, 5500);
        }
        if (choice === 'aside') {
          setPageAwareSpeech({ kind: 'aside', text: aside });
        }
        else if (choice === 'status') setPageAwareSpeech({ kind: 'status', text: status });
        else if (choice === 'question' && daily.question) setPageAwareSpeech({ kind: 'question', id: daily.question.id, text: daily.question.text });
        else if (choice === 'daily-summary') setPageAwareSpeech({ kind: 'daily-summary', text: daily.summary });
        else if (choice === 'page') setPageAwareSpeech({ kind: 'chat', text: page });
        else if (news) setPageAwareSpeech({ kind: 'pulse', title: news.title, href: news.path, type: news.type });
        speechRestore.current = setTimeout(() => setPageAwareSpeech(null), 5500);
        schedule();
        return;
      }
      setPageAwareSpeech(null);
      // Shuffle a complete round so every preset appears before any repeats.
      if (!momentBag.current.length) {
        const indices = ambientMoments.map((_, index) => index);
        for (let i = indices.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [indices[i], indices[j]] = [indices[j], indices[i]];
        }
        if (indices[indices.length - 1] === lastMoment.current) {
          [indices[0], indices[indices.length - 1]] = [indices[indices.length - 1], indices[0]];
        }
        momentBag.current = indices;
      }
      const index = momentBag.current.pop()!;
      lastMoment.current = index;
      setAmbient(ambientMoments[index]);
      setAmbientSpeech(ambientMoments[index].text);
      // Both particle effects come directly from the upstream SDK.
      const id = ambientMoments[index].id;
      if (['02','03','10','13','14','19'].includes(id)) ball.current?.spin(1);
      else if (['11','16','20'].includes(id)) ball.current?.bounce();
      if (id === '10') ball.current?.burst(12);
      speechRestore.current = setTimeout(() => setAmbientSpeech(''), 5500);
      schedule();
    };
    const hide = () => { if(document.hidden) { speechHeld.current = false; clearTimeout(timer); clearTimeout(speechRestore.current ?? undefined); setAmbientSpeech(''); setPageAwareSpeech(null); } else { clearTimeout(timer); schedule(); } };
    schedule(); document.addEventListener('visibilitychange', hide);
    return () => { stopped = true; clearTimeout(timer); clearTimeout(speechRestore.current ?? undefined); document.removeEventListener('visibilitychange', hide); };
  }, [reduced, collapsed, disabled, open, edgeMode, reaction, inputMood, data?.mode, data?.statusLine, data?.statusEndsAt, pathname, locale, aside, daily.question?.id, daily.question?.text, daily.question?.answered, daily.summary]);
  const emotionName = GrokBall.EMOTIONS.find(item => item.id === displayedEmotion)?.name;
  const ballLabel = emotionName && /^[\u3400-\u9fff]{1,8}$/u.test(emotionName) ? emotionName : '陪伴';
  const moodName =
    data?.mood?.name ||
    (!location ? t("m_7e35e077c1") : loaded ? t("m_ad858f1de3") : t("m_3bd7ed4057"));
  function selectLocation(
    value: WeatherLocation | null,
    source: WeatherLocationSource = 'manual',
  ) {
    const saved = saveWeatherLocation(value, source);
    setData(null);
    setLoaded(false);
    setLocation(value);
    return saved;
  }

  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(reducedMotion());
    preference.addEventListener('change', change);
    window.addEventListener('mooncci:motion-change', change);
    return () => { preference.removeEventListener('change', change); window.removeEventListener('mooncci:motion-change', change); };
  }, []);

  useEffect(() => {
    let stopped = false,
      controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined,
      next = 0;
    async function refresh() {
      if (stopped || controller || document.hidden) return;
      clearTimeout(timer);
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 12000);
      try {
        const response = await api('/weather-mood', {
          method: 'POST',
          body: JSON.stringify({ location }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (stopped) return;
        const result = response.data as DailyMood;
        if (
          !result ||
          !['ready', 'unavailable', 'disabled', 'needs_location'].includes(
            result.status,
          )
        )
          throw new Error('Invalid weather');
        setData(result);
        // Poll our cached endpoint for administrative overrides, not the weather provider.
        next = Math.min(
          Date.now() + 60000,
          Date.parse(result.refreshAt),
          result.overrideEndsAt ? Date.parse(result.overrideEndsAt) : Infinity,
          result.statusEndsAt ? Date.parse(result.statusEndsAt) : Infinity,
        );
      } catch {
        if (stopped) return;
        setData(null);
        next = Date.now() + 15 * 60000;
      } finally {
        clearTimeout(timeout);
        controller = null;
        if (!stopped) {
          setLoaded(true);
          const delay = Math.max(
            1000,
            Math.min(
              86400000,
              (Number.isFinite(next) ? next : Date.now() + 15 * 60000) -
                Date.now(),
            ),
          );
          timer = setTimeout(refresh, delay);
        }
      }
    }
    const visible = () => {
      if (!document.hidden && Date.now() >= next) void refresh();
    };
    document.addEventListener('visibilitychange', visible);
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener('visibilitychange', visible);
    };
  }, [location]);

  useEffect(() => {
    if (!mount.current || collapsed || disabled) return;
    const slot = mount.current.parentElement!;
    let replaced = !!slot.querySelector('.olaf');
    const engine = GrokBall.create(mount.current, {
      emotion: '02',
      color: theme === 'dark' ? '#d9d9d9' : '#292929',
      eyeColor: theme === 'dark' ? '#202020' : '#fafafa',
      label: t("m_78b7452b95"),
      lite: false,
      idle: false,
      autostart: !replaced && !reduced && !document.hidden,
    });
    ball.current = engine;
    const syncEmotion = () => setDisplayedEmotion(engine.emotionId || '02');
    engine.on('change', syncEmotion);
    syncEmotion();
    const visibility = () => engine.setActive(!replaced && !reduced && !document.hidden);
    const replacement = new MutationObserver(() => {
      replaced = !!slot.querySelector('.olaf');
      visibility();
    });
    replacement.observe(slot, {childList:true});
    const gaze = (event: PointerEvent) => {
      if (
        replaced ||
        reduced ||
        passwordFocused.current ||
        document.hidden ||
        event.pointerType !== 'mouse' ||
        !mount.current
      )
        return;
      const rect = mount.current.getBoundingClientRect();
      const clamp = (value: number) => Math.max(-1, Math.min(1, value));
      engine.setGaze(
        clamp((event.clientX - rect.x - rect.width / 2) / (rect.width / 2)),
        clamp((event.clientY - rect.y - rect.height / 2) / (rect.height / 2)),
      );
    };
    const clear = () => engine.clearGaze();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pointermove', gaze, { passive: true });
    window.addEventListener('blur', clear);
    document.documentElement.addEventListener('pointerleave', clear);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pointermove', gaze);
      window.removeEventListener('blur', clear);
      document.documentElement.removeEventListener('pointerleave', clear);
      replacement.disconnect();
      engine.off('change', syncEmotion);
      engine.destroy();
      ball.current = null;
    };
  }, [theme, reduced, collapsed, disabled]);

  useEffect(() => {
    ball.current?.setEmotion(emotion);
    if (inputMood === 'password') ball.current?.clearGaze();
  }, [emotion, theme, reduced, collapsed, disabled]);
  useEffect(
    () => {
      mounted.current = true;
      return () => {
      mounted.current = false;
      reactionVersion.current++;
      if (petTimer.current) clearTimeout(petTimer.current);
      if (clickTimer.current) clearTimeout(clickTimer.current);
      if (helpTimer.current) clearTimeout(helpTimer.current);
      };
    },
    [],
  );
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (daily.previewOpen) return;
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.defaultPrevented || document.querySelector('.daily-result-dialog')) return;
        if (root.current?.querySelector('dialog[open]')) return;
        setOpen(false);
        root.current
          ?.querySelector<HTMLButtonElement>('.weather-companion-ball')
          ?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, daily.previewOpen]);

  function applyStats(value: InteractionStats) {
    if (
      !value ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
      !Number.isSafeInteger(value.pets) ||
      value.pets < 0 ||
      !Number.isSafeInteger(value.hits) ||
      value.hits < 0
    )
      return false;
    setStats((previous) =>
      !previous || value.date > previous.date
        ? value
        : value.date < previous.date
          ? previous
          : {
              ...value,
              pets: Math.max(previous.pets, value.pets),
              hits: Math.max(previous.hits, value.hits),
            },
    );
    return true;
  }
  useEffect(() => {
    if (!open || collapsed || disabled) return;
    let stopped = false;
    let pending: AbortController | null = null;
    async function refreshStats() {
      if (document.hidden || pending) return;
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await api('/weather-mood/interactions', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!stopped) {
          applyStats(response.data);
          setStatsError('');
        }
      } catch {
        if (!stopped) setStatsError(t("m_0c05d49396"));
      } finally {
        clearTimeout(timeout);
        pending = null;
      }
    }
    void refreshStats();
    const timer = setInterval(refreshStats, 30000);
    document.addEventListener('visibilitychange', refreshStats);
    return () => {
      stopped = true;
      pending?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshStats);
    };
  }, [open, collapsed, disabled]);
  async function recordInteraction(kind: 'pet' | 'hit') {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      // One immutable ID per gesture. A lost response never causes a new event.
      const id = crypto.randomUUID();
      const response = await api('/weather-mood/interactions', {
        method: 'POST',
        body: JSON.stringify({ id, kind }),
        signal: controller.signal,
      });
      if (!applyStats(response.data)) throw new Error('Invalid interaction counts');
      setStatsError('');
      return response.data as InteractionStats;
    } catch {
      setStatsError(t("m_a5d78114fe"));
    } finally {
      clearTimeout(timeout);
    }
  }
  function react(kind: 'pet' | 'hit') {
    const speechId = ++speechVersion.current;
    setReactionSpeech('');
    const started = Date.now();
    const keepAngry = kind === 'pet' && angryUntil.current > started;
    const version = keepAngry ? reactionVersion.current : ++reactionVersion.current;
    const finish = () => {
      if (version !== reactionVersion.current) return;
      reactionVersion.current++;
      setReaction(null);
      setReactionSpeech('');
      angryUntil.current = 0;
      petTimer.current = null;
    };
    if (!keepAngry) {
      if (petTimer.current) clearTimeout(petTimer.current);
      setReaction(kind);
      const initialDuration = reactionDuration(kind, 1);
      angryUntil.current = kind === 'hit' ? started + initialDuration : 0;
      if (kind === 'pet' && !reduced) ball.current?.bounce();
      petTimer.current = setTimeout(finish, initialDuration);
    }
    void recordInteraction(kind).then(value => {
      if (version !== reactionVersion.current) {
        const count = kind === 'pet' ? value?.pets : value?.hits;
        if (mounted.current && value && count && speechId === speechVersion.current && !angryUntil.current) {
          const lateVersion = ++reactionVersion.current;
          const duration = reactionDuration(kind, count);
          setReaction(kind);
          setReactionSpeech(interactionSpeech(kind, count));
          angryUntil.current = kind === 'hit' ? Date.now() + duration : 0;
          if (kind === 'pet' && !reduced) ball.current?.bounce();
          petTimer.current = setTimeout(() => {
            if (lateVersion !== reactionVersion.current) return;
            reactionVersion.current++;
            setReaction(null);
            setReactionSpeech('');
            angryUntil.current = 0;
            petTimer.current = null;
          }, duration);
        }
        return;
      }
      if (!value) return;
      const count = kind === 'pet' ? value.pets : value.hits;
      if (count < 1) return;
      if (kind === 'hit' && count >= 4) {
        const duration = reactionDuration(kind, count);
        angryUntil.current = started + duration;
        if (petTimer.current) clearTimeout(petTimer.current);
        petTimer.current = setTimeout(finish, Math.max(0, angryUntil.current - Date.now()));
      }
      if (speechId === speechVersion.current) setReactionSpeech(interactionSpeech(kind, count));
    });
  }
  function pet() {
    if (clickTimer.current) clearTimeout(clickTimer.current);
    gesture.current.reset();
    react('pet');
  }
  function collapse(value: boolean) {
    setCollapsed(value);
    setOpen(false);
    try {
      sessionStorage.setItem('mooncci-companion-collapsed', String(value));
    } catch {}
  }
  if (disabled) return null;
  return (
    <aside
      className={`weather-companion${edgeMode ? ' weather-companion--reading-phone' : ''}${edgeMode && !edgeVisible && !open ? ' weather-companion--edge-hidden' : ''}`}
      ref={root}
      aria-label={t("m_78b7452b95")}
      data-emotion={displayedEmotion}
      onBlur={(event) => {
        if (edgeMode && !event.currentTarget.contains(event.relatedTarget as Node)) revealEdge();
      }}
    >
      {collapsed ? (
        <button
          className="weather-companion-wake"
          onClick={() => { collapse(false); if (edgeMode) setEdgeVisible(true); }}
          aria-label={t("m_a12fa98d0f")}
          title={t("m_a12fa98d0f")}
        >
          <CloudSun size={20} />
        </button>
      ) : (
        <>
          {edgeMode && !edgeVisible && !open && (
            <button
              type="button"
              className="weather-companion-edge-handle"
              aria-label={t("m_2984f0b479")}
              onClick={(event) => {
                revealEdge();
                if (event.detail === 0) requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('.weather-companion-ball')?.focus());
              }}
            ><CloudSun size={20} aria-hidden="true" /></button>
          )}
          {open && (
            <section
              className="weather-companion-panel"
              id="weather-companion-details"
              aria-label={t("m_7e44f9777b")}
            >
              <div className="weather-companion-heading">
                <span>{t("m_bc04f9a71c")}</span>
                <button
                  onClick={() => setOpen(false)}
                  aria-label={t("m_8cfae96d00")}
                >
                  <X size={16} />
                </button>
              </div>
              <WeatherCityPicker
                selected={location}
                onChange={selectLocation}
                onAttributionChange={setCityAttribution}
              />
              <DailyQuestionCard daily={daily} onReceived={() => { setThankSpeech('收到了'); if (thankTimer.current) clearTimeout(thankTimer.current); thankTimer.current = setTimeout(() => setThankSpeech(''), 4500); }} />
              {(location || data?.mode === 'manual') && <div className="weather-companion-mood">
              <h2>{t(moodName)}</h2>
              {data?.mode === 'manual' && (
                <p className="weather-companion-hint">{t("m_e3fde0e618")}</p>
              )}
              <p>
                {data?.mood?.message ||
                  (!location
                    ? t("m_a62af89e2a")
                    : loaded
                      ? t("m_359192b8e3")
                      : t("m_2ff58c620a", {v0: location.name}))}
              </p>
              {data?.status === 'ready' && (
                <div className="weather-companion-forecast">
                  <strong>
                    {data.weather?.label}
                  </strong>
                  <span>
                    {data.weatherSource === 'amap' ? (
                      <>
                        {data.weather?.dayTemperature == null || data.weather?.nightTemperature == null
                          ? (data.weather?.dayTemperature ?? data.weather?.nightTemperature) == null ? '—' : `${Math.round((data.weather?.dayTemperature ?? data.weather?.nightTemperature) as number)}°`
                          : `${Math.round(Math.min(data.weather.dayTemperature, data.weather.nightTemperature))}–${Math.round(Math.max(data.weather.dayTemperature, data.weather.nightTemperature))}°`}
                      </>
                    ) : (
                      <>
                        {data.weather?.min == null
                          ? '—'
                          : Math.round(data.weather.min)}
                        ～
                        {data.weather?.max == null
                          ? '—'
                          : Math.round(data.weather.max)}{' '}
                        °C
                      </>
                    )}
                  </span>
                </div>
              )}
              </div>}
              <div
                className="weather-companion-stats"
                aria-label={t("m_95417bd66c")}
                aria-live="polite"
              >
                <div className="companion-stat"><b>{stats?.pets ?? '—'}</b><span>{t("m_ea591654d0")}</span></div>
                <div className="companion-stat"><b>{stats?.hits ?? '—'}</b><span>{t("m_5d6fb234d4")}</span></div>
                {statsError && <small>{t(statsError || '')}</small>}
              </div>
              <div className="weather-companion-actions">
                <button type="button" onClick={pet}>{t("m_b545d54af6")}</button>
                <button type="button" onClick={() => react('hit')}>{t('打一下')}</button>
              </div>
              <footer className="weather-companion-foot">
                <button onClick={() => collapse(true)}>
                   {t("m_1a98fb7338")} </button>
                <button
                  ref={helpButton}
                  className="weather-companion-help"
                  type="button"
                  aria-label={t("m_30f4e0a3f4")}
                  aria-describedby={
                    helpOpen ? 'weather-companion-help' : undefined
                  }
                  onPointerEnter={(event) => {
                    if (event.pointerType === 'mouse') showHelp();
                  }}
                  onPointerLeave={hideHelpSoon}
                  onFocus={showHelp}
                  onBlur={hideHelpSoon}
                  onClick={showHelp}
                >
                  {t('怎么玩')}
                </button>
              </footer>
              <div className="weather-companion-credits">
                {cityAttribution && (
                  <a
                    href={
                      cityAttribution === 'dbip'
                        ? 'https://db-ip.com'
                        : cityAttribution === 'amap'
                        ? 'https://lbs.amap.com/'
                        : cityAttribution === 'geonames'
                          ? 'https://www.geonames.org/'
                          : 'https://www.openstreetmap.org/copyright'
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    {cityAttribution === 'dbip' ? t("m_a9e7d71efd") : t("m_fd903700f3")}
                    {cityAttribution === 'dbip'
                      ? 'DB-IP'
                      : cityAttribution === 'amap'
                      ? t("m_1ecb3ba10a")
                      : cityAttribution === 'geonames'
                        ? 'GeoNames'
                        : '© OpenStreetMap'}
                  </a>
                )}
                {cityAttribution && data?.weatherSource && (
                  <span aria-hidden="true">·</span>
                )}
                {data?.weatherSource && (
                  <a
                    href={
                      data.weatherSource === 'amap'
                        ? 'https://lbs.amap.com/'
                        : 'https://open-meteo.com/'
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                     {t("m_b589b095fa")} {data.weatherSource === 'amap' ? t("m_a8b327c923") : 'Open-Meteo'}
                  </a>
                )}
              </div>
            </section>
          )}
          {helpOpen && open && (
            <div
              ref={helpPopup}
              id="weather-companion-help"
              role="tooltip"
              className="weather-companion-help-popup"
              style={helpPosition}
              onPointerEnter={() => {
                if (helpTimer.current) clearTimeout(helpTimer.current);
              }}
              onPointerLeave={hideHelpSoon}
            >
              <strong>{t("m_7634a27eb2")}</strong>
              <p>{t("m_088e7d67f8")}</p>
              <p>{t("m_6fde2c9fd2")}</p>
            </div>
          )}
          <div className="companion-unit">
          {(focusSpeech || reactionSpeech || thankSpeech || (!open && (visiblePageSpeech || ambientSpeech))) && (
            <SpeechBubble
              speech={focusSpeech || reactionSpeech || thankSpeech ? { kind: 'chat', text: focusSpeech || reactionSpeech || thankSpeech } : visiblePageSpeech || { kind: 'chat', text: ambientSpeech }}
              onQuestion={() => { setOpen(true); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.daily-question-card input, .daily-question-card textarea, .daily-question-card button')?.focus()); }}
              onMouseEnter={() => { if (pageAwareSpeech?.kind === 'pulse' || pageAwareSpeech?.kind === 'question') { speechHeld.current = true; clearTimeout(speechRestore.current ?? undefined); } }}
              onMouseLeave={(event) => { if (!event.currentTarget.contains(document.activeElement)) { speechHeld.current = false; if (pageAwareSpeech?.kind === 'pulse' || pageAwareSpeech?.kind === 'question') speechRestore.current = setTimeout(() => setPageAwareSpeech(null), 5500); } }}
              onFocus={() => { if (pageAwareSpeech?.kind === 'pulse' || pageAwareSpeech?.kind === 'question') { speechHeld.current = true; clearTimeout(speechRestore.current ?? undefined); } }}
              onBlur={(event) => { if (!event.currentTarget.matches(':hover')) { speechHeld.current = false; if (pageAwareSpeech?.kind === 'pulse' || pageAwareSpeech?.kind === 'question') speechRestore.current = setTimeout(() => setPageAwareSpeech(null), 5500); } }}
            />
          )}
          <div className="companion-ball-col">
          <button
            className="weather-companion-ball"
            data-reaction={reaction || undefined}
            tabIndex={edgeMode && !edgeVisible && !open ? -1 : 0}
            aria-hidden={edgeMode && !edgeVisible && !open ? true : undefined}
            aria-label={t("m_c5acedf412", {v0: t(moodName)})}
            aria-expanded={open}
            aria-controls="weather-companion-details"
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ')
                pointerClick.current = -Infinity;
            }}
            onClick={(event) => {
              // Pointer releases are handled below. Leave native keyboard/AT activation intact.
              if (
                performance.now() - pointerClick.current < 800 ||
                event.detail > 0
              ) {
                pointerClick.current = -Infinity;
                return;
              }
              if (clickTimer.current) clearTimeout(clickTimer.current);
              gesture.current.reset();
              setOpen((value) => !value);
            }}
            onDoubleClick={(event) => event.preventDefault()}
            onPointerDown={(event) => {
              if (event.button !== 0 || !event.isPrimary) return;
              if (clickTimer.current) clearTimeout(clickTimer.current);
              pointerClick.current = performance.now();
              if (
                pointer.current.begin(
                  event.pointerId,
                  event.clientX,
                  event.clientY,
                  performance.now(),
                )
              )
                event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (
                pointer.current.move(
                  event.pointerId,
                  event.clientX,
                  event.clientY,
                )
              )
                pet();
            }}
            onPointerUp={(event) => {
              pointerClick.current = performance.now();
              if (!pointer.current.end(event.pointerId, performance.now()))
                return;
              const action = gesture.current.tap(performance.now());
              if (action === 'hit') react('hit');
              else if (action === 'single')
                clickTimer.current = setTimeout(
                  () => setOpen((value) => !value),
                  DOUBLE_TAP_MS + 10,
                );
            }}
            onPointerCancel={(event) => {
              pointer.current.cancel(event.pointerId);
              gesture.current.reset();
              if (clickTimer.current) clearTimeout(clickTimer.current);
            }}
            onLostPointerCapture={(event) =>
              pointer.current.cancel(event.pointerId)
            }
          >
            <span
              className="weather-companion-mount"
              ref={mount}
              aria-hidden="true"
            />
            <span className="weather-companion-label">
              {t(ballLabel)}
            </span>
            <FestivalSlot name="hat" />
          </button>
          </div>
          </div>
        </>
      )}
      <DailyQuestionResult daily={daily} />
    </aside>
  );
}
