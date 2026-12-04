const pagesOrigin = 'https://mikuz12.github.io';
const types = { '/': 'text/html; charset=utf-8', '/style.css': 'text/css; charset=utf-8', '/app.js': 'text/javascript; charset=utf-8', '/arm.jpg': 'image/jpeg' };
const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (message, status) => json({ message }, status);

function validWeek(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.valueOf()) && date.getUTCDay() === 1 && date.toISOString().slice(0, 10) === value;
}

async function membersFor(db, team) {
  const { results } = await db.prepare('SELECT id, name FROM members').all();
  const members = new Map(team.members.map((person) => [person.id, person]));
  for (const person of results) members.set(person.id, person);
  return [...members.values()];
}

async function getState(db, week, team) {
  const members = await membersFor(db, team);
  const { results: entries } = await db.prepare(
    'SELECT member_id, project_id, progress, blockers, next_steps, done, total, revision FROM entries WHERE week = ?'
  ).bind(week).all();
  return json({ projects: team.projects, members, entries });
}

async function saveEntry(db, data, team) {
  const { week, projectId, memberId, revision, done, total, progress, blockers, nextSteps } = data;
  if (!validWeek(week) || !team.projects.some((project) => project.id === projectId) || !Number.isSafeInteger(revision) || revision < 0) {
    return fail('周次、项目或版本无效。', 400);
  }
  if (![progress, blockers, nextSteps].every((value) => typeof value === 'string' && value.length <= 5000) || !progress.trim()) {
    return fail('请填写本周进展，每栏最多 5000 个字符。', 400);
  }
  const unscored = done === null && total === null;
  if (!unscored && (!Number.isSafeInteger(done) || !Number.isSafeInteger(total) || done < 0 || total < 1 || done > total || total > 10000)) {
    return fail('任务数须为整数，且 0 ≤ 已完成 ≤ 计划任务数（1–10000）。', 400);
  }
  const member = (await membersFor(db, team)).find((person) => person.id === memberId);
  if (!member) return fail('请选择团队中的成员。', 400);
  const fields = [progress.trim(), blockers.trim(), nextSteps.trim(), done, total];
  if (revision === 0) {
    await db.prepare('INSERT INTO members (id, name) VALUES (?, ?) ON CONFLICT (id) DO NOTHING')
      .bind(member.id, member.name).run();
  }
  const result = revision === 0
    ? await db.prepare(
      'INSERT INTO entries (week, project_id, member_id, progress, blockers, next_steps, done, total) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING'
    ).bind(week, projectId, member.id, ...fields).run()
    : await db.prepare(
      'UPDATE entries SET progress = ?, blockers = ?, next_steps = ?, done = ?, total = ?, revision = revision + 1 ' +
      'WHERE week = ? AND project_id = ? AND revision = ? AND member_id = ?'
    ).bind(...fields, week, projectId, revision, member.id).run();
  return result.meta.changes ? json({ revision: revision + 1 })
    : fail('这条进展已在另一处更新。请保留当前内容，刷新页面后再编辑。', 409);
}

async function handleApi(request, env, url, trustedOrigin) {
  if (url.pathname === '/favicon.ico') return new Response(null, { status: 204 });
  if (!['/api/state', '/api/entry'].includes(url.pathname)) return fail('页面不存在。', 404);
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
  if (!env.DB || !env.MATRIX_TEAM) return fail('共享周报暂时不可用。', 503);
  const team = JSON.parse(env.MATRIX_TEAM);
  if (url.pathname === '/api/state' && request.method === 'GET') {
    const week = url.searchParams.get('week');
    return validWeek(week) ? getState(env.DB, week, team) : fail('周次格式无效。', 400);
  }
  if (url.pathname !== '/api/entry' || request.method !== 'POST') return fail('无效请求方法。', 405);
  if (!trustedOrigin || !request.headers.get('content-type')?.startsWith('application/json')) {
    return fail('请从周报页面提交。', 403);
  }
  const body = await request.text();
  if (body.length > 100000) return fail('提交内容过长。', 413);
  let data;
  try { data = JSON.parse(body); }
  catch { return fail('提交格式无效。', 400); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('提交格式无效。', 400);
  return saveEntry(env.DB, data, team);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (Object.hasOwn(assets, path) && request.method === 'GET') {
      const body = path === '/arm.jpg' ? Uint8Array.from(atob(assets[path]), (char) => char.charCodeAt(0)) : assets[path];
      return new Response(body, { headers: {
        'Content-Type': types[path], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache'
      } });
    }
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
