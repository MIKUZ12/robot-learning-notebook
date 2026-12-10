import { httpsUrl, markdownLinks, markdownMedia, parseWeeklyMarkdown } from './weekly-format.js';

const main = document.querySelector('main');
const nav = document.querySelector('#navigation');
const topbar = document.querySelector('.topbar');
const backToMatrix = document.querySelector('#back-to-matrix');
const editor = document.querySelector('#editor');
const form = document.querySelector('#editor-form');
const fields = document.querySelector('#form-fields');
const formMessage = document.querySelector('#form-message');
const modeLabel = document.querySelector('#mode-label');
const teamLinkControl = document.querySelector('#team-link-control');
const teamLinkDialog = document.querySelector('#team-link-dialog');
const teamLinkInput = document.querySelector('#team-link-input');
const teamLinkMessage = document.querySelector('#team-link-message');
const toolbar = document.querySelector('.toolbar');
const weekPicker = document.querySelector('#week-picker');
const write = document.querySelector('#write');
const markdownFile = document.querySelector('#markdown-file');
const mediaFiles = document.querySelector('#media-files');
const mediaObjectUrls = new Map();
const loadingMedia = new WeakSet();
const editorRanges = new WeakMap();
const reportBodyNames = ['progress', 'blockers', 'nextSteps'];
const caretMarker = '\u200b';
const mediaTypes = {
  image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
  video: ['video/mp4', 'video/webm']
};
const megabyte = 1024 * 1024;
const singleVideoLimit = 25 * megabyte;
const videoLimit = 250;
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
let mediaPickerTarget;
let localDatabase;
const personPicker = document.querySelector('#person-picker');
const keyStorage = 'robot-notebook-team-key';
const personStorage = 'robot-notebook-team-member';
const inviteKey = (hash) => hash.match(/^#team=([a-f0-9]{64})$/)?.[1];
const linkKey = inviteKey(location.hash);
if (linkKey) sessionStorage.setItem(keyStorage, linkKey);
const workspaceKey = sessionStorage.getItem(keyStorage);
const pageUrl = new URL(location.href);
if (workspaceKey) {
  pageUrl.searchParams.set('workspace', 'team');
  if (linkKey) pageUrl.hash = 'matrix';
  if (pageUrl.href !== location.href) history.replaceState(null, '', pageUrl);
}
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const apiOrigin = isLocal ? '' : 'https://robot-learning-notebook.speedyclover64.chatgpt.site';
const urlParams = pageUrl.searchParams;
const needsTeamLink = !workspaceKey && urlParams.get('workspace') === 'team';
const dateParts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
const format = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });

function dateAt(iso) { return new Date(iso + 'T00:00:00Z'); }
function iso(date) { return date.toISOString().slice(0, 10); }
function offset(date, days) { return new Date(date.getTime() + days * 86400000); }
function monday(date) { return offset(date, -((date.getUTCDay() + 6) % 7)); }
const currentWeek = iso(monday(dateAt(dateParts.format(new Date()))));
const initialWeek = urlParams.get('week');
let week = /^\d{4}-\d{2}-\d{2}$/.test(initialWeek ?? '') && !isNaN(dateAt(initialWeek)) ? iso(monday(dateAt(initialWeek))) : currentWeek;
const localWorkspace = !workspaceKey;
const localStoragePrefix = 'robot-notebook-local:';
let state;
let requestNumber = 0;
let refreshingWeek = false;
let editing;
let toastTimer;

const icons = {
  star: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  ppmt: '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5m-9 5v8"/>',
  tcl: '<path d="m14 7 3-3m0 7 3-3m-7-3 6 6-4 4a4 4 0 0 1-6-6zM10 14l-6 6"/>',
  research: '<path d="M9 3h6m-5 0v7l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 15h8"/>',
  infrastructure: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>'
};
const icon = (key) => '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (Object.hasOwn(icons, key) ? icons[key] : '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16"/>') + '</svg>';
const h = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const current = (active) => active ? ' aria-current="page"' : '';
const taskProgress = (task) => task.progress ?? (task.done ? 100 : 0);
const taskPoints = (tasks) => tasks.reduce((sum, task) => sum + taskProgress(task), 0);
const entryPoints = (entry) => entry.tasks?.length === entry.total ? taskPoints(entry.tasks) : entry.done * 100;
const percent = (points, total) => total ? (Math.round(10 * points / total) / 10) + '%' : '—';
const tally = (records) => records.reduce((sum, item) => item.total === null ? sum : {
  done: sum.done + item.done, points: sum.points + entryPoints(item), total: sum.total + item.total, rated: sum.rated + 1
}, { done: 0, points: 0, total: 0, rated: 0 });
const find = (memberId, projectId) => records().find((entry) => entry.member_id === memberId && entry.project_id === projectId);
function records() { return state.entries; }
const rosterLabels = { members: '成员', projects: '项目' };

function liveItems(items) { return items.filter((item) => item.active !== false); }

function visibleItems(kind) {
  const id = kind === 'members' ? 'member_id' : 'project_id';
  return state[kind].filter((item) => item.active !== false || records().some((entry) => entry[id] === item.id));
}

function localItems(key) {
  return JSON.parse(sessionStorage.getItem(localStoragePrefix + key) || '[]');
}

function getRoute() {
  const [view, id] = location.hash.slice(1).split('/');
  return { view: view || 'matrix', id };
}

function syncUrl() {
  const url = new URL(location.href);
  url.searchParams.set('week', week);
  history.replaceState(null, '', url);
}

function teamLink(key) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('workspace', 'team');
  url.hash = 'team=' + key;
  return url.href;
}

function showTeamLinkDialog(link = '') {
  const sharing = Boolean(link);
  document.querySelector('#team-link-title').textContent = sharing ? '复制团队链接' : '进入团队';
  document.querySelector('#team-link-hint').textContent = sharing
    ? '请复制下方完整链接，仅分享给团队成员。'
    : '粘贴团队同事分享的完整链接。';
  document.querySelector('#team-link-submit').hidden = sharing;
  teamLinkMessage.textContent = '';
  teamLinkInput.readOnly = sharing;
  teamLinkInput.value = link;
  teamLinkDialog.showModal();
  teamLinkInput.focus();
  if (sharing) teamLinkInput.select();
}

teamLinkControl.addEventListener('click', async () => {
  if (!workspaceKey || !state) {
    showTeamLinkDialog();
    return;
  }
  const link = teamLink(workspaceKey);
  try {
    await navigator.clipboard.writeText(link);
    notify('团队链接已复制');
  } catch {
    showTeamLinkDialog(link);
  }
});
document.querySelector('#team-link-cancel').addEventListener('click', () => teamLinkDialog.close());
teamLinkDialog.addEventListener('close', () => { teamLinkInput.value = ''; });
document.querySelector('#team-link-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (teamLinkInput.readOnly) return;
  let key;
  try {
    const url = new URL(teamLinkInput.value.trim());
    if (url.origin === location.origin || url.origin === 'https://manifold-sz.vercel.app' ||
        (url.origin === 'https://mikuz12.github.io' && url.pathname.startsWith('/robot-learning-notebook/'))) {
      key = inviteKey(url.hash);
    }
  } catch {
    // The field below also supplies feedback for URLs rejected by the browser parser.
  }
  if (!key) {
    teamLinkMessage.textContent = '请粘贴完整的团队链接。';
    return;
  }
  teamLinkDialog.close();
  location.replace(teamLink(key));
});

async function api(path, data) {
  const headers = { 'X-Workspace-Key': workspaceKey };
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch(apiOrigin + path, {
    headers,
    credentials: 'omit',
    ...(data ? { method: 'POST', body: JSON.stringify(data) } : {})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || '正式周报暂时无法连接，请稍后重试。');
  return result;
}

function selectMember(members) {
  const selected = sessionStorage.getItem(personStorage);
  return members.find((member) => member.id === selected)?.id ?? null;
}

function renderWeek() {
  weekPicker.value = week;
  document.querySelector('#week-label').textContent = format.formatRange(dateAt(week), offset(dateAt(week), 6));
}

async function projectTodosFor(view, id) {
  if (view !== 'project' || !id) return null;
  try {
    const items = localWorkspace
      ? localItems('todos:' + id)
      : (await api('/api/project?projectId=' + encodeURIComponent(id))).todos;
    return { id, items };
  } catch (error) {
    return { id, error: error.message };
  }
}

async function load() {
  const serial = ++requestNumber;
  const { view, id } = getRoute();
  if (view === 'help') {
    renderHelp();
    return;
  }
  topbar.hidden = false;
  renderNav(view);
  state = undefined;
  toolbar.hidden = needsTeamLink;
  modeLabel.textContent = '';
  teamLinkControl.hidden = Boolean(workspaceKey);
  teamLinkControl.textContent = '进入团队';
  if (needsTeamLink) {
    document.title = '进入团队 · manifold-sz';
    main.innerHTML = '<header class="report-heading"><h1>进入团队周报</h1>' +
      '<p>请向团队同事获取完整的分享链接，然后点击「进入团队」粘贴链接。</p></header>';
    return;
  }
  renderWeek();
  write.hidden = true;
  main.innerHTML = '<p class="message" role="status">正在加载团队周报…</p>';
  try {
    const stars = localWorkspace ? new Set(localItems('stars')) : null;
    const workspace = localWorkspace ? {
      projects: localItems('projects').map((project) => ({ ...project, starred: stars.has(project.id) })),
      members: localItems('members'), entries: localItems(week), deletedEntries: localItems('trash:' + week)
    } : api('/api/state?week=' + week);
    const [result, projectTodos] = await Promise.all([workspace, projectTodosFor(view, id)]);
    if (serial !== requestNumber) return;
    state = { ...result, projectTodos, memberId: selectMember(result.members) };
    render();
  } catch (error) {
    if (serial !== requestNumber) return;
    state = undefined;
    teamLinkControl.hidden = false;
    main.innerHTML = '<p class="message" role="alert">' + h(error.message) +
      ' <button class="secondary" type="button" data-retry>重试</button></p>';
  }
}

function renderNav(view) {
  const link = (key, label) => '<a class="nav-link" href="#' + key + '"' + current(view === key) + '>' + label + '</a>';
  nav.innerHTML = link('matrix', '项目进展') + link('mine', '成员周报') + link('scores', '评分汇总') + link('manage', '管理') + link('help', '使用指南');
  backToMatrix.hidden = view === 'matrix';
}

function projectStrip(id) {
  return '<nav class="project-strip" aria-label="项目导航">' + visibleItems('projects').map((project) =>
    '<a class="project-link" href="#project/' + h(project.id) + '"' + current(id === project.id) + '>' +
    icon(project.id) + h(project.name) + '</a>'
  ).join('') + '</nav>';
}

function projectStar(project) {
  const label = '星标项目「' + project.name + '」';
  return '<button class="project-star" type="button" data-project-star="' + h(project.id) + '" aria-label="' + h(label) +
    '" title="' + (project.starred ? '取消星标' : '添加星标') + '" aria-pressed="' + Boolean(project.starred) + '"' +
    (project.active === false ? ' disabled' : '') + '>' + icon('star') + '</button>';
}

function matrix() {
  const projects = visibleItems('projects');
  const members = visibleItems('members');
  const columns = projects.length ? projects : [null, null, null];
  const rows = (members.length ? members : [null, null, null]).map((member) => {
    const person = member ? '<a class="row-person" href="#member/' + h(member.id) + '">' + h(member.name) + '</a>' : '';
    const cells = columns.map((project) => {
      if (!member || !project) return '<td></td>';
      const row = find(member.id, project.id);
      if (!row && (member.id !== state.memberId || member.active === false || project.active === false)) return '<td></td>';
      const act = !row ? 'data-edit="' + project.id + '"' : 'data-go="#record/' + member.id + '/' + project.id + '"';
      return '<td><button type="button" class="matrix-cell cell-button" ' + act + ' aria-label="' + h(member.name + ' · ' + project.name + (row ? ' · 查看进展' : ' · 填写进展')) + '">' +
        (row ? '<strong>' + h(row.progress.split('\n')[0]) + '</strong><em>' + (row.total ? row.done + '/' + row.total + ' · ' + percent(entryPoints(row), row.total) : '待评分') + '</em>' : '') + '</button></td>';
    }).join('');
    return '<tr><th scope="row">' + person + '</th>' + cells + '</tr>';
  }).join('');
  const headings = projects.length
    ? projects.map((project) => '<th scope="col"><div class="project-name"><a href="#project/' + h(project.id) + '">' +
      h(project.name) + '</a>' + projectStar(project) + '</div></th>').join('')
    : '<th scope="col">项目</th><th scope="col"></th><th scope="col"></th>';
  return '<header class="report-heading"><h1>项目周报</h1><p>按项目和成员查看每周进展。</p></header>' + (projects.length ? projectStrip() : '') +
    '<section><div class="section-head"><h2>周进展矩阵</h2></div>' +
    '<div class="table-wrap" tabindex="0" aria-label="周进展矩阵"><table class="matrix' + (projects.length ? '' : ' matrix-empty') + '"><thead><tr><th scope="col">成员</th>' +
    headings + '</tr></thead><tbody>' + rows + '</tbody></table></div><p class="legend">完成率取周报任务进度的平均值。</p></section>';
}

function scoreTag(entry) {
  return '<span class="pill">' + (entry?.total ? entry.done + '/' + entry.total + ' · ' + percent(entryPoints(entry), entry.total) : entry ? '待评分' : '未填写') + '</span>';
}

function renderMarkdown(text, editable = false) {
  let output = '';
  let cursor = 0;
  for (const match of markdownLinks(text)) {
    const [whole, embedded, label, value] = match;
    const media = embedded ? markdownMedia(value) : null;
    const link = embedded ? null : httpsUrl(value);
    output += h(text.slice(cursor, match.index));
    if (media) {
      const attrs = media.id ? ' data-media-id="' + media.id + '" hidden' : ' src="' + h(media.url) + '"';
      const player = media.kind === 'video'
        ? '<video controls playsinline preload="none" aria-label="' + h(label || '周报视频') + '"' + attrs + '></video>'
        : '<img loading="lazy" referrerpolicy="no-referrer" alt="' + h(label) + '"' + attrs + '>';
      const pending = media.id
        ? (media.kind === 'video'
          ? '<button class="secondary" type="button" data-play-video>加载视频</button>'
          : '<span class="hint" data-media-status>加载图片中…</span>')
        : '';
      const remove = editable ? '<button class="media-remove" type="button" data-remove-media aria-label="移除' +
        h(label || '附件') + '">移除</button>' : '';
      const token = editable ? ' contenteditable="false" data-report-token="' + h(whole) + '"' : '';
      output += '<figure class="report-media"' + token + '>' + player + pending +
        ((label || remove) ? '<figcaption>' + h(label) + remove + '</figcaption>' : '') + '</figure>';
    } else if (link && !editable) {
      output += '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + h(link) + '">' + h(label) + '</a>';
    } else {
      output += h(whole);
    }
    cursor = match.index + whole.length;
  }
  return output + h(text.slice(cursor));
}

function clearMedia(container) {
  for (const [node, url] of mediaObjectUrls) {
    if (container?.contains(node) || !node.isConnected) {
      URL.revokeObjectURL(url);
      mediaObjectUrls.delete(node);
    }
  }
}

async function localMedia(id, file) {
  localDatabase ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('robot-notebook-local-media', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const database = await localDatabase;
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('files', file ? 'readwrite' : 'readonly');
    const files = transaction.objectStore('files');
    const request = file ? files.put(file, id) : files.get(id);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function showMedia(node, pendingFiles, play) {
  if (loadingMedia.has(node)) return;
  const status = node.parentElement.querySelector('[data-media-status], [data-play-video]');
  if (!status) return;
  loadingMedia.add(node);
  const video = node.tagName === 'VIDEO';
  const id = node.dataset.mediaId;
  if (play) {
    status.disabled = true;
    status.textContent = '正在加载视频…';
  }
  try {
    let file = pendingFiles?.get(id);
    if (!file && localWorkspace) file = await localMedia(id);
    if (!file && workspaceKey && video) {
      const { path } = await api('/api/video/' + id + '/play');
      if (!node.isConnected) return;
      node.addEventListener('error', () => {
        node.hidden = true;
        node.removeAttribute('src');
        status.textContent = '视频加载失败，点击重试';
        status.disabled = false;
        status.hidden = false;
      }, { once: true });
      node.crossOrigin = 'anonymous';
      node.src = apiOrigin + path;
      node.hidden = false;
      status.hidden = true;
      if (play) await node.play().catch(() => {});
      return;
    }
    if (!file && workspaceKey) {
      const response = await fetch(apiOrigin + '/api/media/' + id, {
        headers: { 'X-Workspace-Key': workspaceKey }, credentials: 'omit'
      });
      if (response.ok) file = await response.blob();
    }
    if (!file || !mediaTypes[video ? 'video' : 'image'].includes(file.type)) throw new Error('附件不可用');
    if (!node.isConnected) return;
    const url = URL.createObjectURL(file);
    mediaObjectUrls.set(node, url);
    node.src = url;
    node.hidden = false;
    status.remove();
    if (play) await node.play().catch(() => {});
  } catch {
    status.textContent = video ? '视频加载失败，点击重试' : '图片暂时无法加载。';
    if (play) status.disabled = false;
  } finally {
    loadingMedia.delete(node);
  }
}

function recordCard(entry, member, project, axis) {
  const editable = member.id === state.memberId && member.active !== false && project.active !== false;
  const title = axis === 'project' ? '<a class="card-person" href="#member/' + h(member.id) + '">' + '<h2>' + h(member.name) + '</h2></a>' :
    '<h2><a href="#project/' + project.id + '">' + h(project.name) + '</a></h2>';
  const tasks = entry?.tasks?.length
    ? '<h3>本周任务</h3><ul class="checklist">' + entry.tasks.map((task) =>
      '<li><span class="mark" aria-hidden="true">' + (taskProgress(task) === 100 ? '✓' : '○') + '</span><span>' + h(task.text) +
      '</span><span class="task-percent">' + taskProgress(task) + '%</span></li>'
    ).join('') + '</ul>' : '';
  return '<article class="card"><div class="card-top">' + title + scoreTag(entry) + '</div>' + tasks +
    (entry ? '<h3>本周进展</h3><div class="body-text">' + renderMarkdown(entry.progress) + '</div>' +
      (entry.blockers ? '<h3>问题与风险</h3><div class="body-text">' + renderMarkdown(entry.blockers) + '</div>' : '') +
      (entry.next_steps ? '<h3>下周计划</h3><div class="body-text">' + renderMarkdown(entry.next_steps) + '</div>' : '') :
      '<p class="hint">这周还没有提交进展。</p>') +
    (editable ? '<div class="card-actions"><button class="secondary" type="button" data-edit="' + project.id + '" data-member-id="' + h(member.id) + '">' + (entry ? '编辑周报' : '添加周报') + '</button></div>' : '') + '</article>';
}

function projectTodoList(project) {
  const active = project.active !== false;
  const list = state.projectTodos;
  const heading = '<section class="project-todos" aria-labelledby="project-todo-heading"><div class="section-head">' +
    '<h2 id="project-todo-heading">项目待办</h2>' +
    (active && !list?.error ? '<button class="secondary" type="button" data-edit-todo>＋ 添加待办</button>' : '') + '</div>';
  if (list?.error) {
    return heading + '<p class="message" role="status">' + h(list.error) +
      ' <button class="secondary" type="button" data-retry>重试</button></p></section>';
  }
  const todos = list?.id === project.id ? list.items : [];
  if (!todos.length) return heading + '<p class="message hint">暂无待办。</p></section>';
  const rows = todos.map((todo) => '<li class="roster-row todo-row"><label>' +
    '<input type="checkbox" data-todo-done="' + h(todo.id) + '"' + (todo.done ? ' checked' : '') +
    (active ? '' : ' disabled') + '><span>' + h(todo.text) + '</span></label>' +
    (active ? '<div class="roster-actions"><button class="secondary" type="button" data-edit-todo="' + h(todo.id) +
      '" aria-label="' + h('编辑待办「' + todo.text + '」') + '">编辑</button><button class="secondary report-delete" type="button" data-delete-todo="' +
      h(todo.id) + '" aria-label="' + h('删除待办「' + todo.text + '」') + '">删除</button></div>' : '') + '</li>');
  return heading + '<ul class="roster-list">' + rows.join('') + '</ul></section>';
}

function projectPage(project) {
  const entries = records().filter((entry) => entry.project_id === project.id);
  const total = tally(entries);
  return projectStrip(project.id) + '<header class="page-heading"><div><div class="project-name"><h1>' + h(project.name) +
    '</h1>' + projectStar(project) + '</div><p>' + h(project.description) + '</p></div>' +
    '<span class="pill">' + (total.total ? total.done + '/' + total.total + ' · ' + percent(total.points, total.total) : '暂无评分') + '</span></header>' +
    projectTodoList(project) + '<div class="section-head"><h2>成员周报</h2></div>' +
    '<div class="cards">' + state.members.filter((member) => member.active !== false || find(member.id, project.id)).map((member) => recordCard(find(member.id, project.id), member, project, 'project')).join('') + '</div>';
}

function memberPage(member, own) {
  if (!member) return '<header class="page-heading"><div><h1>成员周报</h1><p>从上方选择你的名字，再按项目填写。</p></div></header>';
  return '<header class="page-heading"><div><h1>' + h(member.name) + ' · 周报</h1><p>' +
    (own ? '填写本周进展和任务评分。' : '这名成员在各项目的本周进展。') + '</p></div></header><div class="cards">' +
    state.projects.filter((project) => project.active !== false || find(member.id, project.id)).map((project) => recordCard(find(member.id, project.id), member, project, 'member')).join('') + '</div>';
}

function summaryTable(groups, type) {
  const result = groups.map((group) => {
    const totals = tally(records().filter((entry) => entry[type + '_id'] === group.id));
    return '<tr><th scope="row"><a href="#' + type + '/' + h(group.id) + '">' + h(group.name) + '</a></th><td>' + totals.rated +
      '</td><td>' + (totals.total ? totals.done + ' / ' + totals.total : '—') + '</td><td><span class="meter">' +
      (totals.total ? '<progress max="' + totals.total * 100 + '" value="' + totals.points + '" aria-label="完成率"></progress>' : '') +
      percent(totals.points, totals.total) + '</span></td></tr>';
  }).join('');
  return '<div class="table-wrap"><table class="summary-table"><thead><tr><th scope="col">' + (type === 'project' ? '项目' : '成员') +
    '</th><th scope="col">已评分</th><th scope="col">已完成 / 任务数</th><th scope="col">完成率</th></tr></thead><tbody>' + result + '</tbody></table></div>';
}

function scores() {
  const total = tally(records());
  return '<header class="page-heading"><div><h1>评分汇总</h1><p>汇总完成率取所有已评分任务的进度平均值。</p></div></header>' +
    '<div class="card summary-total"><p class="hint">团队完成率</p><p class="big">' + percent(total.points, total.total) + '</p><p>' +
    (total.total ? '已完成 ' + total.done + ' / ' + total.total + ' 项任务 · ' + total.rated + ' 条已评分记录' : '本周暂无评分') +
    '</p></div><div class="section-head"><h2>按项目汇总</h2></div>' + summaryTable(visibleItems('projects'), 'project') +
    '<div class="section-head"><h2>按成员汇总</h2></div>' + summaryTable(visibleItems('members'), 'member');
}

function rosterSection(kind) {
  const label = rosterLabels[kind];
  const rows = state[kind].map((item) => {
    const attrs = ' data-kind="' + kind + '" data-id="' + h(item.id) + '"';
    return '<li class="roster-row"><div><strong>' + h(item.name) + '</strong>' +
      (item.active === false ? '<span class="inactive-marker">已移除</span>' : '') +
      (item.description ? '<p class="hint">' + h(item.description) + '</p>' : '') + '</div><div class="roster-actions">' +
      '<button type="button" class="secondary" data-edit-roster' + attrs + '>修改</button>' +
      '<button type="button" class="secondary" data-toggle-roster' + attrs + '>' +
      (item.active === false ? '恢复' : '移除') + '</button></div></li>';
  }).join('');
  return '<section class="roster-section"><div class="section-head"><h2>' + label +
    '</h2><button type="button" class="primary" data-edit-roster data-kind="' + kind +
    '">＋ 新增' + label + '</button></div>' + (rows ? '<ul class="roster-list">' + rows + '</ul>' : '<p class="message">暂无' + label + '。</p>') + '</section>';
}

function manage() {
  return '<header class="page-heading"><div><h1>成员与项目</h1><p>改名会同步到已有周报。移除后可以恢复，历史周报继续保留。</p></div>' +
    '<a class="secondary" href="#trash">已删除周报</a></header>' +
    '<div class="roster-grid">' + rosterSection('members') + rosterSection('projects') + '</div>';
}

function trash() {
  const timestamp = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });
  const rows = (state.deletedEntries ?? []).map((entry) => {
    const member = state.members.find((item) => item.id === entry.member_id);
    const project = state.projects.find((item) => item.id === entry.project_id);
    const summary = (entry.summary ?? entry.progress ?? '').split('\n')[0].split('![')[0].slice(0, 70);
    const time = entry.deletedAt ? timestamp.format(new Date(entry.deletedAt)) : '';
    const meta = [time, summary].filter(Boolean).join(' · ');
    return '<li class="roster-row"><div><strong>' + h(member?.name ?? '成员') + ' · ' + h(project?.name ?? '项目') + '</strong>' +
      (meta ? '<p class="hint">' + h(meta) + '</p>' : '') +
      '</div><button class="secondary" type="button" data-restore-report="' + h(entry.id) + '">恢复</button></li>';
  }).join('');
  return '<header class="page-heading"><div><h1>已删除周报</h1><p>显示所选周次的已删除记录。</p></div>' +
    '<a class="secondary" href="#manage">返回管理</a></header>' +
    (rows ? '<ul class="roster-list">' + rows + '</ul>' : '<p class="message">本周没有已删除的周报。</p>');
}

function renderHelp() {
  topbar.hidden = true;
  clearMedia(main);
  main.innerHTML = '<article class="usage-guide">' +
    '<header class="page-heading"><h1>使用指南</h1></header>' +
    '<section><h2>进入团队空间</h2><p>打开同事分享的团队链接，页面顶部会显示「团队周报」。如果进入了本地周报，点「进入团队」并粘贴完整链接。</p>' +
    '<p>分享时在团队周报顶部点「复制团队链接」，再发给团队成员。打开后的地址栏会隐藏团队凭据。</p></section>' +
    '<section><h2>查看和填写周报</h2><ol>' +
    '<li>先在右上角选择周次。矩阵里每行是一位成员，每列是一个项目，点已填写的格子可看正文。团队矩阵在前台每 15 秒同步一次，切回标签页也会同步。点「返回矩阵」可回到所选周的总览。</li>' +
    '<li>点「添加周报」，选择成员和项目，列出本周任务。拖动每项任务下方的滑块设置 0–100% 的进度，也可以勾选方框直接标为 100%。</li>' +
    '<li>填写本周进展，按需补充问题与风险、下周计划，然后点「保存」。</li>' +
    '</ol><p>要修改自己的周报，到「成员周报」选择自己的名字，找到对应项目，点「编辑周报」。</p></section>' +
    '<section><h2>星标和项目待办</h2><ol>' +
    '<li>在矩阵列头或项目页标题旁，点空心星星添加星标。再点一次实心星星即可取消。</li>' +
    '<li>点项目名进入项目页，在「项目待办」点「添加待办」，填写内容后保存。</li>' +
    '<li>做完后勾选待办左侧的方框，再点可取消完成。用右侧的「编辑」和「删除」管理单条待办。</li>' +
    '</ol><p>团队成员通过原填写链接共享星标和待办，切换周次时仍可查看。普通链接中的记录保存在当前标签页。</p>' +
    '<p>评分汇总使用每份周报里的「本周任务」清单。项目待办可以用来跟踪跨周工作。</p></section>' +
    '<section><h2>插入图片和视频</h2><p>把文件拖到想插入的正文位置，或把光标放好后按 <kbd>⌘V</kbd> / <kbd>Ctrl+V</kbd> 粘贴。也可以点正文栏旁的「插入图片」或「插入视频」。附件会直接显示在正文中。</p>' +
    '<p class="hint">图片支持 PNG、JPEG、WebP、GIF，每张最多 10 MB。视频支持 MP4、WebM，每段最多 250 MB。保存时会显示大视频的上传进度。</p></section>' +
    '<section><h2>导入 Markdown</h2><p>按格式指南整理原始周报，也可以把指南和原始材料交给 coding agent。生成 <code>.md</code> 文件后，从「添加周报 → 导入 Markdown」打开，核对成员、项目、周次和任务清单，再点保存。</p>' +
    '<p><a class="text-link" href="./weekly-guideline.md" download>下载 Markdown 格式指南</a></p></section>' +
    '<section><h2>看评分汇总</h2><p>完成率取任务进度的平均值。两项任务分别为 50% 和 100% 时，周报完成率为 75%。团队汇总会把各份周报里的已评分任务一起取平均。已完成数统计达到 100% 的任务。</p></section>' +
    '<section><h2>管理成员、项目和周报</h2><p>在「管理」中可以新增、改名、移除或恢复成员和项目。移除后，已有周报仍可在对应周次查看。</p>' +
    '<p>删除单条周报时，打开矩阵中已填写的格子，点详情底部的「删除周报」。删除会把它从矩阵和评分汇总中移除，可到「管理 → 已删除周报」恢复。</p></section>' +
    '</article>';
  document.title = '使用指南 · manifold-sz';
  renderNav('help');
}

function render() {
  let { view, id } = getRoute();
  if (view === 'help') {
    renderHelp();
    return;
  }
  if (!state) return;
  topbar.hidden = false;
  const project = state.projects.find((item) => item.id === id);
  const member = state.members.find((item) => item.id === (view === 'mine' ? state.memberId : id));
  const detailProject = state.projects.find((item) => item.id === location.hash.split('/')[2]);
  let content;
  let label;
  if (view === 'project' && project) { content = projectPage(project); label = project.name; }
  else if (view === 'record' && member && detailProject) {
    const selected = find(member.id, detailProject.id);
    content = '<header class="page-heading"><div><h1>' + h(member.name + ' · ' + detailProject.name) + '</h1><p><a class="text-link" href="#project/' +
      detailProject.id + '">查看项目</a> · <a class="text-link" href="#member/' + h(member.id) + '">查看成员周报</a></p></div></header>' +
      recordCard(selected, member, detailProject, 'project') +
      (selected ? '<div class="card-actions"><button class="secondary report-delete" type="button" data-delete-report data-member-id="' +
        h(member.id) + '" data-project-id="' + h(detailProject.id) + '">删除周报</button></div>' : '');
    label = '进展详情';
  } else if (view === 'mine' || (view === 'member' && member)) { content = memberPage(member, view === 'mine'); label = view === 'mine' ? '成员周报' : member.name; }
  else if (view === 'scores') { content = scores(); label = '评分汇总'; }
  else if (view === 'manage') { content = manage(); label = '管理'; }
  else if (view === 'trash') { content = trash(); label = '已删除周报'; }
  else { view = 'matrix'; content = matrix(); label = '项目进展'; }
  clearMedia(main);
  main.innerHTML = content;
  main.querySelectorAll('img[data-media-id]').forEach((image) => showMedia(image));
  modeLabel.textContent = localWorkspace ? '本地周报' : '团队周报';
  teamLinkControl.textContent = localWorkspace ? '进入团队' : '复制团队链接';
  teamLinkControl.hidden = false;
  document.title = label + ' · manifold-sz';
  write.hidden = view === 'manage' || view === 'trash';
  personPicker.hidden = view !== 'mine';
  personPicker.innerHTML = '<option value="">选择成员</option>' + visibleItems('members').map((item) =>
    '<option value="' + h(item.id) + '"' + (state.memberId === item.id ? ' selected' : '') + '>' + h(item.name) + '</option>'
  ).join('');
  renderNav(view === 'member' ? 'mine' : view === 'trash' ? 'manage' : view);
}

function reportBody(name, label, value) {
  const id = 'body-' + name;
  return '<div class="body-editor"><div class="body-editor-toolbar">' +
    '<span id="' + id + '-label">' + label + '</span><div class="media-actions">' +
    '<button type="button" class="secondary" data-insert-media="image">插入图片</button>' +
    '<button type="button" class="secondary" data-insert-media="video">插入视频</button></div></div>' +
    '<div class="report-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="' +
    id + '-label" data-body-field="' + name + '" data-placeholder="输入正文、拖入或粘贴图片和视频">' +
    renderMarkdown(value ?? '', true) + '</div></div>';
}

function serializeBody(input) {
  let text = '';
  for (const node of input.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.data.replaceAll(caretMarker, '');
    else if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.dataset.reportToken) text += node.dataset.reportToken;
      else if (node.tagName === 'BR') text += '\n';
      else {
        if ((node.tagName === 'DIV' || node.tagName === 'P') && text && !text.endsWith('\n')) text += '\n';
        text += serializeBody(node);
      }
    }
  }
  return text;
}

function hydrateEditorMedia(container) {
  for (const image of container.querySelectorAll('img[data-media-id]')) {
    if (image.hidden && !image.src) showMedia(image, editing.media);
  }
  for (const video of container.querySelectorAll('video[data-media-id]')) {
    if (video.hidden && editing.media.has(video.dataset.mediaId)) {
      video.preload = 'metadata';
      showMedia(video, editing.media);
    }
  }
}

function selectionFor(input) {
  const selection = document.getSelection();
  if (selection.rangeCount) {
    const active = selection.getRangeAt(0);
    if (input.contains(active.startContainer) && input.contains(active.endContainer)) return active.cloneRange();
  }
  const previous = editorRanges.get(input);
  if (previous && input.contains(previous.endContainer)) return previous.cloneRange();
  return endOfBody(input);
}

function endOfBody(input) {
  const range = document.createRange();
  range.selectNodeContents(input);
  range.collapse(false);
  return range;
}

function setEditorSelection(input, range) {
  input.focus({ preventScroll: true });
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  editorRanges.set(input, range.cloneRange());
}

function dropRange(input, x, y) {
  const figure = document.elementFromPoint(x, y)?.closest('[data-report-token]');
  if (figure && input.contains(figure)) {
    const range = document.createRange();
    const rect = figure.getBoundingClientRect();
    range.selectNode(figure);
    range.collapse(y < rect.top + rect.height / 2);
    return range;
  }
  const position = document.caretPositionFromPoint?.(x, y);
  if (position && input.contains(position.offsetNode)) {
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    return range;
  }
  const range = document.caretRangeFromPoint?.(x, y);
  return range && input.contains(range.startContainer) ? range : endOfBody(input);
}

function insertInBody(input, range, text, replaceSelection = false) {
  if (!replaceSelection) range.collapse(false);
  const template = document.createElement('template');
  template.innerHTML = renderMarkdown(text, true);
  let caret = template.content.lastChild;
  if (caret?.nodeType !== Node.TEXT_NODE || text.endsWith('\n')) {
    caret = document.createTextNode(caretMarker);
    template.content.append(caret);
  }
  range.deleteContents();
  range.insertNode(template.content);
  range.setStart(caret, caret.length);
  range.collapse(true);
  setEditorSelection(input, range);
  editing.dirty = true;
  clearMedia();
  hydrateEditorMedia(input);
}

function options(items, selected, label) {
  return '<option value="">选择' + label + '</option>' + items.map((item) =>
    '<option value="' + h(item.id) + '"' + (item.id === selected ? ' selected' : '') + '>' + h(item.name) + '</option>'
  ).join('');
}

function taskRow(task = {}) {
  const progress = taskProgress(task);
  return '<div class="task-edit"><input data-task-done type="checkbox"' + (progress === 100 ? ' checked' : '') + '>' +
    '<input data-task-text type="text" maxlength="200" required placeholder="例如：完成数据采集试跑" value="' + h(task.text) + '">' +
    '<button class="icon-button" type="button" data-remove-task title="移除任务">×</button>' +
    '<div class="task-progress"><input data-task-progress type="range" min="0" max="100" step="1" value="' + progress +
    '" aria-valuetext="' + progress + '%"><span data-task-progress-value class="task-percent" aria-hidden="true">' + progress + '%</span></div></div>';
}

function taskValues() {
  return [...fields.querySelectorAll('.task-edit')].map((row) => ({
    text: row.querySelector('[data-task-text]').value.trim(),
    progress: Number(row.querySelector('[data-task-progress]').value)
  }));
}

function updateLiveScore() {
  const score = fields.querySelector('#live-score');
  if (!score) return;
  const planned = taskValues().filter((task) => task.text);
  score.textContent = planned.length
    ? '完成率 ' + percent(taskPoints(planned), planned.length)
    : '写下本周任务，再设置每项进度。';
}

function refreshTaskControls() {
  const rows = [...fields.querySelectorAll('.task-edit')];
  rows.forEach((row, index) => {
    const item = '第 ' + (index + 1) + ' 项任务';
    row.querySelector('[data-task-text]').setAttribute('aria-label', item);
    row.querySelector('[data-task-done]').setAttribute('aria-label', '完成' + item);
    row.querySelector('[data-task-progress]').setAttribute('aria-label', item + '进度');
    const remove = row.querySelector('[data-remove-task]');
    remove.setAttribute('aria-label', '移除' + item);
    remove.disabled = rows.length === 1;
  });
  fields.querySelector('[data-add-task]').disabled = rows.length >= 30;
  updateLiveScore();
}

function entryFields(memberId, projectId) {
  const entry = find(memberId, projectId);
  const tasks = entry?.tasks?.length ? entry.tasks : [{}];
  Object.assign(editing, { memberId, projectId, revision: entry?.revision ?? 0, dirty: false });
  document.querySelector('#dialog-title').textContent = entry ? '编辑周报' : '添加周报';
  clearMedia(fields);
  fields.innerHTML = '<div class="form-tools"><p class="form-week">' + format.formatRange(dateAt(editing.week), offset(dateAt(editing.week), 6)) + '</p>' +
    '<div><a class="text-link" href="./weekly-guideline.md" download>格式指南</a> ' +
    '<button type="button" class="secondary" data-import-markdown>导入 Markdown</button></div></div>' +
    '<div class="field-row"><label>成员<select name="memberId" aria-label="成员" required>' + options(liveItems(state.members), memberId, '成员') + '</select></label>' +
    '<label>项目<select name="projectId" aria-label="项目" required>' + options(liveItems(state.projects), projectId, '项目') + '</select></label></div>' +
    '<section aria-labelledby="task-label"><div class="task-heading"><strong id="task-label">本周任务</strong>' +
    '<button class="secondary" type="button" data-add-task>＋ 添加任务</button></div>' +
    '<div class="task-list">' + tasks.map(taskRow).join('') + '</div><small id="live-score" aria-live="polite"></small></section>' +
    reportBody('progress', '本周进展', entry?.progress) +
    reportBody('blockers', '问题与风险（选填）', entry?.blockers) +
    reportBody('nextSteps', '下周计划（选填）', entry?.next_steps) +
    (localWorkspace ? '<p class="local-hint">本地周报仅保存在当前标签页。</p>' : '');
  refreshTaskControls();
  hydrateEditorMedia(fields);
}

function openEntry(projectId = '', memberId = state?.memberId ?? '') {
  if (!state || editor.open) return;
  const members = liveItems(state.members);
  const projects = liveItems(state.projects);
  if (!members.length || !projects.length) {
    notify('请先在「管理」中添加或恢复成员与项目。');
    location.hash = 'manage';
    return;
  }
  editing = { week, type: 'entry', media: new Map() };
  formMessage.textContent = '';
  form.querySelector('[type="submit"]').disabled = false;
  entryFields(members.some((item) => item.id === memberId) ? memberId : '',
    projects.some((item) => item.id === projectId) ? projectId : '');
  editor.showModal();
  (fields.querySelector('select:invalid') ?? fields.querySelector('[data-task-text]')).focus();
}

async function importMarkdown(file) {
  const draft = editing;
  try {
    if (file.size > 75000 || !/\.(md|markdown)$/i.test(file.name)) throw new Error('请选择指南格式的 .md 或 .markdown 文件。');
    const parsed = parseWeeklyMarkdown(await file.text());
    let result = state;
    if (parsed.week !== week) {
      result = localWorkspace ? { ...state, entries: localItems(parsed.week), deletedEntries: localItems('trash:' + parsed.week) } : await api('/api/state?week=' + parsed.week);
    }
    if (!editor.open || editing !== draft) return;
    const matches = (kind, name) => liveItems(result[kind]).filter((item) => item.name === name);
    const members = matches('members', parsed.member);
    const projects = matches('projects', parsed.project);
    if (members.length !== 1 || projects.length !== 1) {
      throw new Error('无法匹配唯一的成员或项目，请核对管理页中的名称。');
    }
    week = parsed.week;
    state = { ...result, projectTodos: state.projectTodos, memberId: selectMember(result.members) };
    renderWeek();
    syncUrl();
    render();
    editing.week = week;
    editing.media.clear();
    entryFields(members[0].id, projects[0].id);
    clearMedia(fields);
    for (const name of reportBodyNames) {
      fields.querySelector('[data-body-field="' + name + '"]').innerHTML = renderMarkdown(parsed[name], true);
    }
    fields.querySelector('.task-list').innerHTML = parsed.tasks.map(taskRow).join('');
    refreshTaskControls();
    hydrateEditorMedia(fields);
    editing.dirty = true;
    formMessage.textContent = '已导入，请核对后保存。';
  } catch (error) {
    if (editor.open && editing === draft) formMessage.textContent = error.message;
  }
}

async function addMedia(files, input, target, kind) {
  if (!input?.isConnected || !files.length) return;
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled) return;
  submit.disabled = true;
  const draft = editing;
  try {
    const entries = [];
    for (const file of files) {
      const actualKind = file.type.startsWith('video/') ? 'video' : 'image';
      if ((kind && kind !== actualKind) || !mediaTypes[actualKind].includes(file.type)) {
        throw new Error('图片支持 PNG、JPEG、WebP、GIF，视频支持 MP4、WebM。');
      }
      const limit = actualKind === 'video' ? videoLimit : 10;
      if (!file.size || file.size > limit * megabyte) throw new Error('单个文件最多 ' + limit + ' MB。');
      const bytes = actualKind === 'video' && file.size > singleVideoLimit
        ? crypto.getRandomValues(new Uint8Array(32))
        : new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
      const id = hex(bytes);
      const label = file.name.replace(/\.[^.]+$/, '').replace(/[\[\]\r\n]/g, '').slice(0, 160);
      const prefix = actualKind === 'video' ? 'video:' : '';
      entries.push({ id, file, tag: '![' + label + '](' + prefix + 'attachment:' + id + ')' });
    }
    if (editing !== draft || !input.isConnected) return;
    const text = entries.map((item) => item.tag).join('');
    if (serializeBody(input).length + text.length > 5000) throw new Error('该栏正文与附件引用合计最多 5000 字。');
    for (const item of entries) draft.media.set(item.id, item.file);
    const range = input.contains(target.endContainer) ? target : selectionFor(input);
    insertInBody(input, range, text);
    formMessage.textContent = '';
  } catch (error) {
    if (editor.open && editing === draft) formMessage.textContent = error.message;
  } finally {
    if (editing === draft) submit.disabled = false;
  }
}

function insertTransfer(input, range, transfer) {
  const files = transfer.files.length ? [...transfer.files]
    : [...(transfer.items ?? [])].filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter(Boolean);
  if (files.length) {
    addMedia(files, input, range);
    return;
  }
  const text = transfer.getData('text/plain') || transfer.getData('text/uri-list').split(/\r?\n/).find((line) => line && !line.startsWith('#'));
  const url = text && httpsUrl(text.trim());
  let media = url && /\.(png|jpe?g|webp|gif|mp4|webm)$/i.test(new URL(url).pathname) ? markdownMedia(url) : null;
  if (!media && (!text || url)) {
    const fragment = document.createElement('template');
    fragment.innerHTML = transfer.getData('text/html');
    const copied = fragment.content.querySelector('img[src], video[src], video source[src]');
    const source = copied && httpsUrl(copied.getAttribute('src'));
    if (source) media = { kind: copied.tagName === 'IMG' ? 'image' : 'video', url: source };
  }
  if (media) {
    const video = media.kind === 'video';
    const destination = media.url.replaceAll('(', '%28').replaceAll(')', '%29');
    insertInBody(input, range, '![' + (video ? '视频](video:' : '图片](') + destination + ')', true);
  } else if (text) {
    insertInBody(input, range, text, true);
  }
}

async function postAttachment(path, file, type) {
  const response = await fetch(apiOrigin + path, {
    method: 'POST', body: file, credentials: 'omit',
    headers: { 'X-Workspace-Key': workspaceKey, 'Content-Type': type }
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || '附件上传失败，请重试。');
  return result;
}

async function uploadLargeVideo(id, file, onProgress) {
  const base = '/api/video/' + id;
  const { complete, query, partBytes } = await api(base + '/start', { size: file.size, type: file.type });
  if (complete) {
    onProgress(100);
    return;
  }
  if (typeof query !== 'string' || !Number.isSafeInteger(partBytes) || partBytes <= 0) {
    throw new Error('无法开始上传视频，请重试。');
  }
  const parts = [];
  try {
    for (let offset = 0; offset < file.size; offset += partBytes) {
      const end = Math.min(offset + partBytes, file.size);
      const path = base + '/part?' + query + '&number=' + (parts.length + 1);
      parts.push(await postAttachment(path, file.slice(offset, end), 'application/octet-stream'));
      onProgress(Math.floor(100 * end / file.size));
    }
    await api(base + '/finish?' + query, { parts });
  } catch (error) {
    await api(base + '/abort?' + query, {}).catch(() => {});
    throw error;
  }
}

async function persistMedia(text) {
  const ids = new Set(Array.from(markdownLinks(text), ([, embedded, , value]) => embedded ? markdownMedia(value)?.id : null));
  const pending = [...editing.media].filter(([id]) => ids.has(id));
  for (const [index, [id, file]] of pending.entries()) {
    if (localWorkspace) {
      await localMedia(id, file);
      continue;
    }
    const position = (index + 1) + ' / ' + pending.length;
    formMessage.textContent = '正在上传附件 ' + position + '…';
    if (file.type.startsWith('video/') && file.size > singleVideoLimit) {
      await uploadLargeVideo(id, file, (progress) => {
        formMessage.textContent = '正在上传视频 ' + position + ' · ' + progress + '%';
      });
    } else {
      await postAttachment('/api/media/' + id, file, file.type);
    }
  }
}

function openTodoEditor(todoId) {
  const project = state?.projects.find((item) => item.id === getRoute().id);
  const todo = state?.projectTodos?.items?.find((item) => item.id === todoId);
  if (!project || project.active === false || editor.open || (todoId && !todo)) return;
  editing = {
    type: 'todo', projectId: project.id, id: todo?.id ?? crypto.randomUUID(),
    revision: todo?.revision ?? 0, done: todo?.done ?? false
  };
  formMessage.textContent = '';
  form.querySelector('[type="submit"]').disabled = false;
  document.querySelector('#dialog-title').textContent = todo ? '编辑待办' : '添加待办';
  fields.innerHTML = '<label>待办内容<input name="text" maxlength="200" required value="' + h(todo?.text) + '"></label>';
  editor.showModal();
  fields.querySelector('input').focus();
}

async function updateProject(projectId, changes) {
  if (!localWorkspace) return api('/api/project', { projectId, ...changes });
  const { action, id, text, done, revision, starred } = changes;
  if (action === 'star') {
    const stars = new Set(localItems('stars'));
    if (starred) stars.add(projectId);
    else stars.delete(projectId);
    sessionStorage.setItem(localStoragePrefix + 'stars', JSON.stringify([...stars]));
    return;
  }
  const key = 'todos:' + projectId;
  const todos = localItems(key);
  const index = todos.findIndex((todo) => todo.id === id);
  if ((todos[index]?.revision ?? 0) !== revision) throw new Error('待办已更新，请刷新后再试。');
  if (action === 'delete') todos.splice(index, 1);
  else {
    const saved = { id, text, done, revision: revision + 1 };
    if (index < 0) todos.push(saved);
    else todos[index] = saved;
  }
  sessionStorage.setItem(localStoragePrefix + key, JSON.stringify(todos));
}

async function updateProjectControl(control, projectId, changes) {
  control.disabled = true;
  try {
    await updateProject(projectId, changes);
    await load();
  } catch (error) {
    if (control.matches('[data-todo-done]')) control.checked = !changes.done;
    notify(error.message);
  } finally {
    control.disabled = false;
  }
}

function openRosterEditor(kind, id) {
  if (!state || editor.open) return;
  const item = state[kind].find((entry) => entry.id === id);
  const label = rosterLabels[kind];
  editing = { type: 'roster', kind, item };
  formMessage.textContent = '';
  form.querySelector('[type="submit"]').disabled = false;
  document.querySelector('#dialog-title').textContent = (item ? '修改' : '新增') + label;
  fields.innerHTML = '<label>' + label + '名称<input name="name" aria-label="' + label +
    '名称" maxlength="64" required value="' + h(item?.name) + '"></label>' +
    (kind === 'projects' ? '<label>项目说明（选填）<input name="description" maxlength="180" value="' +
      h(item?.description) + '"></label>' : '');
  editor.showModal();
  fields.querySelector('input').focus();
}

async function updateRoster(kind, item, changes) {
  const { id = '', name, description = '', active = true, revision = 0 } = { ...item, ...changes };
  if (!name.trim()) throw new Error('请填写名称。');
  if (localWorkspace) {
    const saved = { id: id || crypto.randomUUID(), name: name.trim(), description: description.trim(), active, revision: revision + 1 };
    const items = [...state[kind]];
    const index = items.findIndex((entry) => entry.id === id);
    if (index < 0) items.push(saved);
    else items[index] = saved;
    sessionStorage.setItem(localStoragePrefix + kind, JSON.stringify(items));
  } else {
    await api('/api/roster', { kind, id, name, description, active, revision });
  }
}

async function toggleRoster(button) {
  const { kind, id } = button.dataset;
  const item = state?.[kind].find((entry) => entry.id === id);
  if (!item) return;
  const active = item.active === false;
  if (!active && !window.confirm('移除「' + item.name + '」？历史周报和评分会保留。')) return;
  button.disabled = true;
  try {
    await updateRoster(kind, item, { active });
    await load();
    notify(active ? '已恢复' : '已移除');
  } catch (error) {
    notify(error.message);
  } finally {
    button.disabled = false;
  }
}

function saveLocalTrash(reportWeek, entries, deleted) {
  sessionStorage.setItem(localStoragePrefix + reportWeek, JSON.stringify(entries));
  sessionStorage.setItem(localStoragePrefix + 'trash:' + reportWeek, JSON.stringify(deleted));
}

async function deleteReport(button) {
  if (!state) return;
  const { memberId, projectId } = button.dataset;
  const entry = find(memberId, projectId);
  if (!entry) return;
  if (!window.confirm('删除这条周报？它会从汇总中移除，并可在「已删除周报」里恢复。')) return;
  const reportWeek = week;
  button.disabled = true;
  try {
    if (localWorkspace) {
      const removed = { ...entry, id: crypto.randomUUID(), deletedAt: new Date().toISOString() };
      saveLocalTrash(reportWeek, records().filter((item) => item !== entry), [removed, ...state.deletedEntries]);
    } else {
      await api('/api/trash', { action: 'delete', week: reportWeek, memberId, projectId, revision: entry.revision });
    }
    if (week === reportWeek && getRoute().view === 'record') {
      history.replaceState(null, '', location.pathname + location.search + '#matrix');
    }
    await load();
    notify('周报已删除');
  } catch (error) {
    notify(error.message);
  } finally {
    button.disabled = false;
  }
}

async function restoreReport(button) {
  if (!state) return;
  const id = button.dataset.restoreReport;
  const reportWeek = week;
  button.disabled = true;
  try {
    if (localWorkspace) {
      const removed = state.deletedEntries.find((item) => item.id === id);
      if (!removed) return;
      if (find(removed.member_id, removed.project_id)) {
        throw new Error('同一成员和项目已有周报。先删除现有周报，再恢复这一条。');
      }
      const { id: removedId, deletedAt, ...entry } = removed;
      saveLocalTrash(reportWeek, [...records(), entry], state.deletedEntries.filter((item) => item.id !== removedId));
    } else {
      await api('/api/trash', { action: 'restore', week: reportWeek, id });
    }
    await load();
    notify('周报已恢复');
  } catch (error) {
    notify(error.message);
  } finally {
    button.disabled = false;
  }
}

function onChangeWeek(next) {
  week = next;
  syncUrl();
  load();
}
function notify(message) {
  const status = document.querySelector('#status');
  status.textContent = message;
  status.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.hidden = true; }, 3500);
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.week) onChangeWeek(iso(offset(dateAt(week), Number(button.dataset.week))));
  if ('edit' in button.dataset) openEntry(button.dataset.edit, button.dataset.memberId);
  if ('importMarkdown' in button.dataset &&
      (!editing.dirty || window.confirm('导入会替换表单里未保存的内容。继续导入吗？'))) markdownFile.click();
  if (button.dataset.insertMedia) {
    const input = button.closest('.body-editor').querySelector('.report-editor');
    const kind = button.dataset.insertMedia;
    mediaPickerTarget = { input, kind, range: selectionFor(input) };
    mediaFiles.accept = mediaTypes[kind].join(',');
    mediaFiles.click();
  }
  if ('playVideo' in button.dataset) {
    const video = button.parentElement.querySelector('video');
    showMedia(video, fields.contains(video) ? editing.media : undefined, true);
  }
  if ('removeMedia' in button.dataset) {
    const figure = button.closest('[data-report-token]');
    const input = figure.closest('.report-editor');
    const range = document.createRange();
    range.setStartBefore(figure);
    range.collapse(true);
    clearMedia(figure);
    const next = figure.nextSibling;
    if (next?.nodeType === Node.TEXT_NODE && next.data.startsWith(caretMarker)) {
      next.deleteData(0, 1);
      if (!next.data) next.remove();
    }
    figure.remove();
    editing.dirty = true;
    setEditorSelection(input, range);
  }
  if ('editRoster' in button.dataset) openRosterEditor(button.dataset.kind, button.dataset.id);
  if ('toggleRoster' in button.dataset) toggleRoster(button);
  if ('deleteReport' in button.dataset) deleteReport(button);
  if ('restoreReport' in button.dataset) restoreReport(button);
  if (button.dataset.projectStar) {
    const project = state?.projects.find((item) => item.id === button.dataset.projectStar);
    if (project) updateProjectControl(button, project.id, { action: 'star', starred: !project.starred });
  }
  if ('editTodo' in button.dataset) openTodoEditor(button.dataset.editTodo);
  if (button.dataset.deleteTodo) {
    const todo = state?.projectTodos?.items?.find((item) => item.id === button.dataset.deleteTodo);
    if (todo && window.confirm('删除这条项目待办？')) {
      updateProjectControl(button, getRoute().id, { action: 'delete', id: todo.id, revision: todo.revision });
    }
  }
  if ('addTask' in button.dataset) {
    const list = fields.querySelector('.task-list');
    list.insertAdjacentHTML('beforeend', taskRow());
    editing.dirty = true;
    refreshTaskControls();
    list.lastElementChild.querySelector('[data-task-text]').focus();
  }
  if ('removeTask' in button.dataset) {
    const row = button.closest('.task-edit');
    const adjacent = row.nextElementSibling ?? row.previousElementSibling;
    row.remove();
    editing.dirty = true;
    refreshTaskControls();
    adjacent?.querySelector('[data-task-text]').focus();
  }
  if ('close' in button.dataset && !form.querySelector('[type="submit"]').disabled) editor.close();
  if ('retry' in button.dataset) load();
  if (button.dataset.go) location.hash = button.dataset.go;
});
main.addEventListener('change', (event) => {
  const checkbox = event.target;
  if (!checkbox.matches('[data-todo-done]')) return;
  const todo = state?.projectTodos?.items?.find((item) => item.id === checkbox.dataset.todoDone);
  if (todo) updateProjectControl(checkbox, getRoute().id, { ...todo, action: 'save', done: checkbox.checked });
});
markdownFile.addEventListener('change', () => {
  const file = markdownFile.files[0];
  markdownFile.value = '';
  if (file && editor.open) importMarkdown(file);
});
mediaFiles.addEventListener('change', () => {
  const files = [...mediaFiles.files];
  const target = mediaPickerTarget;
  mediaFiles.value = '';
  mediaPickerTarget = null;
  if (target && editor.open) addMedia(files, target.input, target.range, target.kind);
});
document.addEventListener('selectionchange', () => {
  const selection = document.getSelection();
  const input = document.activeElement?.closest('.report-editor');
  if (input && selection.rangeCount) {
    const range = selection.getRangeAt(0);
    if (input.contains(range.startContainer) && input.contains(range.endContainer)) editorRanges.set(input, range.cloneRange());
  }
});
fields.addEventListener('paste', (event) => {
  const input = event.target.closest('.report-editor');
  if (!input || !event.clipboardData) return;
  event.preventDefault();
  insertTransfer(input, selectionFor(input), event.clipboardData);
});
fields.addEventListener('dragover', (event) => {
  const input = event.target.closest('.report-editor');
  if (!input) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  input.classList.add('drop-target');
});
fields.addEventListener('dragleave', (event) => {
  const input = event.target.closest('.report-editor');
  if (input && !input.contains(event.relatedTarget)) input.classList.remove('drop-target');
});
fields.addEventListener('drop', (event) => {
  const input = event.target.closest('.report-editor');
  if (!input) return;
  event.preventDefault();
  input.classList.remove('drop-target');
  insertTransfer(input, dropRange(input, event.clientX, event.clientY), event.dataTransfer);
});
fields.addEventListener('beforeinput', (event) => {
  const input = event.target.closest('.report-editor');
  if (!input || !event.cancelable || event.isComposing) return;
  if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
    event.preventDefault();
    insertInBody(input, selectionFor(input), '\n', true);
  }
});
personPicker.addEventListener('change', () => {
  if (!state) return;
  state.memberId = personPicker.value || null;
  sessionStorage.setItem(personStorage, personPicker.value);
  render();
});
write.addEventListener('click', () => {
  const route = getRoute();
  openEntry(route.view === 'project' ? route.id : undefined, route.view === 'member' ? route.id : undefined);
});
weekPicker.addEventListener('change', () => {
  if (weekPicker.value) onChangeWeek(iso(monday(dateAt(weekPicker.value))));
});
window.addEventListener('hashchange', () => {
  if (inviteKey(location.hash)) {
    location.reload();
    return;
  }
  window.scrollTo(0, 0);
  load();
});
function canRefreshWeek() {
  return state && !localWorkspace && !document.hidden && !document.querySelector('dialog[open]') &&
    ['matrix', 'scores'].includes(getRoute().view);
}
async function refreshVisibleWeek() {
  if (refreshingWeek || !canRefreshWeek()) return;
  const selectedWeek = week;
  const currentRequest = requestNumber;
  refreshingWeek = true;
  try {
    const updated = await api('/api/state?week=' + selectedWeek);
    if (currentRequest === requestNumber && canRefreshWeek() &&
        ['entries', 'members', 'projects'].some((key) => JSON.stringify(state[key]) !== JSON.stringify(updated[key]))) {
      const scrollLeft = [...main.querySelectorAll('.table-wrap')].map((table) => table.scrollLeft);
      const focus = document.activeElement;
      const focusAttribute = main.contains(focus) &&
        ['data-go', 'data-edit', 'data-project-star', 'href', 'aria-label'].find((attribute) => focus.hasAttribute(attribute));
      state = { ...updated, memberId: selectMember(updated.members) };
      render();
      main.querySelectorAll('.table-wrap').forEach((table, index) => { table.scrollLeft = scrollLeft[index] ?? 0; });
      if (focusAttribute) {
        main.querySelector('[' + focusAttribute + '="' + CSS.escape(focus.getAttribute(focusAttribute)) + '"]')?.focus({ preventScroll: true });
      }
    }
  } catch {
    // Keep the displayed data while a background refresh is unavailable.
  } finally {
    refreshingWeek = false;
  }
}
setInterval(refreshVisibleWeek, 15000);
document.addEventListener('visibilitychange', refreshVisibleWeek);
window.addEventListener('focus', refreshVisibleWeek);
fields.addEventListener('change', (event) => {
  const { name, value } = event.target;
  if (!['memberId', 'projectId'].includes(name)) return;
  const memberId = name === 'memberId' ? value : editing.memberId;
  const projectId = name === 'projectId' ? value : editing.projectId;
  if (!editing[name] && !find(memberId, projectId)) {
    editing[name] = value;
    return;
  }
  if (editing.dirty && !window.confirm('切换成员或项目会放弃当前未保存的修改。继续吗？')) {
    event.target.value = editing[name];
    return;
  }
  entryFields(memberId, projectId);
  fields.querySelector('select[name="' + name + '"]').focus();
});
fields.addEventListener('input', (event) => {
  const target = event.target;
  if (target.matches('[data-task-done], [data-task-progress]')) {
    const row = target.closest('.task-edit');
    const done = row.querySelector('[data-task-done]');
    const range = row.querySelector('[data-task-progress]');
    if (target === done) range.value = done.checked ? 100 : 0;
    done.checked = Number(range.value) === 100;
    range.setAttribute('aria-valuetext', range.value + '%');
    row.querySelector('[data-task-progress-value]').textContent = range.value + '%';
  }
  if (target.tagName !== 'SELECT') {
    editing.dirty = true;
    updateLiveScore();
    clearMedia();
  }
});
editor.addEventListener('close', () => clearMedia(fields));
editor.addEventListener('cancel', (event) => {
  if (form.querySelector('[type="submit"]').disabled) event.preventDefault();
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('[type="submit"]');
  const data = new FormData(form);
  if (editing.type === 'roster' || editing.type === 'todo') {
    const draft = editing;
    const text = data.get('text')?.trim();
    if (draft.type === 'todo' && (!text || text.length > 200)) {
      formMessage.textContent = '请填写待办内容（最多 200 字）。';
      return;
    }
    button.disabled = true;
    formMessage.textContent = '';
    try {
      if (draft.type === 'roster') await updateRoster(draft.kind, draft.item, Object.fromEntries(data));
      else await updateProject(draft.projectId, { action: 'save', id: draft.id, revision: draft.revision, done: draft.done, text });
      editor.close();
      await load();
      notify(draft.type === 'todo' ? '待办已保存' : '设置已保存');
    } catch (error) {
      formMessage.textContent = error.message;
    } finally {
      button.disabled = false;
    }
    return;
  }
  const { memberId, projectId, revision, week: reportWeek } = editing;
  const tasks = taskValues();
  const [progress, blockers, nextSteps] = reportBodyNames.map((name) =>
    serializeBody(fields.querySelector('[data-body-field="' + name + '"]')).trim());
  if ([progress, blockers, nextSteps].some((body) => body.length > 5000)) {
    formMessage.textContent = '每栏正文与附件引用合计最多 5000 字。';
    return;
  }
  if (!progress || tasks.some((task) => !task.text)) {
    formMessage.textContent = '请填写每项任务及本周进展。';
    return;
  }
  button.disabled = true;
  fields.inert = true;
  formMessage.textContent = '';
  try {
    await persistMedia([progress, blockers, nextSteps].join('\n'));
    if (localWorkspace) {
      const saved = {
        member_id: memberId, project_id: projectId, tasks, progress, blockers, next_steps: nextSteps,
        done: tasks.filter((task) => task.progress === 100).length, total: tasks.length, revision: revision + 1
      };
      const others = records().filter((entry) => entry.member_id !== memberId || entry.project_id !== projectId);
      sessionStorage.setItem(localStoragePrefix + reportWeek, JSON.stringify([...others, saved]));
    } else {
      await api('/api/entry', { week: reportWeek, memberId, projectId, revision, tasks, progress, blockers, nextSteps });
    }
    sessionStorage.setItem(personStorage, memberId);
    editor.close();
    await load();
    notify(localWorkspace ? '本地周报已保存' : '周报已保存');
  } catch (error) {
    formMessage.textContent = error.message;
  } finally {
    button.disabled = false;
    fields.inert = false;
  }
});
load();
