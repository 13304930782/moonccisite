import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';
import '../../styles/article-loading.css';

// Without cover metadata use the no-cover article's reading column.
export function ArticleLoading() {
  const {t} = useI18n();
  const cover = useLocation().state?.articleCover === true;
  return <div className="article-loading" role="status" aria-busy="true" aria-label={t('m_aaca7d941e')}>
    <div aria-hidden="true" className="article-loading-heading">
      <div className="article-loading-controls"><span className="skeleton-shimmer"/><span className="skeleton-shimmer"/></div>
      <span className="article-loading-title skeleton-shimmer"/>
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
