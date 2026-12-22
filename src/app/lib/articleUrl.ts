import {localizedPath, type Locale} from './locale';
// The activity feed can mix English translations and Chinese originals.
// Pin a fallback card's optional cover read to the language actually published.
export function activityPostResource(item: {id: number; content_locale?: Locale}) {
  return `/posts/${item.id}${item.content_locale === 'zh-CN' ? '?locale=zh-CN' : ''}`;
}
export function articlePath(article: { id: number | string; slug?: string | null; content_locale?: Locale }, locale: Locale = article.content_locale || 'zh-CN'): string {
  const slug = typeof article.slug === 'string' ? article.slug.trim() : '';
  return localizedPath(`/article/${encodeURIComponent(slug || String(article.id))}`,locale);
}
