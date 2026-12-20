// Only enrich local upload references. Never fetch URLs or expose the media list.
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
module.exports = { articleImageDimensions, addCoverAlt };
