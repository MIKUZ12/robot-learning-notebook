const sections = new Map([
  ['本周任务', 'tasks'], ['本周进展', 'progress'], ['问题与风险', 'blockers'], ['下周计划', 'nextSteps']
]);
const metadataKeys = new Set(['week', 'member', 'project']);
const imageKey = /^[0-9a-f]{64}$/;

export function attachmentId(value) {
  return value.startsWith('attachment:') && imageKey.test(value.slice(11)) ? value.slice(11) : null;
}

export function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function markdownLinks(value) {
  return value.matchAll(/(!?)\[([^\]\n]{0,300})\]\(([^)\s]+)\)/g);
}

export function markdownMedia(value) {
  const markedVideo = value.startsWith('video:');
  const target = markedVideo ? value.slice(6) : value;
  const id = attachmentId(target);
  const url = httpsUrl(target);
  const video = markedVideo || Boolean(url && /\.(mp4|webm)$/i.test(new URL(url).pathname));
  return id || url ? { kind: video ? 'video' : 'image', id, url } : null;
}

export function parseWeeklyMarkdown(source) {
  if (source.length > 25000) throw new Error('Markdown 文件过长，请按指南缩短内容。');
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split('\n');
  const end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end < 2) throw new Error('文件开头需要用两个 --- 包住 week、member 和 project。');
  const meta = new Map();
  for (const line of lines.slice(1, end)) {
    const match = line.match(/^(week|member|project):\s*(.*)$/);
    if (!match || meta.has(match[1])) throw new Error('元信息只能包含 week、member 和 project，各写一次。');
    let value = match[2].trim();
    if (value.startsWith('"')) {
      try { value = JSON.parse(value); }
      catch { throw new Error('请检查元信息中的引号。'); }
    }
    if (typeof value !== 'string' || !value.trim()) throw new Error('请填写完整的周次、成员和项目。');
    meta.set(match[1], value.trim());
  }
  if (meta.size !== metadataKeys.size) throw new Error('请填写完整的周次、成员和项目。');
  const week = meta.get('week');
  const date = new Date(week + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || Number.isNaN(date.valueOf()) ||
      date.getUTCDay() !== 1 || date.toISOString().slice(0, 10) !== week) {
    throw new Error('week 必须是当周周一，格式为 YYYY-MM-DD。');
  }
  const content = new Map();
  let current;
  let fence;
  for (const line of lines.slice(end + 1)) {
    const marker = line.trim().match(/^(\x60{3,}|~{3,})/);
    if (marker && (!fence || marker[1][0] === fence)) {
      fence = fence ? undefined : marker[1][0];
    } else if (!fence && line.startsWith('## ')) {
      current = sections.get(line.slice(3).trim());
      if (!current || content.has(current)) throw new Error('请按指南使用四个固定二级标题，每个标题只写一次。');
      content.set(current, []);
      continue;
    }
    if (current) content.get(current).push(line);
    else if (line.trim()) throw new Error('元信息下方请从「## 本周任务」开始。');
  }
  const rows = (content.get('tasks') ?? []).filter((line) => line.trim()).map((line) => {
    const item = line.match(/^\s*-\s+\[([ xX])\]\s+(.+?)\s*$/);
    if (!item || item[2].length > 200) throw new Error('任务须用 - [ ] 或 - [x] 开头，每项最多 200 字。');
    return { text: item[2], done: item[1].toLowerCase() === 'x' };
  });
  if (!rows.length || rows.length > 30) throw new Error('请填写 1–30 项本周任务。');
  const report = { week, member: meta.get('member'), project: meta.get('project'), tasks: rows };
  for (const name of ['progress', 'blockers', 'nextSteps']) {
    report[name] = (content.get(name) ?? []).join('\n').trim();
    if (report[name].length > 5000) throw new Error('每个正文栏目最多 5000 字。');
    for (const [, image, , url] of markdownLinks(report[name])) {
      if (image && !markdownMedia(url)?.url) throw new Error('Markdown 图片或视频请用 HTTPS 地址。本地文件可在导入后插入。');
    }
  }
  if (!report.progress) throw new Error('请填写「## 本周进展」。');
  return report;
}
