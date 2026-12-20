import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocale } from '../context/LocaleContext';
import { useI18n } from '../i18n';
import { snapshotGeneration } from '../lib/publicSnapshots';
import { ResourceState } from './ContentUI';

// Keep the previous layout only as a placeholder. Counts, page corrections
// and search excerpts must always be calculated from the requested data.
export function ListResourceState({ resource, children, loadingContent }: ComponentProps<typeof ResourceState>) {
  const { t } = useI18n();
  const { contentLocale } = useLocale();
  const scope = `${contentLocale}:${snapshotGeneration()}`;
  const [previous, setPrevious] = useState<{ scope: string; children: ReactNode } | null>(null);
  useEffect(() => {
    if (resource.error || resource.data?.items?.length === 0) setPrevious(null);
    else if (resource.data) setPrevious({ scope, children });
  }, [resource.data, resource.error, scope, children]);

  const switching = resource.loading && resource.data === null && previous?.scope === scope;
  return <ResourceState resource={resource} loadingContent={switching ? <>
    <div className="resource-content" ref={node => { if (node) node.inert = true; }} style={{ opacity: 0.35 }}>
      {previous.children}
    </div>
    <span role="status" style={{ position: 'absolute', top: 0, left: 0, padding: '10px 12px', background: 'var(--background)', borderRadius: 10 }}>
      {t("m_2b1fde913d")}
    </span>
  </> : loadingContent}>{children}</ResourceState>;
}
