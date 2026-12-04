const main = document.querySelector('main');
const nav = document.querySelector('#navigation');
const editor = document.querySelector('#editor');
const form = document.querySelector('#editor-form');
const fields = document.querySelector('#form-fields');
const formMessage = document.querySelector('#form-message');
const weekPicker = document.querySelector('#week-picker');
const write = document.querySelector('#write');
const personPicker = document.querySelector('#person-picker');
const keyStorage = 'robot-notebook-team-key';
const personStorage = 'robot-notebook-team-member';
const linkKey = location.hash.match(/^#team=([a-f0-9]{64})$/)?.[1];
if (linkKey) {
  sessionStorage.setItem(keyStorage, linkKey);
  history.replaceState(null, '', location.pathname + location.search + '#matrix');
}
let workspaceKey = sessionStorage.getItem(keyStorage);
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const apiOrigin = isLocal ? '' : 'https://robot-learning-notebook.speedyclover64.chatgpt.site';
const urlParams = new URLSearchParams(location.search);
const dateParts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
const format = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });

function dateAt(iso) { return new Date(iso + 'T00:00:00Z'); }
function iso(date) { return date.toISOString().slice(0, 10); }
function offset(date, days) { return new Date(date.getTime() + days * 86400000); }
function monday(date) { return offset(date, -((date.getUTCDay() + 6) % 7)); }
const currentWeek = iso(monday(dateAt(dateParts.format(new Date()))));
const initialWeek = urlParams.get('week');
let week = /^\d{4}-\d{2}-\d{2}$/.test(initialWeek ?? '') && !isNaN(dateAt(initialWeek)) ? iso(monday(dateAt(initialWeek))) : currentWeek;
let demo = !workspaceKey;
let state;
let requestNumber = 0;
let editing;
let toastTimer;

const icons = {
  star: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  ppmt: '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5m-9 5v8"/>',
  tcl: '<path d="m14 7 3-3m0 7 3-3m-7-3 6 6-4 4a4 4 0 0 1-6-6zM10 14l-6 6"/>',
  research: '<path d="M9 3h6m-5 0v7l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 15h8"/>',
  infrastructure: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>'
};
const icon = (key) => '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[key] + '</svg>';
const h = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const current = (active) => active ? ' aria-current="page"' : '';
const percent = (done, total) => total ? (Math.round(1000 * done / total) / 10) + '%' : '—';
const tally = (records) => records.reduce((sum, item) => item.total === null ? sum : { done: sum.done + item.done, total: sum.total + item.total, rated: sum.rated + 1 }, { done: 0, total: 0, rated: 0 });
const find = (memberId, projectId) => records().find((entry) => entry.member_id === memberId && entry.project_id === projectId);
const exampleMembers = [
  { id: 'sample-a', name: '成员 A' }, { id: 'sample-b', name: '成员 B' },
  { id: 'sample-c', name: '成员 C' }, { id: 'sample-d', name: '成员 D' },
  { id: 'sample-e', name: '成员 E' }
];
const exampleProjects = [
  { id: 'star', name: '机器人操作', description: '任务验证与样机测试' },
  { id: 'ppmt', name: '数据采集', description: '流程验证与样本筛选' },
  { id: 'tcl', name: '仿真评估', description: '仿真复现与结果分析' },
  { id: 'research', name: '预研课题', description: '实验方案与早期验证' },
  { id: 'infrastructure', name: '基础建设', description: '设备、环境和工具维护' }
];
const example = [
  ['sample-a','research','完成第一轮模型训练，已导出推理结果。',3,4],
  ['sample-b','infrastructure','完成两项场地准备工作，正在核对设备清单。',2,4],
  ['sample-c','star','完成遥操流程核对，等待样机验收。',0,1],
  ['sample-c','ppmt','验证采集流程，完成一批样本的筛选。',3,4],
  ['sample-d','tcl','完成第一轮复现，记录了待验证的问题。',3,4],
  ['sample-d','research','整理预研场景及下一轮评估设置。',1,2],
  ['sample-e','research','完成两组对比实验，待补充跨场景结果。',2,3]
].map(([member_id, project_id, progress, done, total]) => ({ member_id, project_id, progress, done, total, blockers: '', next_steps: '', revision: 0 }));
function records() { return state.entries; }

function demoEntries() {
  const remembered = JSON.parse(sessionStorage.getItem('robot-notebook-demo:' + week) || '[]');
  const defaults = week === currentWeek ? example : [];
  return [...defaults, ...remembered].filter((record) => {
    const edited = remembered.find((item) => item.member_id === record.member_id && item.project_id === record.project_id);
    return !edited || edited === record;
  });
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

async function load() {
  const serial = ++requestNumber;
  state = undefined;
  weekPicker.value = week;
  document.querySelector('#week-label').textContent = format.formatRange(dateAt(week), offset(dateAt(week), 6));
  write.hidden = true;
  main.innerHTML = '<p class="message" role="status">正在加载团队周报…</p>';
  try {
    const result = demo
      ? { projects: exampleProjects, members: exampleMembers, entries: demoEntries() }
      : await api('/api/state?week=' + week);
    if (serial !== requestNumber) return;
    state = { ...result, memberId: selectMember(result.members) ?? (demo ? exampleMembers[0].id : null) };
    render();
  } catch (error) {
    if (serial !== requestNumber) return;
    state = undefined;
    main.innerHTML = '<p class="message" role="alert">' + h(error.message) +
      ' <button class="secondary" data-retry>重试</button> <button class="secondary" data-demo>查看示例</button></p>';
  }
}

function renderNav(view) {
  const link = (key, label) => '<a class="nav-link" href="#' + key + '"' + current(view === key) + '>' + label + '</a>';
  nav.innerHTML = link('matrix', '项目进展') + link('mine', '成员周报') + link('scores', '评分汇总');
}

function projectStrip(id) {
  return '<nav class="project-strip" aria-label="项目导航">' + state.projects.map((project) =>
    '<a class="project-link" href="#project/' + h(project.id) + '"' + current(id === project.id) + '>' +
    icon(project.id) + h(project.name) + '</a>'
  ).join('') + '</nav>';
}

function matrix() {
  const rows = state.members.map((member) => '<tr><th scope="row"><a class="row-person" href="#member/' + h(member.id) + '">' + h(member.name) + '</a></th>' +
    state.projects.map((project) => {
      const row = find(member.id, project.id);
      if (!row && (member.id !== state.memberId || demo)) return '<td><span class="empty-cell" aria-label="未填写">—</span></td>';
      const act = !row ? 'data-edit="' + project.id + '"' : 'data-go="#record/' + member.id + '/' + project.id + '"';
      return '<td><button type="button" class="matrix-cell cell-button" ' + act + ' aria-label="' + h(member.name + ' · ' + project.name + (row ? ' · 查看进展' : ' · 填写进展')) + '">' +
        (row ? '<strong>' + h(row.progress.split('\n')[0]) + '</strong><em>' + (row.total ? row.done + '/' + row.total + ' · ' + percent(row.done, row.total) : '待评分') + '</em>' : '<em>＋ 填写进展</em>') + '</button></td>';
    }).join('') + '</tr>').join('');
  return '<header class="report-heading"><h1>项目周报</h1><p>按项目和成员查看每周进展。</p></header>' + projectStrip() +
    '<section><div class="section-head"><h2>周进展矩阵</h2></div>' +
    '<div class="table-wrap" tabindex="0" aria-label="可横向滚动的周进展矩阵"><table class="matrix"><thead><tr><th scope="col">成员</th>' +
    state.projects.map((project) => '<th scope="col"><a href="#project/' + project.id + '">' + h(project.name) + '</a></th>').join('') + '</tr></thead><tbody>' +
    rows + '</tbody></table></div><p class="legend">— 表示未填写。完成率按周报中的任务清单计算。</p></section>';
}

function scoreTag(entry) {
  return '<span class="pill">' + (entry?.total ? entry.done + '/' + entry.total + ' · ' + percent(entry.done, entry.total) : entry ? '待评分' : '未填写') + '</span>';
}

function recordCard(entry, member, project, axis) {
  const editable = member.id === state.memberId;
  const title = axis === 'project' ? '<a class="card-person" href="#member/' + h(member.id) + '">' + '<h2>' + h(member.name) + '</h2></a>' :
    '<h2><a href="#project/' + project.id + '">' + h(project.name) + '</a></h2>';
  const tasks = entry?.tasks?.length
    ? '<h3>本周任务</h3><ul class="checklist">' + entry.tasks.map((task) =>
      '<li><span class="mark" role="img" aria-label="' + (task.done ? '已完成">✓' : '待完成">○') + '</span><span>' + h(task.text) + '</span></li>'
    ).join('') + '</ul>' : '';
  return '<article class="card"><div class="card-top">' + title + scoreTag(entry) + '</div>' + tasks +
    (entry ? '<h3>本周进展</h3><p class="body-text">' + h(entry.progress) + '</p>' +
      (entry.blockers ? '<h3>问题与风险</h3><p class="body-text">' + h(entry.blockers) + '</p>' : '') +
      (entry.next_steps ? '<h3>下周计划</h3><p class="body-text">' + h(entry.next_steps) + '</p>' : '') :
      '<p class="hint">这周还没有提交进展。</p>') +
    (editable ? '<div class="card-actions"><button class="secondary" type="button" data-edit="' + project.id + '" data-member-id="' + h(member.id) + '">' + (entry ? '编辑周报' : '添加周报') + '</button></div>' : '') + '</article>';
}

function projectPage(project) {
  const entries = records().filter((entry) => entry.project_id === project.id);
  const total = tally(entries);
  return projectStrip(project.id) + '<header class="page-heading"><div><h1>' + h(project.name) + '</h1><p>' + h(project.description) + '</p></div>' +
    '<span class="pill">' + (total.total ? total.done + '/' + total.total + ' · ' + percent(total.done, total.total) : '暂无评分') + '</span></header>' +
    '<div class="cards">' + state.members.map((member) => recordCard(find(member.id, project.id), member, project, 'project')).join('') + '</div>';
}

function memberPage(member, own) {
  if (!member) return '<header class="page-heading"><div><h1>成员周报</h1><p>从上方选择你的名字，再按项目填写。</p></div></header>';
  return '<header class="page-heading"><div><h1>' + h(member.name) + ' · 周报</h1><p>' +
    (own && !demo ? '填写本周进展和任务评分。' : '这名成员在各项目的本周进展。') + '</p></div></header><div class="cards">' +
    state.projects.map((project) => recordCard(find(member.id, project.id), member, project, 'member')).join('') + '</div>';
}

function summaryTable(groups, type) {
  const result = groups.map((group) => {
    const totals = tally(records().filter((entry) => entry[type + '_id'] === group.id));
    return '<tr><th scope="row"><a href="#' + type + '/' + h(group.id) + '">' + h(group.name) + '</a></th><td>' + totals.rated +
      '</td><td>' + (totals.total ? totals.done + ' / ' + totals.total : '—') + '</td><td><span class="meter">' +
      (totals.total ? '<progress max="' + totals.total + '" value="' + totals.done + '" aria-label="完成率"></progress>' : '') +
      percent(totals.done, totals.total) + '</span></td></tr>';
  }).join('');
  return '<div class="table-wrap"><table class="summary-table"><thead><tr><th scope="col">' + (type === 'project' ? '项目' : '成员') +
    '</th><th scope="col">已评分</th><th scope="col">完成 / 计划</th><th scope="col">完成率</th></tr></thead><tbody>' + result + '</tbody></table></div>';
}

function scores() {
  const total = tally(records());
  return '<header class="page-heading"><div><h1>评分汇总</h1><p>汇总完成率 = 全部已完成任务数 ÷ 全部计划任务数。未评分的记录不计入。</p></div></header>' +
    '<div class="card summary-total"><p class="hint">团队完成率</p><p class="big">' + percent(total.done, total.total) + '</p><p>' +
    (total.total ? total.done + ' / ' + total.total + ' 项任务 · ' + total.rated + ' 条已评分记录' : '本周暂无评分') +
    '</p></div><div class="section-head"><h2>按项目汇总</h2></div>' + summaryTable(state.projects, 'project') +
    '<div class="section-head"><h2>按成员汇总</h2></div>' + summaryTable(state.members, 'member');
}

function render() {
  if (!state) return;
  let { view, id } = getRoute();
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
      recordCard(selected, member, detailProject, 'project');
    label = '进展详情';
  } else if (view === 'mine' || (view === 'member' && member)) { content = memberPage(member, view === 'mine'); label = view === 'mine' ? '成员周报' : member.name; }
  else if (view === 'scores') { content = scores(); label = '评分汇总'; }
  else { view = 'matrix'; content = matrix(); label = '项目进展'; }
  main.innerHTML = content;
  document.querySelector('#mode-label').textContent = demo ? '示例数据' : '团队周报';
  document.title = label + ' · 机器人学习研究站';
  write.hidden = false;
  personPicker.hidden = view !== 'mine';
  personPicker.innerHTML = '<option value="">选择成员</option>' + state.members.map((item) =>
    '<option value="' + h(item.id) + '"' + (state.memberId === item.id ? ' selected' : '') + '>' + h(item.name) + '</option>'
  ).join('');
  renderNav(view === 'member' ? 'mine' : view);
}

function textarea(name, label, value, required = '') {
  return '<label>' + label + '<textarea name="' + name + '" rows="2" maxlength="5000" ' + required + '>' + h(value ?? '') + '</textarea></label>';
}

function options(items, selected, label) {
  return '<option value="">选择' + label + '</option>' + items.map((item) =>
    '<option value="' + h(item.id) + '"' + (item.id === selected ? ' selected' : '') + '>' + h(item.name) + '</option>'
  ).join('');
}

function taskRow({ text = '', done = false } = {}) {
  return '<div class="task-edit"><input data-task-done type="checkbox"' + (done ? ' checked' : '') + '>' +
    '<input data-task-text type="text" maxlength="200" required placeholder="例如：完成数据采集试跑" value="' + h(text) + '">' +
    '<button class="icon-button" type="button" data-remove-task title="移除任务">×</button></div>';
}

function taskValues() {
  return [...fields.querySelectorAll('.task-edit')].map((row) => ({
    text: row.querySelector('[data-task-text]').value.trim(),
    done: row.querySelector('[data-task-done]').checked
  }));
}

function updateLiveScore() {
  const score = fields.querySelector('#live-score');
  if (!score) return;
  const planned = taskValues().filter((task) => task.text);
  const done = planned.filter((task) => task.done).length;
  score.textContent = planned.length
    ? '完成率 ' + done + ' / ' + planned.length + ' · ' + percent(done, planned.length)
    : '写下本周任务，勾选已经完成的项。';
}

function refreshTaskControls() {
  const rows = [...fields.querySelectorAll('.task-edit')];
  rows.forEach((row, index) => {
    const item = '第 ' + (index + 1) + ' 项任务';
    row.querySelector('[data-task-text]').setAttribute('aria-label', item);
    row.querySelector('[data-task-done]').setAttribute('aria-label', '完成' + item);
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
  fields.innerHTML = '<p class="form-week">' + format.formatRange(dateAt(editing.week), offset(dateAt(editing.week), 6)) + '</p>' +
    '<div class="field-row"><label>成员<select name="memberId" aria-label="成员" required>' + options(state.members, memberId, '成员') + '</select></label>' +
    '<label>项目<select name="projectId" aria-label="项目" required>' + options(state.projects, projectId, '项目') + '</select></label></div>' +
    '<section aria-labelledby="task-label"><div class="task-heading"><strong id="task-label">本周任务</strong>' +
    '<button class="secondary" type="button" data-add-task>＋ 添加任务</button></div>' +
    '<div class="task-list">' + tasks.map(taskRow).join('') + '</div><small id="live-score" aria-live="polite"></small></section>' +
    textarea('progress', '本周进展', entry?.progress, 'required') + textarea('blockers', '问题与风险（选填）', entry?.blockers) +
    textarea('nextSteps', '下周计划（选填）', entry?.next_steps) +
    (demo ? '<p class="demo-hint">示例周报仅保存在当前标签页。</p>' : '');
  refreshTaskControls();
}

function openEntry(projectId = '', memberId = state?.memberId ?? '') {
  if (!state || editor.open) return;
  editing = { week };
  formMessage.textContent = '';
  form.querySelector('[type="submit"]').disabled = false;
  entryFields(memberId, projectId);
  editor.showModal();
  (fields.querySelector('select:invalid') ?? fields.querySelector('[data-task-text]')).focus();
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
  if ('demo' in button.dataset) {
    sessionStorage.removeItem(keyStorage);
    workspaceKey = null;
    demo = true;
    load();
  }
  if ('edit' in button.dataset) openEntry(button.dataset.edit, button.dataset.memberId);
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
  window.scrollTo(0, 0);
  if (demo && state) render();
  else load();
});
setInterval(async () => {
  if (!state || demo || document.hidden || editor.open || getRoute().view !== 'scores') return;
  const selectedWeek = week;
  const currentRequest = requestNumber;
  try {
    const updated = await api('/api/state?week=' + selectedWeek);
    if (state && currentRequest === requestNumber && !demo && !editor.open && getRoute().view === 'scores' &&
        JSON.stringify(state.entries) !== JSON.stringify(updated.entries)) {
      state = { ...updated, memberId: selectMember(updated.members) };
      render();
    }
  } catch {
    // Keep the visible summary while a background refresh is unavailable.
  }
}, 15000);
fields.addEventListener('change', (event) => {
  const { name, value } = event.target;
  if (!['memberId', 'projectId'].includes(name)) return;
  if (editing.dirty && !window.confirm('切换成员或项目会放弃当前未保存的修改。继续吗？')) {
    event.target.value = editing[name];
    return;
  }
  entryFields(name === 'memberId' ? value : editing.memberId, name === 'projectId' ? value : editing.projectId);
  fields.querySelector('select[name="' + name + '"]').focus();
});
fields.addEventListener('input', (event) => {
  if (event.target.tagName !== 'SELECT') {
    editing.dirty = true;
    updateLiveScore();
  }
});
editor.addEventListener('cancel', (event) => {
  if (form.querySelector('[type="submit"]').disabled) event.preventDefault();
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('[type="submit"]');
  const data = new FormData(form);
  const { memberId, projectId, revision, week: reportWeek } = editing;
  const tasks = taskValues();
  const progress = data.get('progress').trim();
  const blockers = data.get('blockers').trim();
  const nextSteps = data.get('nextSteps').trim();
  if (!progress || tasks.some((task) => !task.text)) {
    formMessage.textContent = '请填写每项任务及本周进展。';
    return;
  }
  button.disabled = true;
  formMessage.textContent = '';
  try {
    if (demo) {
      const saved = {
        member_id: memberId, project_id: projectId, tasks, progress, blockers, next_steps: nextSteps,
        done: tasks.filter((task) => task.done).length, total: tasks.length, revision: revision + 1
      };
      const others = records().filter((entry) => entry.member_id !== memberId || entry.project_id !== projectId);
      sessionStorage.setItem('robot-notebook-demo:' + reportWeek, JSON.stringify([...others, saved]));
    } else {
      await api('/api/entry', { week: reportWeek, memberId, projectId, revision, tasks, progress, blockers, nextSteps });
    }
    sessionStorage.setItem(personStorage, memberId);
    editor.close();
    await load();
    notify(demo ? '示例周报已保存' : '周报已保存');
  } catch (error) {
    formMessage.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
load();
