import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import '../../styles/article-loading.css';

// Without cover metadata use the no-cover article's reading column.
export function ArticleLoading() {
  const {t} = useI18n();
  const {state} = useLocation();
  const cover = state?.articleCover === true;
  const title = state?.articleTitle, aside = state?.articleAside;
  return <div className="article-loading" role="status" aria-busy="true" aria-label={t('m_aaca7d941e')}>
    <div aria-hidden="true" className="article-loading-heading">
      <div className="article-loading-controls"><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>
      <div className="article-loading-languages"><span className="skeleton-shimmer"/></div>
      <div className="article-loading-title skeleton-shimmer">{typeof title === 'string' && title}</div>
      {typeof aside === 'string' && aside.trim() && <div className="article-loading-aside skeleton-shimmer">{aside.trim()}</div>}
      <div className="article-loading-meta"><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>
      {cover && <div className="article-loading-cover skeleton-shimmer" />}
    </div>
    <div aria-hidden="true" className="article-loading-body">
      <div className="article-loading-controls"><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>
      {Array.from({length:9},(_,i)=><span className="skeleton-shimmer" key={i}/>)}
    </div>
    <span className="sr-only">{t('m_2b1fde913d')}</span>
  </div>;
}
