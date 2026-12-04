const pagesOrigin = 'https://mikuz12.github.io';
const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (message, status) => json({ message }, status);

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
  const [members, projects] = await Promise.all([
    rosterFor(db, team, 'members'), rosterFor(db, team, 'projects')
  ]);
  const { results: entries } = await db.prepare(
    'SELECT member_id, project_id, progress, blockers, next_steps, done, total, revision, tasks_json FROM entries WHERE week = ?'
  ).bind(week).all();
  return json({
    projects, members,
    entries: entries.map(({ tasks_json, ...entry }) => ({ ...entry, tasks: tasks_json ? JSON.parse(tasks_json) : [] }))
  });
}

async function saveEntry(db, data, team, bucket) {
  const { week, projectId, memberId, revision, tasks, progress, blockers, nextSteps } = data;
  if (!validWeek(week) || !Number.isSafeInteger(revision) || revision < 0) {
    return fail('周次、项目或版本无效。', 400);
  }
  if (![progress, blockers, nextSteps].every((value) => typeof value === 'string' && value.length <= 5000) || !progress.trim()) {
    return fail('请填写本周进展，每栏最多 5000 个字符。', 400);
  }
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > 30 || tasks.some((task) =>
    !task || typeof task.text !== 'string' || !task.text.trim() || task.text.trim().length > 200 || typeof task.done !== 'boolean'
  )) {
    return fail('请填写 1–30 项任务，每项最多 200 字，勾选已经完成的任务。', 400);
  }
  const normalizedTasks = tasks.map(({ text, done }) => ({ text: text.trim(), done }));
  const done = normalizedTasks.filter((task) => task.done).length;
  const total = normalizedTasks.length;
  const [members, projects] = await Promise.all([
    rosterFor(db, team, 'members'), rosterFor(db, team, 'projects')
  ]);
  const member = members.find((person) => person.id === memberId && person.active);
  const project = projects.find((item) => item.id === projectId && item.active);
  if (!member || !project) return fail('请选择仍在使用的成员和项目。', 400);
  const imageIds = new Set([progress, blockers, nextSteps].flatMap((field) =>
    Array.from(field.matchAll(/!\[[^\]\n]*\]\(attachment:([0-9a-f]{64})\)/g), (match) => match[1])));
  if (imageIds.size > 6) return fail('每篇周报最多上传 6 张图片。', 400);
  if (imageIds.size && (!bucket || (await Promise.all([...imageIds].map((id) => bucket.head('weekly/' + id)))).some((item) => !item))) {
    return fail('有图片尚未上传成功，请重新添加该图片。', 400);
  }
  const fields = [progress.trim(), blockers.trim(), nextSteps.trim(), done, total, JSON.stringify(normalizedTasks)];
  if (revision === 0) {
    await db.prepare('INSERT INTO members (id, name) VALUES (?, ?) ON CONFLICT (id) DO NOTHING')
      .bind(member.id, member.name).run();
  }
  const activeRoster = 'NOT EXISTS (SELECT 1 FROM members WHERE id = ? AND active = 0) ' +
    'AND NOT EXISTS (SELECT 1 FROM projects WHERE id = ? AND active = 0)';
  const result = revision === 0
    ? await db.prepare(
      'INSERT INTO entries (week, project_id, member_id, progress, blockers, next_steps, done, total, tasks_json) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ' + activeRoster + ' ON CONFLICT DO NOTHING'
    ).bind(week, projectId, member.id, ...fields, member.id, project.id).run()
    : await db.prepare(
      'UPDATE entries SET progress = ?, blockers = ?, next_steps = ?, done = ?, total = ?, tasks_json = ?, revision = revision + 1 ' +
      'WHERE week = ? AND project_id = ? AND revision = ? AND member_id = ? AND ' + activeRoster
    ).bind(...fields, week, projectId, revision, member.id, member.id, project.id).run();
  return result.meta.changes ? json({ revision: revision + 1 })
    : fail('这条进展已在另一处更新。请保留当前内容，刷新页面后再编辑。', 409);
}

const maxImageBytes = 3 * 1024 * 1024;
const imageTypes = {
  'image/png': (bytes) => [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte),
  'image/jpeg': (bytes) => bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
  'image/webp': (bytes) => String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
};

async function handleImage(request, bucket, id, trustedOrigin) {
  if (!bucket) return fail('图片存储暂时不可用。', 503);
  if (request.method === 'GET') {
    const image = await bucket.get('weekly/' + id);
    if (!image) return fail('图片不存在。', 404);
    return new Response(image.body, { headers: {
      'Content-Type': image.httpMetadata.contentType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    } });
  }
  if (request.method !== 'POST' || !trustedOrigin) return fail('请从周报页面提交图片。', 403);
  const type = request.headers.get('content-type');
  if (!Object.hasOwn(imageTypes, type)) return fail('图片须为 PNG、JPEG 或 WebP。', 415);
  if (Number(request.headers.get('content-length')) > maxImageBytes) return fail('单张图片最多 3 MB。', 413);
  const reader = request.body?.getReader();
  if (!reader) return fail('请提供图片文件。', 400);
  const chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxImageBytes) {
      await reader.cancel();
      return fail('单张图片最多 3 MB。', 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (!imageTypes[type](bytes)) return fail('图片文件与所选格式不符。', 415);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') !== id) return fail('图片标识无效。', 400);
  await bucket.put('weekly/' + id, bytes, { httpMetadata: { contentType: type } });
  return json({ id });
}

async function handleApi(request, env, url, trustedOrigin) {
  const imageId = url.pathname.match(/^\/api\/image\/([0-9a-f]{64})$/)?.[1];
  if (!imageId && !['/api/state', '/api/entry', '/api/roster'].includes(url.pathname)) return fail('页面不存在。', 404);
  if (request.method === 'OPTIONS') {
    if (!trustedOrigin) return fail('来源无效。', 403);
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'X-Workspace-Key, Content-Type',
      'Access-Control-Max-Age': '600'
    } });
  }
  if (!env.MATRIX_ACCESS_KEY || request.headers.get('x-workspace-key') !== env.MATRIX_ACCESS_KEY) {
    return fail('请使用团队填写链接打开正式周报。', 401);
  }
  if (imageId) return handleImage(request, env.BUCKET, imageId, trustedOrigin);
  if (!env.DB || !env.MATRIX_TEAM) return fail('共享周报暂时不可用。', 503);
  const team = JSON.parse(env.MATRIX_TEAM);
  if (url.pathname === '/api/state' && request.method === 'GET') {
    const week = url.searchParams.get('week');
    return validWeek(week) ? getState(env.DB, week, team) : fail('周次格式无效。', 400);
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
    if (trusted) response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Vary', 'Origin');
    return response;
  }
};
