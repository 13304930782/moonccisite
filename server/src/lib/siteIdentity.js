const DEFAULT_SITE_ORIGIN = 'https://moooncci.cn';

function brandText(value = '') {
  return String(value).replace(/\bmooncci\b/gi, 'mooncci');
}
function siteOrigin() {
  const value = process.env.SITE_URL || DEFAULT_SITE_ORIGIN;
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Invalid SITE_URL');
  return url.origin;
}
module.exports = { brandText, siteOrigin, DEFAULT_SITE_ORIGIN };
