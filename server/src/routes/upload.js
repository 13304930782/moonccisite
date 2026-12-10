// Keep sensitive routes bounded even when mounted independently of the main app.
const routeLimiter = require('express-rate-limit')({windowMs:60000,limit:200,standardHeaders:true,legacyHeaders:false});
const { randomUUID } = require('node:crypto');
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const db = require('../db');
const mediaReferences = require('../lib/mediaReferences');
const { mediaFileTransaction } = require('../lib/mediaFileTransaction');
const { sanitizeNamePart } = require('../lib/mediaName');
const { authRequired, editorOrAdmin, adminOnly } = require('../middleware/auth');

const router = require('../lib/asyncRouter')();
const contributor=(req,res,next)=>require('../services/articleWorkflow').enabled()?next():editorOrAdmin(req,res,next);
const isManager=user=>['owner','admin'].includes(user.role);
// The media library is shared; mutations can rewrite or remove other authors' images.
router.use('/media', authRequired, (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  return adminOnly(req, res, next);
});

const uploadDir = path.join(__dirname, '../../uploads');
const trashDir = path.join(uploadDir, '.trash');

for (const dir of [uploadDir, trashDir]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const allowedTypes = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
];

const allowedExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.ico'];

const extByDetected = {
  jpg: '.jpg',
  png: '.png',
  gif: '.gif',
  webp: '.webp',
  ico: '.ico',
};

const mimeByExt = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const qualityPresets = {
  low: { quality: 60, maxWidth: 1200 },
  medium: { quality: 75, maxWidth: 1600 },
  high: { quality: 88, maxWidth: 2200 },
  original: null,
};

function normalizeQuality(value) {
  const key = String(value || 'medium').toLowerCase();
  return Object.prototype.hasOwnProperty.call(qualityPresets, key) ? key : 'medium';
}

function isAllowedImage(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  return allowedExts.includes(ext) && allowedTypes.includes(file.mimetype);
}

function isPublicUploadFile(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  return allowedExts.includes(ext);
}

function safeBasename(filename) {
  return path.basename(String(filename || '')).trim();
}

function sanitizeDisplayText(value, max = 255) {
  return String(value || '').trim().slice(0, max);
}

function toPublicUrl(filename) {
  return `/api/uploads/${filename}`;
}

function filePathFor(filename) {
  return path.join(uploadDir, safeBasename(filename));
}

function safeUploadPath(file, directory = uploadDir) {
  const filename = file?.filename;
  if (typeof filename !== 'string' || !filename || filename !== path.basename(filename) ||
      filename === '.' || filename === '..' || !isPublicUploadFile(filename)) {
    throw new Error('Invalid upload filename');
  }
  const target = path.join(directory, filename);
  if (path.resolve(file.path || '') !== target) {
    throw new Error('Image must be a regular file in the uploads directory');
  }
  return target;
}

function checkedUploadPath(file, directory) {
  const target = safeUploadPath(file, directory);
  if (!fs.lstatSync(target).isFile()) throw new Error('Image must be a regular file');
  return target;
}

async function readUploadedImage(filePath, directory = uploadDir) {
  const filename = path.basename(filePath);
  const target = path.join(directory, filename);
  if (!isPublicUploadFile(filename) || path.resolve(filePath) !== target) {
    throw new Error('Image must be a file in the uploads directory');
  }
  return fs.promises.readFile(target);
}

function trashPathFor(filename) {
  return path.join(trashDir, safeBasename(filename));
}

function formatFileSize(bytes) {
  const size = Number(bytes || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

function removeUploadedFile(filePath) {
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('[upload] failed to remove file:', err.message);
    }
  }
}

async function getDetectedImageInfo(filePath) {
  const { fileTypeFromFile } = await import('file-type');
  const detected = await fileTypeFromFile(filePath);
  if (!detected) return { ok: false, detected: null };

  const safeExt = extByDetected[detected.ext];
  if (!safeExt || !allowedTypes.includes(detected.mime)) {
    return { ok: false, detected };
  }

  return { ok: true, detected, safeExt };
}

async function getImageMeta(filePath, filename, fallback = {}, directory) {
  const stat = await fs.promises.stat(filePath);
  const ext = path.extname(filename).toLowerCase();
  let width = null;
  let height = null;

  try {
    // Decode current bytes: a reused filename can hit libvips' cached old image.
    const meta = await sharp(await readUploadedImage(filePath, directory)).metadata();
    width = meta.width || null;
    height = meta.height || null;
  } catch {
    // gif/ico may fail in some libvips builds; size metadata is still useful.
  }

  return {
    filename,
    original_name: fallback.original_name || filename,
    display_name: fallback.display_name || path.basename(filename, ext),
    alt_text: fallback.alt_text || '',
    url: toPublicUrl(filename),
    mime: fallback.mime || mimeByExt[ext] || '',
    ext,
    size: stat.size,
    width,
    height,
    quality: fallback.quality || '',
  };
}

async function upsertMediaRecord(meta, userId = null, insertOnly = false, connection = db) {
  await connection.query(
    `
    INSERT ${insertOnly ? 'IGNORE' : ''} INTO media_assets
    (filename, original_name, display_name, alt_text, url, mime, ext, size, width, height, quality, status, uploaded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
    ${insertOnly ? '' : `
    ON DUPLICATE KEY UPDATE
      original_name=VALUES(original_name),
      url=VALUES(url),
      mime=VALUES(mime),
      ext=VALUES(ext),
      size=VALUES(size),
      width=VALUES(width),
      height=VALUES(height),
      quality=VALUES(quality),
      status='active',
      deleted_at=NULL,
      uploaded_by=COALESCE(VALUES(uploaded_by), uploaded_by),
      updated_at=CURRENT_TIMESTAMP
    `}
    `,
    [
      meta.filename,
      meta.original_name,
      meta.display_name,
      meta.alt_text,
      meta.url,
      meta.mime,
      meta.ext,
      meta.size,
      meta.width,
      meta.height,
      meta.quality,
      userId,
    ]
  );
}

const syncMediaRecords = require('../lib/mediaSync').createMediaSync({
  directory: uploadDir, db, isImage: isPublicUploadFile,
  importFile: async filename => {
    const meta = await getImageMeta(filePathFor(filename), filename);
    await upsertMediaRecord(meta, null, true);
  },
});

async function findMedia(filename, status = null, connection = db) {
  const safeName = safeBasename(filename);
  const params = [safeName];
  let statusSql = '';

  if (status) {
    statusSql = ' AND status=?';
    params.push(status);
  }

  const [rows] = await connection.query(
    `SELECT * FROM media_assets WHERE filename=?${statusSql} LIMIT 1`,
    params
  );

  return rows[0] || null;
}

async function compressImageIfNeeded(file, imageInfo, qualityKey, { directory = uploadDir, journal } = {}) {
  const preset = qualityPresets[qualityKey];
  const currentExt = path.extname(file.filename || '').toLowerCase();
  const originalPath = checkedUploadPath(file, directory);

  if (!preset || !['.jpg', '.jpeg', '.png', '.webp'].includes(imageInfo.safeExt)) {
    if (imageInfo.safeExt && currentExt !== imageInfo.safeExt) {
      const nextFilename = `${path.basename(file.filename, currentExt)}${imageInfo.safeExt}`;
      const nextPath = path.join(directory, nextFilename);
      fs.renameSync(originalPath, nextPath);
      file.filename = nextFilename;
      file.path = nextPath;
    }

    return {
      compressed: false,
      quality: qualityKey,
      original_size: file.size,
      output_size: fs.statSync(checkedUploadPath(file, directory)).size,
    };
  }

  const baseName = path.basename(file.filename, currentExt);
  const nextFilename = `${baseName}.webp`;
  const nextPath = path.join(directory, nextFilename);
  // Never accept a temporary path from a file/request object.
  const tmpPath = path.join(directory, `compression-${randomUUID()}.tmp`);
  const originalSize = fs.statSync(originalPath).size;

  // A byte snapshot also releases the input file before the same path is replaced.
  await sharp(await readUploadedImage(originalPath, directory))
    .rotate()
    .resize({
      width: preset.maxWidth,
      withoutEnlargement: true,
    })
    .webp({
      quality: preset.quality,
      effort: 4,
    })
    .toFile(tmpPath).finally(() => { if (journal && fs.existsSync(tmpPath)) journal.created(tmpPath); });

  if (journal && nextPath !== originalPath) {
    fs.linkSync(tmpPath, nextPath);
    journal.created(nextPath);
    fs.unlinkSync(tmpPath);
  } else {
    journal?.changed(originalPath);
    fs.renameSync(tmpPath, nextPath);
  }

  if (path.resolve(originalPath) !== path.resolve(nextPath)) {
    journal?.changed(originalPath);
    removeUploadedFile(originalPath);
  }

  file.filename = nextFilename;
  file.path = nextPath;

  return {
    compressed: true,
    quality: qualityKey,
    original_size: originalSize,
    output_size: fs.statSync(nextPath).size,
  };
}

const uploadStage = Symbol('uploadStage');
const storage = multer.diskStorage({
  destination: (req, _file, cb) => cb(null, req[uploadStage]),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = allowedExts.includes(ext) ? ext : '.png';
    cb(null, `${Date.now()}-${randomUUID()}${safeExt}`);
  },
});

const receiveImage = multer({
  storage,
  limits: {
    fileSize: 12 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (!isAllowedImage(file)) {
      return cb(new Error('只允许上传 jpg、jpeg、png、gif、webp、ico 图片'));
    }

    cb(null, true);
  },
}).single('image');

function mapMediaRow(row) {
  return {
    ...row,
    size_text: formatFileSize(row.size),
    uploaded_at: row.created_at,
  };
}

function normalizeFilenameList(value) {
  if (!Array.isArray(value)) return [];

  return [...new Set(
    value
      .map((item) => safeBasename(item))
      .filter((filename) => filename && isPublicUploadFile(filename))
  )].slice(0, 100);
}

async function moveMediaToTrash(filename, force = false) {
 return mediaFileTransaction(db, uploadDir, [filePathFor(filename), trashPathFor(filename)], async (c, journal) => {
  const media = await findMedia(filename, 'active', c);

  if (!media) {
    return { filename, ok: false, reason: 'not_found' };
  }

  const refCount = await mediaReferences.countReferences(c, media.url);
  if (refCount > 0 && !force) {
    return { filename, ok: false, reason: 'referenced', ref_count: refCount };
  }

  const oldPath = filePathFor(filename);
  const nextPath = trashPathFor(filename);

  if (fs.existsSync(oldPath)) {
    if (fs.existsSync(nextPath)) {
      if (!await journal.recoveredCopy(oldPath,nextPath)) throw Object.assign(new Error('回收站已有同名文件，归属未确认，未修改任何文件。'), {status:409});
    } else {
      fs.linkSync(oldPath, nextPath);
      journal.created(nextPath);
    }
    journal.changed(oldPath);
    fs.unlinkSync(oldPath);
  }

  await c.query(
    'UPDATE media_assets SET status="trashed", deleted_at=NOW(), updated_at=CURRENT_TIMESTAMP WHERE filename=?',
    [filename]
  );

  return { filename, ok: true };
 });
}

async function restoreMediaFromTrash(filename) {
 return mediaFileTransaction(db, uploadDir, [filePathFor(filename), trashPathFor(filename)], async (c, journal) => {
  const media = await findMedia(filename, 'trashed', c);

  if (!media) {
    return { filename, ok: false, reason: 'not_found' };
  }

  const oldPath = trashPathFor(filename);
  const nextPath = filePathFor(filename);

  if (fs.existsSync(oldPath)) {
    if (fs.existsSync(nextPath)) {
      if (!await journal.recoveredCopy(oldPath,nextPath)) throw Object.assign(new Error('uploads 中已有同名文件，归属未确认，无法恢复。'), {status:409});
    } else {
      fs.linkSync(oldPath, nextPath);
      journal.created(nextPath);
    }
    journal.changed(oldPath);
    fs.unlinkSync(oldPath);
  } else if (fs.existsSync(nextPath)) {
    throw Object.assign(new Error('uploads 中已有同名文件，无法恢复。'), {status:409});
  }

  await c.query(
    'UPDATE media_assets SET status="active", deleted_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE filename=?',
    [filename]
  );

  return { filename, ok: true };
 });
}

async function permanentlyDeleteMedia(filename) {
 return mediaFileTransaction(db, uploadDir, [trashPathFor(filename)], async (c,journal) => {
  const media = await findMedia(filename, 'trashed', c);

  if (!media) {
    return { filename, ok: false, reason: 'not_found' };
  }

  journal.changed(trashPathFor(filename));
  await fs.promises.rm(trashPathFor(filename), {force:true});
  await c.query('DELETE FROM media_assets WHERE filename=? AND status="trashed"', [filename]);

  return { filename, ok: true };
 });
}

router.get('/media',routeLimiter, authRequired, contributor, async (req, res) => {
  try {
    if(isManager(req.user)||!require('../services/articleWorkflow').enabled())await syncMediaRecords();

    const status = ['active', 'trashed', 'all'].includes(req.query.status) ? req.query.status : 'active';
    const keyword = String(req.query.q || '').trim().slice(0, 255);
    const paginated = req.query.page !== undefined || req.query.pageSize !== undefined;
    let { page, pageSize } = require('../lib/listPagination').listPagination(req.query);
    const where = [];
    const params = [];
    if(require('../services/articleWorkflow').enabled()&&!isManager(req.user)){where.push('uploaded_by=?');params.push(req.user.id);}

    if (status !== 'all') {
      where.push('status=?');
      params.push(status);
    }

    if (keyword) {
      where.push('(filename LIKE ? OR display_name LIKE ? OR alt_text LIKE ? OR original_name LIKE ?)');
      params.push(...Array(4).fill(`%${keyword}%`));
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    let total;
    if (paginated) {
      const [[count]] = await db.query(`SELECT COUNT(*) AS total FROM media_assets ${whereSql}`, params);
      total = Number(count.total);
      page = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
    }
    const [rows] = await db.query(
      `
      SELECT *
      FROM media_assets
      ${whereSql}
      ORDER BY updated_at DESC, id DESC
      LIMIT ? OFFSET ?
      `,
      [...params, paginated ? pageSize : 500, paginated ? (page - 1) * pageSize : 0]
    );

    res.json(paginated ? { items: rows.map(mapMediaRow), total, page, pageSize } : rows.map(mapMediaRow));
  } catch (err) {
    console.error('[upload/media]', err);
    res.status(500).json({ message: '媒体库加载失败' });
  }
});

router.post('/media/batch/delete', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filenames = normalizeFilenameList(req.body.filenames);
    const force = req.body.force === true || req.body.force === '1';

    if (!filenames.length) {
      return res.status(400).json({ message: '请选择要删除的媒体文件' });
    }

    const results = [];

    for (const filename of filenames) {
      results.push(await moveMediaToTrash(filename, force));
    }

    const deleted = results.filter((item) => item.ok);
    const referenced = results.filter((item) => item.reason === 'referenced');

    if (referenced.length && !force) {
      return res.status(409).json({
        message: `有 ${referenced.length} 个文件仍被文章或站点设置引用，确认后可强制删除`,
        deleted,
        skipped: referenced,
        results,
      });
    }

    res.json({
      message: `已删除 ${deleted.length} 个媒体文件`,
      deleted,
      results,
    });
  } catch (err) {
    console.error('[upload/media/batch/delete]', err);
    res.status(err.status || 500).json({ message: err.status ? err.message : '批量删除失败' });
  }
});

router.post('/media/batch/restore', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filenames = normalizeFilenameList(req.body.filenames);

    if (!filenames.length) {
      return res.status(400).json({ message: '请选择要恢复的媒体文件' });
    }

    const results = [];

    for (const filename of filenames) {
      results.push(await restoreMediaFromTrash(filename));
    }

    const restored = results.filter((item) => item.ok);

    res.json({
      message: `已恢复 ${restored.length} 个媒体文件`,
      restored,
      results,
    });
  } catch (err) {
    console.error('[upload/media/batch/restore]', err);
    res.status(err.status || 500).json({ message: err.status ? err.message : '批量恢复失败' });
  }
});

router.post('/media/batch/permanent', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filenames = normalizeFilenameList(req.body.filenames);

    if (!filenames.length) {
      return res.status(400).json({ message: '请选择要彻底删除的媒体文件' });
    }

    const results = [];

    for (const filename of filenames) {
      results.push(await permanentlyDeleteMedia(filename));
    }

    const deleted = results.filter((item) => item.ok);

    res.json({
      message: `已彻底删除 ${deleted.length} 个媒体文件`,
      deleted,
      results,
    });
  } catch (err) {
    console.error('[upload/media/batch/permanent]', err);
    res.status(err.status || 500).json({ message: err.status ? err.message : '批量彻底删除失败' });
  }
});

router.put('/media/:filename', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filename = safeBasename(req.params.filename);
    const media = await findMedia(filename);

    if (!media) {
      return res.status(404).json({ message: '媒体文件不存在' });
    }

    await db.query(
      'UPDATE media_assets SET display_name=?, alt_text=? WHERE filename=?',
      [
        sanitizeDisplayText(req.body.display_name),
        sanitizeDisplayText(req.body.alt_text),
        filename,
      ]
    );

    const updated = await findMedia(filename);
    res.json(mapMediaRow(updated));
  } catch (err) {
    console.error('[upload/media/update]', err);
    res.status(500).json({ message: '媒体信息保存失败' });
  }
});

router.put('/media/:filename/rename', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filename = safeBasename(req.params.filename);
    const media = await findMedia(filename, 'active');

    if (!media) {
      return res.status(404).json({ message: '媒体文件不存在' });
    }

    const oldExt = path.extname(filename).toLowerCase();
    const requested = safeBasename(req.body.filename || '');
    const requestedExt = path.extname(requested).toLowerCase();

    if (requestedExt && requestedExt !== oldExt) {
      return res.status(400).json({ message: '改名不能修改文件类型；需要转格式请使用二次压缩' });
    }

    const nextFilename = `${sanitizeNamePart(requested || filename)}${oldExt}`;

    if (nextFilename === filename) {
      return res.json(mapMediaRow(media));
    }

    const oldPath = filePathFor(filename);
    const nextPath = filePathFor(nextFilename);

    if (!fs.existsSync(oldPath)) {
      return res.status(404).json({ message: '磁盘文件不存在' });
    }

    if (fs.existsSync(nextPath) || await findMedia(nextFilename)) {
      return res.status(409).json({ message: '目标文件名已存在' });
    }

    const updated = await mediaFileTransaction(db, uploadDir, [oldPath, nextPath], async (c, journal) => {
      if (!await findMedia(filename, 'active', c)) throw Object.assign(new Error('媒体文件不存在'), {status:404});
      if (fs.existsSync(nextPath) || await findMedia(nextFilename, null, c)) throw Object.assign(new Error('目标文件名已存在'), {status:409});
      // link() never replaces a concurrently created destination.
      fs.linkSync(oldPath, nextPath);
      journal.created(nextPath);
      journal.changed(oldPath);
      fs.unlinkSync(oldPath);
      const nextUrl = toPublicUrl(nextFilename);
      await mediaReferences.updateReferences(c, toPublicUrl(filename), nextUrl, req.user.id);
      await c.query('UPDATE media_assets SET filename=?,url=?,updated_at=CURRENT_TIMESTAMP WHERE filename=?', [nextFilename, nextUrl, filename]);
      return findMedia(nextFilename, null, c);
    });
    res.json(mapMediaRow(updated));
  } catch (err) {
    console.error('[upload/media/rename]', err);
    res.status(err.status || 500).json({ message: err.status ? err.message : '媒体文件改名失败，原文件和引用已保留。' });
  }
});

router.delete('/media/:filename', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filename = safeBasename(req.params.filename);
    const media = await findMedia(filename, 'active');

    if (!media) {
      return res.status(404).json({ message: '媒体文件不存在' });
    }

    const result = await moveMediaToTrash(filename, req.query.force === '1');

    if (result.reason === 'referenced') {
      return res.status(409).json({
        message: `该图片仍被 ${result.ref_count} 处内容引用，确认删除请再次强制删除`,
        ref_count: result.ref_count,
      });
    }

    res.json({ message: '媒体文件已移入回收站' });
  } catch (err) {
    console.error('[upload/media/delete]', err);
    res.status(err.status || 500).json({ message: err.status ? err.message : '媒体文件删除失败' });
  }
});

router.post('/media/:filename/restore', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filename = safeBasename(req.params.filename);
    const media = await findMedia(filename, 'trashed');

    if (!media) {
      return res.status(404).json({ message: '回收站中没有这个文件' });
    }

    const result = await restoreMediaFromTrash(filename);

    if (result.reason === 'target_exists') {
      return res.status(409).json({ message: 'uploads 中已有同名文件，无法恢复' });
    }

    const updated = await findMedia(filename, 'active');
    res.json(mapMediaRow(updated));
  } catch (err) {
    console.error('[upload/media/restore]', err);
    res.status(err.status || 500).json({ message: err.status ? err.message : '媒体文件恢复失败' });
  }
});

router.delete('/media/:filename/permanent', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filename = safeBasename(req.params.filename);
    const media = await findMedia(filename, 'trashed');

    if (!media) {
      return res.status(404).json({ message: '回收站中没有这个文件' });
    }

    await permanentlyDeleteMedia(filename);

    res.json({ message: '媒体文件已彻底删除' });
  } catch (err) {
    console.error('[upload/media/permanent]', err);
    res.status(err.status || 500).json({ message: err.status ? err.message : '彻底删除失败' });
  }
});

router.post('/media/:filename/recompress', authRequired, editorOrAdmin, async (req, res) => {
  try {
    const filename = safeBasename(req.params.filename);
    const media = await findMedia(filename, 'active');

    if (!media) {
      return res.status(404).json({ message: '媒体文件不存在' });
    }

    const filePath = filePathFor(filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: '磁盘文件不存在' });
    }

    const imageInfo = await getDetectedImageInfo(filePath);
    if (!imageInfo.ok) {
      return res.status(400).json({ message: '图片内容校验失败，无法压缩' });
    }

    if (!['.jpg', '.jpeg', '.png', '.webp'].includes(imageInfo.safeExt)) {
      return res.status(400).json({ message: 'gif 和 ico 暂不支持二次压缩' });
    }

    const quality = normalizeQuality(req.body.quality);
    if (quality === 'original') {
      return res.status(400).json({ message: '二次压缩请选择低/中/高，不要选择原图' });
    }

    const nextPath = filePathFor(`${path.basename(filename, path.extname(filename))}.webp`);
    const {updated, result} = await mediaFileTransaction(db, uploadDir, [filePath, nextPath], async (c, journal) => {
      const current = await findMedia(filename, 'active', c);
      if (!current) throw Object.assign(new Error('媒体文件不存在'), {status:404});
      if (nextPath !== filePath && (fs.existsSync(nextPath) || await findMedia(path.basename(nextPath), null, c))) throw Object.assign(new Error('目标文件名已存在'), {status:409});
      const file = {filename, path:filePath, size:fs.statSync(filePath).size};
      const result = await compressImageIfNeeded(file, imageInfo, quality, { journal });
      const meta = await getImageMeta(file.path, file.filename, {original_name:current.original_name, display_name:current.display_name, alt_text:current.alt_text, quality});
      await mediaReferences.updateReferences(c, current.url, meta.url, req.user.id);
      if (file.filename !== filename) await c.query('DELETE FROM media_assets WHERE filename=?', [filename]);
      await upsertMediaRecord(meta, current.uploaded_by, false, c);
      return {updated:await findMedia(file.filename, 'active', c), result};
    });

    res.json({
      ...mapMediaRow(updated),
      compressed: result.compressed,
      original_size: result.original_size,
      output_size: result.output_size,
    });
  } catch (err) {
    console.error('[upload/media/recompress]', err);
    res.status(err.status || 500).json({ message: err.status ? err.message : '二次压缩失败，原文件和引用已保留。' });
  }
});

const imageUploadError = (message, status = 400) => Object.assign(new Error(message), { status });

async function stageAndPublishImage(req, res) {
  // The uploads middleware excludes dot directories. Stage on the same filesystem so an
  // exclusive hard link can publish only a completed and verified image.
  const directory = await fs.promises.mkdtemp(path.join(uploadDir, '.upload-'));
  req[uploadStage] = directory;
  try {
    await new Promise((resolve, reject) => {
      receiveImage(req, res, error => error ? reject(imageUploadError(error.message || '图片上传失败')) : resolve());
    });
    if (!req.file) throw imageUploadError('没有收到图片文件');
    let imageInfo = { ok: false, detected: null };

    try {
      imageInfo = await getDetectedImageInfo(checkedUploadPath(req.file, directory));
    } catch (magicErr) {
      console.error('[upload] image content validation failed:', magicErr.code || 'unavailable');
    }
    if (!imageInfo.ok) throw imageUploadError('图片内容校验失败');

    const quality = normalizeQuality(req.body.quality);
    let result;
    try {
      result = await compressImageIfNeeded(req.file, imageInfo, quality, { directory });
    } catch (compressErr) {
      console.error('[upload] image compression failed:', compressErr.code || 'unavailable');
      throw imageUploadError('图片压缩失败，请换一张图片，或选择原图上传');
    }

    const stagedPath = checkedUploadPath(req.file, directory);
    const meta = await getImageMeta(stagedPath, req.file.filename, {
      original_name: sanitizeDisplayText(req.file.originalname),
      display_name: sanitizeDisplayText(path.basename(req.file.originalname, path.extname(req.file.originalname))),
      quality: result.quality,
    }, directory);
    const publicPath = filePathFor(meta.filename);

    await mediaFileTransaction(db, uploadDir, [publicPath], async (connection, journal) => {
      if (fs.existsSync(publicPath) || await findMedia(meta.filename, null, connection)) {
        throw imageUploadError('图片文件名已存在，请重新上传。', 409);
      }
      await upsertMediaRecord(meta, req.user.id, false, connection);
      await fs.promises.link(stagedPath, publicPath);
      journal.created(publicPath);
    });

    return {
      message: '上传成功',
      url: meta.url,
      filename: meta.filename,
      quality: result.quality,
      compressed: result.compressed,
      original_size: result.original_size,
      output_size: result.output_size,
    };
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true })
      .catch(error => console.warn('[upload/staging-cleanup]', error.code || 'unavailable'));
  }
}

router.post('/image', authRequired, contributor, require('express-rate-limit')({windowMs:3600000,limit:30,skip:req=>isManager(req.user)||!require('../services/articleWorkflow').enabled(),standardHeaders:true,legacyHeaders:false}), async (req, res, next) => {
  try {
    res.json(await stageAndPublishImage(req, res));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

module.exports = {
  router,
  uploadDir,
  publicFiles: express.static(uploadDir, {
    dotfiles: 'ignore',
    setHeaders: require('../lib/publicImageHeaders'),
  }),
};

