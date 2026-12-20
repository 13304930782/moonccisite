import { useI18n } from '../i18n';
import '../../styles/list-skeletons.css';

function Line({ width }: { width: string }) {
  return <span className="skeleton-shimmer list-placeholder" style={{width}} />;
}

export function PostListSkeleton() {
  const { t } = useI18n();
  return <div className="resource-content">
    <p role="status" aria-label={t('m_aaca7d941e')}><Line width="7em" /></p>
    <div className="post-grid discovery-results" aria-hidden="true">
      {Array.from({length: 5}, (_, index) => <div key={index} className="blog-card">
        <div className="list-placeholder-cover skeleton-shimmer" />
        <div className="list-placeholder-label skeleton-shimmer" />
        <h3><Line width="76%" /></h3>
        <p><Line width="100%" /><Line width="62%" /></p>
        <div className="inline-actions"><small><Line width="9em" /></small></div>
      </div>)}
    </div>
  </div>;
}

export function ProjectsSkeleton() {
  const { t } = useI18n();
  return <div className="project-grid project-grid--single" role="status" aria-label={t('m_aaca7d941e')}>
    <div className="project-card project-card--featured project-card--compact" aria-hidden="true">
      <div className="project-card-identity">
        <div className="list-placeholder-label skeleton-shimmer" />
        <div className="project-card-title">
          <div className="list-placeholder-icon skeleton-shimmer" />
          <h3><Line width="5em" /></h3>
        </div>
      </div>
      <div className="project-card-copy">
        <p style={{width:'100%'}}><Line width="96%" /><Line width="72%" /></p>
        <small style={{width:'65%'}}><Line width="100%" /></small>
        <div className="list-placeholder-action skeleton-shimmer" />
      </div>
    </div>
  </div>;
}
