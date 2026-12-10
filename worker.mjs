const pagesOrigin = 'https://mikuz12.github.io';
const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (message, status) => json({ message }, status);
const entryColumns = 'week, project_id, member_id, progress, blockers, next_steps, done, total, tasks_json';

function validWeek(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.valueOf()) && date.getUTCDay() === 1 && date.toISOString().slice(0, 10) === value;
}

const rosterColumns = {
  members: ['name', 'active'],
  projects: ['name', 'description', 'active']
};

async function rosterFor(db, team, kind) {
  const columns = rosterColumns[kind].join(', ');
  const { results } = await db.prepare(
    'SELECT id, ' + columns + ', roster_revision AS revision FROM ' + kind
  ).all();
  const roster = new Map(team[kind].map((item) => [item.id, { ...item, active: true, revision: 0 }]));
  for (const item of results) roster.set(item.id, { ...item, active: item.active === 1 });
  return [...roster.values()];
}

async function saveRoster(db, data, team) {
  const { kind, id, revision, active } = data;
  if (!Object.hasOwn(rosterColumns, kind) || typeof id !== 'string' ||
      !Number.isSafeInteger(revision) || revision < 0 || typeof active !== 'boolean' || (!id && !active)) {
    return fail('成员或项目设置无效。', 400);
  }
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (!name || name.length > 64 || description.length > 180) {
    return fail('请填写名称（最多 64 字），项目说明最多 180 字。', 400);
  }
  if (id) {
    const existing = (await rosterFor(db, team, kind)).find((item) => item.id === id);
    if (!existing) return fail('找不到这项记录。', 404);
    if (existing.revision !== revision) return fail('名单已更新，请刷新后再试。', 409);
  }
  const itemId = id || crypto.randomUUID();
  const columns = rosterColumns[kind];
  const item = { name, description, active: Number(active) };
  const result = await db.prepare(
    'INSERT INTO ' + kind + ' (id, ' + columns.join(', ') + ', roster_revision) ' +
    'VALUES (' + Array(columns.length + 2).fill('?').join(', ') + ') ON CONFLICT (id) DO UPDATE SET ' +
    columns.map((column) => column + ' = excluded.' + column).join(', ') +
    ', roster_revision = excluded.roster_revision WHERE ' + kind + '.roster_revision = ?'
  ).bind(itemId, ...columns.map((column) => item[column]), revision + 1, revision).run();
  return result.meta.changes ? json({ id: itemId }) : fail('名单已更新，请刷新后再试。', 409);
}

async function getState(db, week, team) {
  const [members, projects, { results: stars }, { results: entries }, { results: deletedEntries }] = await Promise.all([
    rosterFor(db, team, 'members'),
    rosterFor(db, team, 'projects'),
    db.prepare('SELECT project_id FROM project_stars').all(),
    db.prepare('SELECT ' + entryColumns + ', revision FROM entries WHERE week = ?').bind(week).all(),
    db.prepare(
      "SELECT id, member_id, project_id, substr(progress, 1, 120) AS summary, replace(deleted_at, ' ', 'T') || 'Z' AS deletedAt " +
      'FROM deleted_entries WHERE week = ? ORDER BY deleted_at DESC, id'
    ).bind(week).all()
  ]);
  const starredProjects = new Set(stars.map(({ project_id }) => project_id));
  return json({
    projects: projects.map((project) => ({ ...project, starred: starredProjects.has(project.id) })),
    members, deletedEntries,
    entries: entries.map(({ tasks_json, ...entry }) => ({ ...entry, tasks: tasks_json ? JSON.parse(tasks_json) : [] }))
  });
}

const projectTodoFields = 'id, text, done, revision';
const projectStillActive = 'NOT EXISTS (SELECT 1 FROM projects WHERE id = ? AND active = 0)';

async function getProjectTodos(db, team, projectId) {
  const projects = await rosterFor(db, team, 'projects');
  if (!projects.some((project) => project.id === projectId)) return fail('找不到这个项目。', 404);
  const { results } = await db.prepare(
    'SELECT ' + projectTodoFields + ' FROM project_todos WHERE project_id = ? ORDER BY created_at, rowid'
  ).bind(projectId).all();
  return json({ todos: results.map((todo) => ({ ...todo, done: todo.done === 1 })) });
}

async function updateProject(db, data, team) {
  const { projectId, action, starred, id, revision, done } = data;
  const projects = await rosterFor(db, team, 'projects');
  if (!projects.some((project) => project.id === projectId && project.active)) {
    return fail('请选择正在使用的项目。', 404);
  }
  if (action === 'star') {
    if (typeof starred !== 'boolean') return fail('星标状态无效。', 400);
    if (starred) {
      await db.prepare('INSERT OR IGNORE INTO project_stars (project_id) SELECT ? WHERE ' + projectStillActive)
        .bind(projectId, projectId).run();
    } else {
      await db.prepare('DELETE FROM project_stars WHERE project_id = ? AND ' + projectStillActive)
        .bind(projectId, projectId).run();
    }
    return json({ projectId });
  }
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !Number.isSafeInteger(revision) || revision < 0) {
    return fail('待办标识或版本无效。', 400);
  }
  const conflict = '待办已在另一处更新或删除，请刷新后再试。';
  if (action === 'delete') {
    const result = await db.prepare(
      'DELETE FROM project_todos WHERE id = ? AND project_id = ? AND revision = ? AND ' + projectStillActive
    ).bind(id, projectId, revision, projectId).run();
    return result.meta.changes ? json({ id }) : fail(conflict, 409);
  }
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  if (action !== 'save' || !text || text.length > 200 || typeof done !== 'boolean') {
    return fail('请填写待办内容（最多 200 字）。', 400);
  }
  if (revision === 0) {
    const saved = await db.prepare(
      'INSERT INTO project_todos (id, project_id, text, done) SELECT ?, ?, ?, ? WHERE ' + projectStillActive +
      ' ON CONFLICT (id) DO NOTHING RETURNING id'
    ).bind(id, projectId, text, Number(done), projectId).first();
    if (saved) return json(saved);
    const existing = await db.prepare(
      'SELECT id FROM project_todos WHERE id = ? AND project_id = ? AND text = ? AND done = ? AND revision = 1'
    ).bind(id, projectId, text, Number(done)).first();
    return existing ? json(existing) : fail(conflict, 409);
  }
  const result = await db.prepare(
    'UPDATE project_todos SET text = ?, done = ?, revision = revision + 1 ' +
    'WHERE id = ? AND project_id = ? AND revision = ? AND ' + projectStillActive
  ).bind(text, Number(done), id, projectId, revision, projectId).run();
  return result.meta.changes ? json({ id }) : fail(conflict, 409);
}

async function updateTrash(db, data) {
  const { action, week } = data;
  if (!validWeek(week)) return fail('周次格式无效。', 400);
  if (action === 'delete') {
    const { memberId, projectId, revision } = data;
    if (typeof memberId !== 'string' || typeof projectId !== 'string' || !Number.isSafeInteger(revision) || revision < 1) {
      return fail('请选择要删除的周报。', 400);
    }
    const id = crypto.randomUUID();
    const key = [week, projectId, memberId, revision];
    const exactEntry = 'week = ? AND project_id = ? AND member_id = ? AND revision = ?';
    // Save a recovery copy and remove the live row in one transaction.
    const [, removed] = await db.batch([
      db.prepare(
        'INSERT INTO deleted_entries (id, ' + entryColumns + ', revision) SELECT ?, ' +
        entryColumns + ', revision FROM entries WHERE ' + exactEntry
      ).bind(id, ...key),
      db.prepare(
        'DELETE FROM entries WHERE ' + exactEntry + ' AND EXISTS (SELECT 1 FROM deleted_entries WHERE id = ?)'
      ).bind(...key, id)
    ]);
    return removed.meta.changes ? json({ id }) : fail('这条周报已更新或删除，请刷新后再试。', 409);
  }
  if (action !== 'restore' || typeof data.id !== 'string' || !/^[a-f0-9-]{36}$/.test(data.id)) {
    return fail('请选择要恢复的周报。', 400);
  }
  try {
    // A conflicting live report aborts this whole batch, leaving its recovery copy in the trash.
    const [restored] = await db.batch([
      db.prepare(
        'INSERT INTO entries (' + entryColumns + ', revision) SELECT ' + entryColumns +
        ', (SELECT MAX(other.revision) + 1 FROM deleted_entries AS other WHERE other.week = report.week ' +
        'AND other.member_id = report.member_id AND other.project_id = report.project_id) ' +
        'FROM deleted_entries AS report WHERE id = ? AND week = ?'
      ).bind(data.id, week),
      db.prepare('DELETE FROM deleted_entries WHERE id = ? AND week = ?').bind(data.id, week)
    ]);
    return restored.meta.changes ? json({ id: data.id }) : fail('这条已删除的周报找不到。', 404);
  } catch (error) {
    if (error.message.includes('UNIQUE constraint failed: entries.')) {
      return fail('同一成员和项目已有周报。先删除现有周报，再恢复这一条。', 409);
    }
    throw error;
  }
}

async function saveEntry(db, data, team, bucket) {
  const { week, projectId, memberId, revision, tasks, progress, blockers, nextSteps } = data;
  if (!validWeek(week) || !Number.isSafeInteger(revision) || revision < 0) {
    return fail('周次、项目或版本无效。', 400);
  }
  if (![progress, blockers, nextSteps].every((value) => typeof value === 'string' && value.length <= 5000) || !progress.trim()) {
    return fail('请填写本周进展，每栏最多 5000 个字符。', 400);
  }
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > 30) {
    return fail('请填写 1–30 项任务。', 400);
  }
  const normalizedTasks = [];
  for (const task of tasks) {
    const value = task?.progress === undefined && typeof task?.done === 'boolean'
      ? Number(task.done) * 100 : task?.progress;
    if (typeof task?.text !== 'string' || !task.text.trim() || task.text.trim().length > 200 ||
        !Number.isInteger(value) || value < 0 || value > 100) {
      return fail('每项任务最多 200 字，进度须为 0–100 的整数。', 400);
    }
    normalizedTasks.push({ text: task.text.trim(), done: value === 100, progress: value });
  }
  const done = normalizedTasks.filter((task) => task.done).length;
  const total = normalizedTasks.length;
  const [members, projects] = await Promise.all([
    rosterFor(db, team, 'members'), rosterFor(db, team, 'projects')
  ]);
  const member = members.find((person) => person.id === memberId && person.active);
  const project = projects.find((item) => item.id === projectId && item.active);
  if (!member || !project) return fail('请选择仍在使用的成员和项目。', 400);
  if (revision > 0 && tasks.some((task) => task.progress === undefined)) {
    const existing = await db.prepare(
      'SELECT tasks_json FROM entries WHERE week = ? AND member_id = ? AND project_id = ? AND revision = ?'
    ).bind(week, memberId, projectId, revision).first();
    if (existing?.tasks_json && JSON.parse(existing.tasks_json).some((task) => task.progress > 0 && task.progress < 100)) {
      return fail('这条周报已使用百分比进度。请保留本次输入，刷新页面后再保存。', 409);
    }
  }
  const media = new Map([progress, blockers, nextSteps].flatMap((field) =>
    Array.from(field.matchAll(/!\[[^\]\n]{0,300}\]\((video:)?attachment:([0-9a-f]{64})\)/g),
      (match) => [match[2], match[1] ? 'video/' : 'image/'])));
  const references = [...media];
  for (let index = 0; index < references.length; index += 4) {
    if (!bucket) return fail('附件存储暂时不可用。', 503);
    const available = await Promise.all(references.slice(index, index + 4).map(async ([id, type]) => {
      const stored = await bucket.head('weekly/' + id);
      return stored?.httpMetadata?.contentType?.startsWith(type);
    }));
    if (available.some((item) => !item)) return fail('有附件尚未上传或格式不匹配，请重新添加。', 400);
  }
  const fields = [progress.trim(), blockers.trim(), nextSteps.trim(), done, total, JSON.stringify(normalizedTasks)];
  if (revision === 0) {
    await db.prepare('INSERT INTO members (id, name) VALUES (?, ?) ON CONFLICT (id) DO NOTHING')
      .bind(member.id, member.name).run();
  }
  const activeRoster = 'NOT EXISTS (SELECT 1 FROM members WHERE id = ? AND active = 0) ' +
    'AND NOT EXISTS (SELECT 1 FROM projects WHERE id = ? AND active = 0)';
  const saved = revision === 0
    ? await db.prepare(
      'INSERT INTO entries (' + entryColumns + ', revision) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT MAX(revision) FROM deleted_entries ' +
      'WHERE week = ? AND project_id = ? AND member_id = ?), 0) + 1 WHERE ' + activeRoster +
      ' ON CONFLICT DO NOTHING RETURNING revision'
    ).bind(week, projectId, member.id, ...fields, week, projectId, member.id, member.id, project.id).first()
    : await db.prepare(
      'UPDATE entries SET progress = ?, blockers = ?, next_steps = ?, done = ?, total = ?, tasks_json = ?, revision = revision + 1 ' +
      'WHERE week = ? AND project_id = ? AND revision = ? AND member_id = ? AND ' + activeRoster + ' RETURNING revision'
    ).bind(...fields, week, projectId, revision, member.id, member.id, project.id).first();
  return saved ? json(saved)
    : fail('这条周报已在另一处更新或删除。请保留当前内容，刷新页面后再编辑。', 409);
}

const mediaTypes = {
  'image/png': (bytes) => [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte),
  'image/jpeg': (bytes) => bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
  'image/webp': (bytes) => ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP',
  'image/gif': (bytes) => ['GIF87a', 'GIF89a'].includes(ascii(bytes, 0, 6)),
  'video/mp4': (bytes) => ascii(bytes, 4, 8) === 'ftyp',
  'video/webm': (bytes) => [26, 69, 223, 163].every((byte, index) => bytes[index] === byte)
};
const videoPartBytes = 8 * 1024 * 1024;
const maxVideoBytes = 250 * 1024 * 1024;
const mediaLinkSeconds = 4 * 60 * 60;
const mediaKey = (id) => 'weekly/' + id;
const isVideoType = (type) => type === 'video/mp4' || type === 'video/webm';
const hex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
const encode = (value) => new TextEncoder().encode(value);

function mediaSigningKey(secret) {
  return crypto.subtle.importKey('raw', encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signMediaLink(secret, fields, claims = {}) {
  const expires = Math.floor(Date.now() / 1000) + mediaLinkSeconds;
  const signature = await crypto.subtle.sign('HMAC', await mediaSigningKey(secret), encode(JSON.stringify([...fields, expires])));
  return new URLSearchParams({ ...claims, expires, signature: hex(signature) });
}

async function verifyMediaLink(secret, params, fields) {
  const expires = Number(params.get('expires'));
  const signature = params.get('signature');
  const now = Math.floor(Date.now() / 1000);
  if (!secret || !Number.isSafeInteger(expires) || expires < now || expires > now + mediaLinkSeconds ||
      !/^[a-f0-9]{64}$/.test(signature ?? '')) return false;
  const bytes = Uint8Array.from(signature.match(/../g), (byte) => parseInt(byte, 16));
  return crypto.subtle.verify('HMAC', await mediaSigningKey(secret), bytes, encode(JSON.stringify([...fields, expires])));
}

function ascii(bytes, start, end) {
  return String.fromCharCode(...bytes.subarray(start, end));
}

async function readMedia(request, maxBytes) {
  const advertised = request.headers.get('content-length');
  if (advertised !== null) {
    if (Number(advertised) > maxBytes) return null;
    const bytes = new Uint8Array(await request.arrayBuffer());
    return bytes.byteLength <= maxBytes ? bytes : null;
  }
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function mediaRange(value, size) {
  if (value === null) return null;
  const match = value.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || (!match[1] && !match[2])) return false;
  const [, first, last] = match;
  if (!first && Number(last) === 0) return false;
  const start = first ? Number(first) : Math.max(size - Number(last), 0);
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return Number.isSafeInteger(start) && start >= 0 && start <= end ? { offset: start, length: end - start + 1 } : false;
}

async function serveMedia(request, bucket, id) {
  const key = mediaKey(id);
  const head = await bucket.head(key);
  if (!head) return fail('附件不存在。', 404);
  const headers = {
    'Content-Type': head.httpMetadata.contentType,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'Content-Length': String(head.size)
  };
  if (request.method === 'HEAD') return new Response(null, { headers });
  const range = mediaRange(request.headers.get('range'), head.size);
  if (range === false) return new Response(null, { status: 416, headers: {
    'Content-Range': 'bytes */' + head.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store'
  } });
  const stored = await bucket.get(key, range ? { range } : undefined);
  if (!stored) return fail('附件不存在。', 404);
  if (!range) return new Response(stored.body, { headers });
  headers['Content-Length'] = String(range.length);
  headers['Content-Range'] = 'bytes ' + range.offset + '-' + (range.offset + range.length - 1) + '/' + head.size;
  return new Response(stored.body, { headers, status: 206 });
}

async function handleMedia(request, bucket, id, trustedOrigin) {
  if (!bucket) return fail('附件存储暂时不可用。', 503);
  if (request.method === 'GET' || request.method === 'HEAD') return serveMedia(request, bucket, id);
  if (request.method !== 'POST' || !trustedOrigin) return fail('请从周报页面上传附件。', 403);
  if (!request.body) return fail('请选择要上传的文件。', 400);
  const type = request.headers.get('content-type');
  if (!Object.hasOwn(mediaTypes, type)) return fail('图片支持 PNG、JPEG、WebP、GIF，视频支持 MP4、WebM。', 415);
  const size = type.startsWith('video/') ? 25 : 10;
  const bytes = await readMedia(request, size * 1024 * 1024);
  if (!bytes) return fail('单个文件最多 ' + size + ' MB。', 413);
  if (!mediaTypes[type](bytes)) return fail('文件内容与所选格式不符。', 415);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (hex(hash) !== id) return fail('附件标识无效。', 400);
  await bucket.put(mediaKey(id), bytes, { httpMetadata: { contentType: type } });
  return json({ id });
}

async function videoJson(request) {
  if (!request.body || !request.headers.get('content-type')?.startsWith('application/json')) return null;
  const bytes = await readMedia(request, 8192);
  if (!bytes) return null;
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return null; }
}

function validVideoUpload(size, type) {
  return Number.isSafeInteger(size) && size > 25 * 1024 * 1024 && size <= maxVideoBytes && isVideoType(type);
}

async function handleVideoUpload(request, env, id, action, params, trustedOrigin) {
  if (request.method !== 'POST' || !trustedOrigin) return fail('请从周报页面上传视频。', 403);
  const bucket = env.BUCKET;
  if (!bucket) return fail('附件存储暂时不可用。', 503);
  const key = mediaKey(id);
  if (action === 'start') {
    const { size, type } = await videoJson(request) ?? {};
    if (!validVideoUpload(size, type)) return fail('视频支持 MP4、WebM，每段最多 250 MB。', 400);
    const existing = await bucket.head(key);
    if (existing) {
      return existing.size === size && existing.httpMetadata.contentType === type
        ? json({ complete: true }) : fail('附件标识已被使用，请重新添加视频。', 409);
    }
    const { uploadId } = await bucket.createMultipartUpload(key, { httpMetadata: { contentType: type } });
    const fields = ['upload', id, uploadId, size, type];
    const query = await signMediaLink(env.MATRIX_ACCESS_KEY, fields, { uploadId, size, type });
    return json({ query: query.toString(), partBytes: videoPartBytes });
  }
  const uploadId = params.get('uploadId');
  const size = Number(params.get('size'));
  const type = params.get('type');
  if (!uploadId || uploadId.length > 1024 || !validVideoUpload(size, type) ||
      !await verifyMediaLink(env.MATRIX_ACCESS_KEY, params, ['upload', id, uploadId, size, type])) {
    return fail('视频上传已失效，请重新保存。', 403);
  }
  const upload = bucket.resumeMultipartUpload(key, uploadId);
  if (action === 'abort') {
    await upload.abort();
    return json({ id });
  }
  const count = Math.ceil(size / videoPartBytes);
  if (action === 'part') {
    const number = Number(params.get('number'));
    if (!Number.isInteger(number) || number < 1 || number > count || !request.body) return fail('视频分片无效。', 400);
    const length = Math.min(videoPartBytes, size - (number - 1) * videoPartBytes);
    const bytes = await readMedia(request, length);
    if (bytes?.length !== length) return fail('视频分片大小不匹配。', 400);
    if (number === 1 && !mediaTypes[type](bytes)) return fail('文件内容与所选视频格式不符。', 415);
    return json(await upload.uploadPart(number, bytes));
  }
  const { parts } = await videoJson(request) ?? {};
  if (!Array.isArray(parts) || parts.length !== count || parts.some((part, index) =>
    part?.partNumber !== index + 1 || typeof part.etag !== 'string' || !part.etag || part.etag.length > 128
  )) return fail('视频分片尚未传完。', 400);
  const existing = await bucket.head(key);
  if (!existing) await upload.complete(parts);
  else {
    await upload.abort().catch(() => {});
    if (existing.size !== size || existing.httpMetadata.contentType !== type) return fail('附件标识已被使用。', 409);
  }
  return json({ id });
}

async function handleApi(request, env, url, trustedOrigin) {
  const mediaId = url.pathname.match(/^\/api\/(?:image|media)\/([0-9a-f]{64})$/)?.[1];
  const videoUrlId = url.pathname.match(/^\/api\/video\/([0-9a-f]{64})\/play$/)?.[1];
  const upload = url.pathname.match(/^\/api\/video\/([0-9a-f]{64})\/(start|part|finish|abort)$/);
  if (!mediaId && !videoUrlId && !upload &&
      !['/api/state', '/api/entry', '/api/roster', '/api/trash', '/api/project'].includes(url.pathname)) return fail('页面不存在。', 404);
  if (request.method === 'OPTIONS') {
    if (!trustedOrigin) return fail('来源无效。', 403);
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'X-Workspace-Key, Content-Type, Range',
      'Access-Control-Max-Age': '600'
    } });
  }
  if (!env.MATRIX_ACCESS_KEY || request.headers.get('x-workspace-key') !== env.MATRIX_ACCESS_KEY) {
    const signedRead = mediaId && (request.method === 'GET' || request.method === 'HEAD') &&
      await verifyMediaLink(env.MATRIX_ACCESS_KEY, url.searchParams, ['play', mediaId]);
    if (!signedRead) return fail('请使用团队填写链接打开正式周报。', 401);
  }
  if (mediaId) return handleMedia(request, env.BUCKET, mediaId, trustedOrigin);
  if (videoUrlId && request.method === 'GET') {
    const stored = await env.BUCKET?.head(mediaKey(videoUrlId));
    if (!isVideoType(stored?.httpMetadata?.contentType)) return fail('视频不存在。', 404);
    const query = await signMediaLink(env.MATRIX_ACCESS_KEY, ['play', videoUrlId]);
    return json({ path: '/api/media/' + videoUrlId + '?' + query });
  }
  if (videoUrlId) return fail('无效请求方法。', 405);
  if (upload) return handleVideoUpload(request, env, upload[1], upload[2], url.searchParams, trustedOrigin);
  if (!env.DB || !env.MATRIX_TEAM) return fail('共享周报暂时不可用。', 503);
  const team = JSON.parse(env.MATRIX_TEAM);
  if (url.pathname === '/api/state' && request.method === 'GET') {
    const week = url.searchParams.get('week');
    return validWeek(week) ? getState(env.DB, week, team) : fail('周次格式无效。', 400);
  }
  if (url.pathname === '/api/project' && request.method === 'GET') {
    return getProjectTodos(env.DB, team, url.searchParams.get('projectId'));
  }
  if (url.pathname === '/api/state' || request.method !== 'POST') return fail('无效请求方法。', 405);
  if (!trustedOrigin || !request.headers.get('content-type')?.startsWith('application/json')) {
    return fail('请从周报页面提交。', 403);
  }
  const body = await request.text();
  if (body.length > 100000) return fail('提交内容过长。', 413);
  let data;
  try { data = JSON.parse(body); }
  catch { return fail('提交格式无效。', 400); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('提交格式无效。', 400);
  if (url.pathname === '/api/trash') return updateTrash(env.DB, data);
  if (url.pathname === '/api/project') return updateProject(env.DB, data, team);
  return url.pathname === '/api/roster' ? saveRoster(env.DB, data, team) : saveEntry(env.DB, data, team, env.BUCKET);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const trusted = origin === url.origin || origin === pagesOrigin
      || (Boolean(env.MATRIX_FRONTEND_ORIGIN) && origin === env.MATRIX_FRONTEND_ORIGIN);
    let response;
    try {
      response = await handleApi(request, env, url, trusted);
    } catch {
      response = fail('暂时无法读取或保存进展，请稍后重试。', 500);
    }
    if (trusted) {
      response.headers.set('Access-Control-Allow-Origin', origin);
      response.headers.set('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length');
    }
    response.headers.set('Vary', 'Origin');
    return response;
  }
};
