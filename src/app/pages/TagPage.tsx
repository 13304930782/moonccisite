import { useI18n } from '../i18n';
import '../../styles/content-discovery.css';
import { useParams } from "react-router-dom";
import { PageHeading, SitePage, useResource } from "../components/ContentUI";
import { PostResults } from "../components/PostResults";
import { useLocale } from "../context/LocaleContext";
export default function TagPage() {
  const { t } = useI18n();
  const { tag = "" } = useParams();
  const { contentLocale } = useLocale();
  const { data } = useResource<{ tag: string; display_name?: string }[]>('/posts/meta/tags', contentLocale === 'en');
  const title = (Array.isArray(data) && data.find(item => item.tag === tag)?.display_name) || tag;
  return (
    <SitePage className="discovery-page">
      <PageHeading eyebrow="TAG" title={title} />
      <PostResults
        path={`/posts?tag=${encodeURIComponent(tag)}`}
        empty={t("m_e4bf7f1684")}
      />
    </SitePage>
  );
}
