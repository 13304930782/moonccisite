import { useI18n } from '../i18n';
import '../../styles/content-discovery.css';
import { useParams } from "react-router-dom";
import { PageHeading, SitePage, useResource } from "../components/ContentUI";
import { PostResults } from "../components/PostResults";
import { useLocale } from "../context/LocaleContext";
export default function CategoryPage() {
  const { t } = useI18n();
  const { category = "" } = useParams();
  const { contentLocale } = useLocale();
  const { data } = useResource<{ category: string; display_name?: string }[]>('/posts/meta/categories', contentLocale === 'en');
  const title = (Array.isArray(data) && data.find(item => item.category === category)?.display_name) || category;
  return (
    <SitePage className="discovery-page">
      <PageHeading eyebrow="CATEGORY" title={title} />
      <PostResults
        path={`/posts?category=${encodeURIComponent(category)}`}
        empty={t("m_ae3e8effe3")}
      />
    </SitePage>
  );
}
