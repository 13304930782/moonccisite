import { revealImage } from '../lib/responsiveImage';
import { useI18n } from '../i18n';
import {isRichText} from '../lib/richText';
import {RichTextContent,richTextHeadings} from './RichTextContent';
import {CodeBlock} from './CodeBlock';
import {YouTubeLink} from './YouTubeLink';
import {youtubeVideoId} from '../lib/youtube';
import { createElement } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from '../lib/remarkGfmRead';
import remarkHtmlImages from '../lib/remarkHtmlImages';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { safeHref, safeImageSrc } from '../lib/safeUrl';
import { dimensionsFor, type ImageDimensions } from '../lib/imageDimensions';

function plainText(node: any): string {
  return (
    node.value || node.alt || (node.children || []).map(plainText).join('')
  );
}
export function headingsFor(content: string, minHeadingLevel: 1 | 2 = 1) {
  if(isRichText(content)) return richTextHeadings(content, minHeadingLevel);
  const tree = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .parse(String(content || ''));
  const headings: { id: string; title: string; level: number }[] = [];
  function visit(node: any) {
    if (node.type === 'heading' && node.depth <= 3 && plainText(node).trim())
      headings.push({
        id: `heading-${node.position.start.line - 1}`,
        title: plainText(node).trim(),
        level: Math.max(minHeadingLevel, node.depth),
      });
    for (const child of node.children || []) visit(child);
  }
  visit(tree);
  return headings;
}
export function MarkdownContent({
  content,
  headingPrefix,
  imageDimensions,
  minHeadingLevel = 1,
}: {
  content: string;
  headingPrefix?: string;
  imageDimensions?: ImageDimensions;
  minHeadingLevel?: 1 | 2;
}) {
  const { t } = useI18n();
  if(isRichText(content)) return <RichTextContent content={content} headingPrefix={headingPrefix} minHeadingLevel={minHeadingLevel} imageDimensions={imageDimensions}/>;
  const heading =
    (level: number) =>
    ({ node, children }: any) =>
      createElement(
        `h${Math.max(minHeadingLevel, level)}`,
        {
          id: headingPrefix
            ? `${headingPrefix}-${(node?.position?.start.line || 1) - 1}`
            : undefined,
        },
        children,
      );
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkHtmlImages]}
        components={{
          pre: ({children}) => <CodeBlock>{children}</CodeBlock>,
          h1: heading(1),
          h2: heading(2),
          h3: heading(3),
          h4: heading(4),
          h5: heading(5),
          h6: heading(6),
          a: ({ href, children }) => {
            const safe = safeHref(href);
            if (safe && youtubeVideoId(safe)) return <YouTubeLink href={safe}>{children}</YouTubeLink>;
            return safe ? (
              <a
                href={safe}
                target={safe.startsWith('#') ? undefined : '_blank'}
                rel="noopener noreferrer"
              >
                {children}
              </a>
            ) : (
              <>{children}</>
            );
          },
          img: ({ src, alt }) => {
            const safe = safeImageSrc(src);
            return safe ? (
              <img src={safe} alt={alt || ''} loading="lazy" decoding="async" ref={revealImage} {...dimensionsFor(safe, imageDimensions)} />
            ) : null;
          },
          table: ({ children }) => (
            <div
              className="markdown-table-scroll"
              tabIndex={0}
              role="region"
              aria-label={t("m_7c1e0d0ffe")}
            >
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {String(content || '')}
      </ReactMarkdown>
    </div>
  );
}
