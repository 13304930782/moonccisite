// Only accept bounded dimensions for exact external URLs in this document.
function externalDimensions(content, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const text = String(content || '').replaceAll('&amp;', '&');
  const entries = Object.keys(input).slice(0,200).sort();
  const out = {};
  for (const src of entries) {
    const {width,height} = input[src] || {};
    if (src.length > 2048 || !/^https?:\/\/[^\s<>"']+$/i.test(src) || !text.includes(src)) continue;
    if ([width,height].every(n => Number.isInteger(n) && n>0 && n<=100000)) out[src]={width,height};
  }
  return out;
}

// Use only published metadata for this article and language. No remote requests.
async function publishedDimensions(post,db) {
  if (post.status !== 'published' || !post.id || !/https?:\/\//i.test(post.content)) return {};
  const [[row]]=await db.query("SELECT JSON_EXTRACT(payload,'$.external_dimensions') AS sizes FROM article_revisions WHERE post_id=? AND locale=? AND kind='publish' ORDER BY id DESC LIMIT 1",[post.id,post.content_locale || 'zh-CN']);
  return externalDimensions(post.content,typeof row?.sizes==='string'?JSON.parse(row.sizes):row?.sizes);
}

const LOCAL_IMAGE = /(?:^|[\s(<"'])\/api\/uploads\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,254})(?=$|[\s)?#>"'])/g;
async function articleImageDimensions(post, db) {
  const names = new Set();
  for (const text of [post.cover_image, post.content]) {
    for (const match of String(text || '').matchAll(LOCAL_IMAGE)) {
      names.add(match[1]);
      if (names.size >= 200) break;
    }
    if (names.size >= 200) break;
  }
  if (!names.size) return {};
  const [rows] = await db.query(
    `SELECT filename, width, height FROM media_assets WHERE status='active' AND filename IN (${[...names].map(() => '?').join(',')})`, [...names]);
  const dimensions = {};
  for (const row of rows) {
    const width = Number(row.width), height = Number(row.height);
    if (names.has(row.filename) && Number.isInteger(width) && width > 0 && width <= 100000 &&
        Number.isInteger(height) && height > 0 && height <= 100000) {
      dimensions[`/api/uploads/${row.filename}`] = { width, height };
    }
  }
  return dimensions;
}
async function addCoverAlt(posts, db) {
  const names = new Set();
  for (const post of posts) {
    const match = /^\/api\/uploads\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,254})$/.exec(post.cover_image || '');
    if (match) names.add(match[1]);
  }
  if (!names.size) return;
  try {
    const [media] = await db.query("SELECT filename, alt_text FROM media_assets WHERE status='active' AND filename IN (?)", [[...names]]);
    const descriptions = new Map(media.map(row => ['/api/uploads/' + row.filename, row.alt_text?.trim()]));
    for (const post of posts) {
      const alt = descriptions.get(post.cover_image);
      if (alt && alt !== post.title) post.cover_alt = alt;
    }
  } catch (error) {
    console.warn('[posts/cover-alt]', error.code || 'unavailable');
  }
}
module.exports = { articleImageDimensions, addCoverAlt, externalDimensions, publishedDimensions };
