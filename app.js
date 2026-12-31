const $ = (selector) => document.querySelector(selector);
const icon = (name) => `<svg aria-hidden="true"><use href="#icon-${name}"/></svg>`;
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const titles = { today: '今天', calendar: '日历', tasks: '待办', reminders: '提醒' };
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const collections = ['tasks', 'reminders'];
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
const cloudApi = document.documentElement.dataset.apiOrigin || '';
const deviceOnly = document.documentElement.dataset.edition === 'local';
const sitePath = new URL('./', location.href).pathname;
const storagePrefix = `dayorder-v1${deviceOnly || cloudApi ? `-local:${sitePath}` : ''}`;
const initialStore = () => ({ tasks: [], reminders: [], pending: { tasks: [], reminders: [] } });
const homeScreen = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let storageFailed = false;
function readStorage(key) {
  try { return localStorage.getItem(`${storagePrefix}-${key}`); }
  catch { storageFailed = true; return null; }
}
function writeStorage(key, value) {
  try {
    if (value === null) localStorage.removeItem(`${storagePrefix}-${key}`);
    else localStorage.setItem(`${storagePrefix}-${key}`, value);
    return true;
  } catch { storageFailed = true; return false; }
}
function storedRecords(key) {
  try { return JSON.parse(readStorage(key)) || initialStore(); }
  catch { return initialStore(); }
}

let mode = !deviceOnly && readStorage('mode') === 'account' ? 'account' : 'device';
let store = storedRecords(mode);
let accessToken = cloudApi ? readStorage('token') : null;
let authenticated = false;
let connectionLost = !navigator.onLine;
let syncing = null;
let syncSoon = 0;
let sessionBusy = false;
let registration = null;
let subscription = null;
let editor = null;
let filter = 'open';
let confirmation = false;
let toastTimer;

const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });
const weekdayFormat = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' });
const fullDateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full' });
const pad = (value) => String(value).padStart(2, '0');
const dateKey = (date = new Date()) => `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const fromKey = (key) => new Date(`${key}T12:00:00`);
const monthKey = (date) => dateKey(date).slice(0, 7);
const today = () => dateKey();
let selected = today();
let month = monthKey(new Date());
let miniMonth = month;
let view = getView();
let lastDay = today();

function getView() {
  const route = location.hash.slice(1);
  return Object.hasOwn(titles, route) ? route : 'today';
}
function navigate(next) {
  if (view === next) { render(); return; }
  history.pushState(null, '', `#${next}`);
  view = next;
  render();
  window.scrollTo(0, 0);
}

function active(type) { return store[type].filter((record) => !record.deleted); }
function get(type, id) { return store[type].find((record) => record.id === id); }
function mergeRecords(current, incoming) {
  const records = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    const previous = records.get(item.id);
    if (!previous || item.updatedAt >= previous.updatedAt) records.set(item.id, item);
  }
  return [...records.values()];
}
function refreshLocal() {
  if (storageFailed) return;
  const latest = storedRecords(mode);
  for (const type of collections) {
    store[type] = mergeRecords(store[type], latest[type]);
    store.pending[type] = latest.pending[type];
  }
}
function saveLocal() { return writeStorage(mode, JSON.stringify(store)); }
function pendingCount() { return store.pending.tasks.length + store.pending.reminders.length; }
function randomId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
function writeRecords(type, changes) {
  refreshLocal();
  for (const change of changes) {
    const previous = get(type, change.id);
    const record = { ...previous, ...change, updatedAt: Math.max(Date.now(), (previous?.updatedAt || 0) + 1) };
    store[type] = mergeRecords(store[type], [record]);
    if (!deviceOnly) store.pending[type] = mergeRecords(store.pending[type], [record]);
  }
  saveLocal();
  render();
  if (authenticated) {
    if (cloudApi && !syncing && navigator.onLine) void sync();
    else scheduleSync(160);
  }
}

async function api(path, body, keepalive = false) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 15000);
  try {
    const headers = new Headers();
    if (cloudApi && accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const response = await fetch(`${cloudApi}/api/${path}`, {
      cache: 'no-store', signal: abort.signal, headers,
      ...(cloudApi ? { credentials: 'omit', keepalive: keepalive && new TextEncoder().encode(payload).length <= 30_000 } : {}),
      ...(body === undefined ? {} : {
        method: 'POST', body: payload,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || '服务器暂时无法响应。'), { status: response.status });
    return data;
  } finally { clearTimeout(timeout); }
}
function scheduleSync(delay) {
  clearTimeout(syncSoon);
  syncSoon = setTimeout(() => { void sync(); }, delay);
}
function flushOnHide() {
  if (!cloudApi || !authenticated || mode !== 'account' || !navigator.onLine) return;
  refreshLocal();
  if (!pendingCount()) return;
  // Leave these changes queued locally until a foreground sync acknowledges them.
  const batch = Object.fromEntries(collections.map((type) => [type, store.pending[type].slice(0, 1)]));
  void api('sync', batch, true).catch(() => {});
}
async function sync() {
  if (syncing) return syncing;
  if (!authenticated || mode !== 'account' || !navigator.onLine) return false;
  refreshLocal();
  // Send one bounded batch and preserve any records edited while it is in flight.
  const outgoing = Object.fromEntries(collections.map((type) => [type, store.pending[type].slice(0, cloudApi ? 3 : 50)]));
  const sending = collections.some((type) => outgoing[type].length);
  syncing = (async () => {
    try {
      const remote = await (sending ? api('sync', outgoing, true) : api('state'));
      if (!authenticated || mode !== 'account') return false;
      connectionLost = false;
      refreshLocal();
      for (const type of collections) {
        const acknowledged = new Map(outgoing[type].map((record) => [record.id, record.updatedAt]));
        store.pending[type] = store.pending[type].filter((record) => record.updatedAt !== acknowledged.get(record.id));
        store[type] = mergeRecords(remote[type], store.pending[type]);
      }
      saveLocal();
      if (pendingCount()) scheduleSync(120);
      return true;
    } catch (error) {
      if (error.status === 401) authenticated = false;
      else connectionLost = true;
      return false;
    }
  })();
  updateStatus();
  const result = await syncing;
  syncing = null;
  render();
  if ($('#sync-dialog').open && !sessionBusy) renderSyncDialog();
  return result;
}

function useAccount() {
  if (mode === 'account') return;
  refreshLocal();
  const previous = store;
  mode = 'account';
  store = storedRecords(mode);
  for (const type of collections) {
    store[type] = mergeRecords(store[type], previous[type]);
    store.pending[type] = mergeRecords(store.pending[type], previous[type]);
  }
  if (saveLocal() && writeStorage('mode', 'account')) writeStorage('device', null);
}

async function refreshSession() {
  if (deviceOnly || sessionBusy || !navigator.onLine) return;
  if (cloudApi && !accessToken) { updateStatus(); return; }
  try {
    const session = await api('session');
    connectionLost = false;
    authenticated = session.authenticated;
    if (authenticated) {
      useAccount();
      await sync();
    } else updateStatus();
  } catch {
    connectionLost = true;
    updateStatus();
  }
}

function updateStatus() {
  const label = $('#sync-label');
  const button = $('#sync-button');
  if (deviceOnly) {
    label.textContent = '备份与恢复';
    button.dataset.status = storageFailed ? 'pending' : 'local';
    button.setAttribute('aria-label', storageFailed ? '打开备份与恢复 · 存储不可用' : '打开备份与恢复');
    return;
  }
  let message = '连接同步';
  let status = 'local';
  if (storageFailed) { message = '存储不可用'; status = 'pending'; }
  else if (mode === 'account') {
    if (connectionLost || !navigator.onLine) { message = pendingCount() ? '待同步' : '离线'; status = 'pending'; }
    else if (!authenticated) { message = '重新连接'; status = 'pending'; }
    else if (syncing || pendingCount()) { message = '同步中'; status = 'pending'; }
    else { message = '已同步'; status = 'connected'; }
  }
  label.textContent = message;
  button.dataset.status = status;
  button.setAttribute('aria-label', `打开多端同步设置 · ${message}`);
}

function button(action, text, symbol, css = 'button-secondary', dataset = '') {
  return `<button type="button" class="button ${css}" data-action="${action}" ${dataset}>${symbol ? icon(symbol) : ''}<span>${text}</span></button>`;
}
function iconButton(action, label, symbol, dataset = '') {
  return `<button type="button" class="icon-button" data-action="${action}" aria-label="${label}" title="${label}" ${dataset}>${icon(symbol)}</button>`;
}
function section(title, control = '') { return `<div class="section-heading"><h2>${title}</h2>${control}</div>`; }
function empty(title, symbol = 'inbox', detail = '') {
  return `<div class="list-empty">${icon(symbol)}<strong>${title}</strong>${detail ? `<p>${detail}</p>` : ''}</div>`;
}
function sortTasks(tasks) {
  return [...tasks].sort((a, b) => Number(a.done) - Number(b.done)
    || (a.date || '9999').localeCompare(b.date || '9999')
    || Number(b.priority === 'high') - Number(a.priority === 'high')
    || b.updatedAt - a.updatedAt);
}
function taskRows(tasks) {
  return `<ul class="task-list">${sortTasks(tasks).map((task) => {
    const id = `data-id="${escape(task.id)}"`;
    const dateText = task.date ? (task.date === today() ? '今天' : dateFormat.format(fromKey(task.date))) : '未安排日期';
    const fields = (task.fields || []).slice(0, 2).map(({ label, value }) => `<span class="task-tag">${escape(label)}${value ? ` · ${escape(value)}` : ''}</span>`).join('');
    return `<li class="task-row${task.done ? ' is-completed' : ''}">
      <button type="button" class="task-check" role="checkbox" aria-checked="${task.done}" aria-label="${escape(task.title)}" data-action="toggle-task" ${id}>${icon('check')}</button>
      <button type="button" class="task-copy" data-action="edit-task" ${id}>
        <span class="task-title">${escape(task.title)}</span>
        <span class="task-meta">${icon('calendar')}${dateText}${task.priority === 'high' ? '<span class="task-tag is-high">高优先级</span>' : ''}${fields}</span>
      </button>${iconButton('edit-task', '编辑待办', 'more', id)}
    </li>`;
  }).join('')}</ul>`;
}

function calendar(displayMonth, compact = false) {
  const [year, monthNumber] = displayMonth.split('-').map(Number);
  const first = new Date(year, monthNumber - 1, 1, 12);
  const offset = (first.getDay() + 6) % 7;
  const marked = new Set(active('tasks').filter((task) => !task.done && task.date).map((task) => task.date));
  const side = `data-compact="${compact}"`;
  const current = today();
  const dayCells = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(year, monthNumber - 1, 1 + index - offset, 12);
    const key = dateKey(day);
    const chosen = key === (view === 'calendar' ? selected : current);
    const classes = `calendar-cell${monthKey(day) !== displayMonth ? ' is-outside' : ''}${key === current ? ' is-today' : ''}${chosen ? ' is-selected' : ''}`;
    return `<button type="button" class="${classes}" data-action="select-day" data-date="${key}" aria-label="${fullDateFormat.format(day)}${marked.has(key) ? '，有待办' : ''}" aria-pressed="${chosen}" ${key === current ? 'aria-current="date"' : ''}>${day.getDate()}${marked.has(key) ? '<span class="calendar-dot" aria-hidden="true"></span>' : ''}</button>`;
  }).join('');
  return `<section class="calendar-card" aria-label="${compact ? '日历概览' : '月历'}">
    <div class="calendar-heading"><h2>${year} 年 ${monthNumber} 月</h2><div class="calendar-controls">
      ${compact ? '' : button('calendar-today', '今天', '', 'button-secondary calendar-reset')}
      ${iconButton('prev-month', '上个月', 'left', side)}${iconButton('next-month', '下个月', 'right', side)}
    </div></div><div class="calendar-grid">${weekdays.map((day) => `<span class="calendar-weekday">${day}</span>`).join('')}${dayCells}</div>
  </section>`;
}

function reminderRows(reminders) {
  return `<ul class="reminder-list">${reminders.map((reminder) => {
    const id = `data-id="${escape(reminder.id)}"`;
    const zone = reminder.timeZone === timezone ? '' : ` · ${escape(reminder.timeZone)}`;
    return `<li class="reminder-row"><span class="reminder-icon">${icon('clock')}</span>
      <button type="button" class="reminder-copy" data-action="edit-reminder" ${id}>
        <span class="reminder-title">${escape(reminder.title)}</span>
        <span class="reminder-meta"><span class="reminder-time">${escape(reminder.time)}</span><span>每天${zone}</span></span>
      </button><button class="reminder-switch" type="button" role="switch" aria-label="${escape(reminder.title)}" aria-checked="${reminder.enabled}" data-action="toggle-reminder" ${id}></button></li>`;
  }).join('')}</ul>`;
}
function sortedReminders() { return active('reminders').sort((a, b) => a.time.localeCompare(b.time)); }

function todayView() {
  const current = today();
  const tasks = active('tasks');
  const due = tasks.filter((task) => task.date === current);
  const overdue = tasks.filter((task) => task.date && task.date < current && !task.done);
  const done = due.filter((task) => task.done).length;
  const count = due.length - done;
  return `<article class="hero-card">
    <div class="hero-content"><p class="hero-eyebrow">今日进度</p>
      <h2 class="hero-title">${count ? `还有 ${count} 项待办` : (due.length ? '今日待办已完成' : '今天还没有待办')}</h2>
      <div class="hero-progress-label"><span>今日完成</span><span>${done} / ${due.length}</span></div>
      <progress class="hero-progress" aria-label="今日完成进度" value="${done}" max="${due.length || 1}"></progress>
    </div><div class="hero-illustration" aria-hidden="true"><span class="orbit-sun"></span><span class="orbit-card"></span></div>
  </article>
  <section class="task-section">
    ${section('今日待办', due.length ? `<span class="section-count">${due.length} 项</span>` : '')}
    <form id="quick-task" class="quick-task">
      <label class="visually-hidden" for="quick-title">今天要做什么？</label>${icon('plus')}
      <input id="quick-title" name="title" maxlength="160" placeholder="今天要做什么？" required autocomplete="off">
      <button class="button button-secondary" type="submit">添加</button>
    </form>
    ${due.length ? taskRows(due) : empty('暂无待办', 'inbox', '在上方输入一件事，加入今天。')}
  </section>${overdue.length ? `<section class="task-section">${section('已逾期')}${taskRows(overdue)}</section>` : ''}`;
}
function calendarView() {
  const tasks = active('tasks').filter((task) => task.date === selected);
  return `${calendar(month)}<section class="task-section">
    ${section(`${dateFormat.format(fromKey(selected))}的待办`, button('new-task', '新建', 'plus', 'button-secondary', `data-date="${selected}"`))}
    ${tasks.length ? taskRows(tasks) : empty('这一天暂无待办', 'calendar')}
  </section>`;
}
function tasksView() {
  const tasks = active('tasks');
  const counts = { open: tasks.filter((task) => !task.done).length, done: tasks.filter((task) => task.done).length, all: tasks.length };
  const visible = tasks.filter((task) => filter === 'all' || task.done === (filter === 'done'));
  const labels = { open: '待完成', done: '已完成', all: '全部' };
  return `<section class="task-section"><div class="filter-bar" aria-label="筛选待办">${Object.entries(labels).map(([key, label]) =>
    `<button type="button" class="filter-chip" data-action="task-filter" data-filter="${key}" aria-pressed="${key === filter}">${label}<span>${counts[key]}</span></button>`).join('')}</div>
    ${visible.length ? taskRows(visible) : empty(`暂无${filter === 'all' ? '' : labels[filter] + '的'}待办`, 'inbox')}
  </section>`;
}
function notificationPanel() {
  let heading = '在此设备接收通知';
  let message = '开启后，日序在后台也能发送定时通知。';
  let controls = button('enable-push', '开启通知', 'reminders');
  if (deviceOnly || cloudApi) {
    heading = '页面内提醒';
    message = '日序在屏幕上打开时会显示提醒。';
    controls = '';
  } else if (iOS && !homeScreen) {
    heading = '先把日序添加到主屏幕';
    message = '在 iPhone 的 Safari 中点「分享 → 添加到主屏幕」，从图标打开日序，再开启通知。';
    controls = '';
  } else if (!isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    heading = '系统通知暂未可用';
    message = '系统通知需要支持网页推送的浏览器及 HTTPS 地址。日序打开时仍可显示提醒。';
    controls = '';
  } else if (!authenticated) {
    message = '连接同步后，可以在这台设备开启后台通知。';
    controls = button('open-sync', '连接同步', 'sync');
  } else if (Notification.permission === 'denied') {
    message = '通知已被系统关闭。请在系统或浏览器的通知设置中允许日序发送通知。';
    controls = '';
  } else if (subscription) {
    heading = '本机通知已开启';
    message = '提醒由服务端定时发送，已开启通知的设备都可接收。';
    controls = `${button('test-push', '发送测试', '')}${button('disable-push', '关闭本机通知', '')}`;
  }
  return `<section class="panel notification-panel"><div class="reminder-icon">${icon('reminders')}</div><div class="notification-copy"><h2>${heading}</h2><p>${message}</p>${controls ? `<div class="notification-actions">${controls}</div>` : ''}</div></section>`;
}
function remindersView() {
  const reminders = sortedReminders();
  return `<section class="task-section">
    ${section('每日提醒', button('new-reminder', '新建提醒', 'plus'))}
    ${reminders.length ? reminderRows(reminders) : empty('还没有每日提醒', 'clock', '可以设置每天固定时间提醒你。')}
  </section>${notificationPanel()}`;
}
const viewRenderers = { today: todayView, calendar: calendarView, tasks: tasksView, reminders: remindersView };

let mainMarkup = '';
let miniCalendarMarkup = '';
let miniRemindersMarkup = '';
function render() {
  const current = new Date();
  $('#top-date').textContent = `${dateFormat.format(current)} · ${weekdayFormat.format(current)}`;
  $('#page-title').textContent = titles[view];
  $('#page-subtitle').textContent = {
    today: fullDateFormat.format(current), calendar: '按日期查看和安排待办', tasks: '', reminders: '',
  }[view];
  for (const control of document.querySelectorAll('[data-view]')) {
    control.classList.toggle('is-active', control.dataset.view === view);
    if (control.dataset.view === view) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
  const nextMain = viewRenderers[view]();
  if (nextMain !== mainMarkup) {
    const quick = $('#quick-title');
    const focused = quick && document.activeElement === quick;
    const draft = quick?.value;
    const cursor = focused ? [quick.selectionStart, quick.selectionEnd] : null;
    $('#main-content').innerHTML = nextMain;
    mainMarkup = nextMain;
    if (draft && $('#quick-title')) $('#quick-title').value = draft;
    if (cursor && $('#quick-title')) {
      $('#quick-title').focus({ preventScroll: true });
      $('#quick-title').setSelectionRange(...cursor);
    }
  }
  const nextCalendar = view === 'calendar' ? '' : calendar(miniMonth, true);
  if (nextCalendar !== miniCalendarMarkup) {
    $('#mini-calendar').innerHTML = nextCalendar;
    miniCalendarMarkup = nextCalendar;
  }
  const reminders = sortedReminders().filter((reminder) => reminder.enabled).slice(0, 3);
  const nextReminders = view === 'reminders' ? '' : `<section class="panel reminders-card" aria-label="每日提醒概览">
    ${section('每日提醒', iconButton('new-reminder', '新建提醒', 'plus'))}
    ${reminders.length ? reminderRows(reminders) : empty('暂无启用的提醒', 'clock')}
  </section>`;
  if (nextReminders !== miniRemindersMarkup) {
    $('#mini-reminders').innerHTML = nextReminders;
    miniRemindersMarkup = nextReminders;
  }
  $('.right-rail').hidden = view === 'calendar';
  $('.page-layout').classList.toggle('without-rail', view === 'calendar');
  updateStatus();
}

function toast(message, error = false) {
  const element = document.createElement('div');
  element.className = `toast${error ? ' is-error' : ''}`;
  element.textContent = message;
  $('#toast-root').replaceChildren(element);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.remove(), 4300);
}

function formField(label, content) { return `<label class="form-field"><span>${label}</span>${content}</label>`; }
function dialogHeading(title, action) { return `<div class="dialog-heading"><h2>${title}</h2>${iconButton(action, '关闭', 'close')}</div>`; }
function customField({ label = '', value = '' } = {}) {
  return `<div class="custom-field">
    <input name="field-label" aria-label="字段名称" placeholder="例如：项目" maxlength="24" value="${escape(label)}">
    <input name="field-value" aria-label="字段内容" placeholder="填写内容" maxlength="120" value="${escape(value)}">
    ${iconButton('remove-field', '移除字段', 'close')}
  </div>`;
}
function edit(type, id, date) {
  const item = id ? get(type, id) : null;
  if (id && (!item || item.deleted)) return;
  editor = { type, id };
  confirmation = false;
  const task = type === 'tasks';
  const name = task ? '待办' : '提醒';
  const deadline = item?.date ?? date ?? (view === 'calendar' ? selected : today());
  const title = formField(task ? '待办名称' : '提醒内容', `<input name="title" required maxlength="160" value="${escape(item?.title || '')}" placeholder="${task ? '要做什么？' : '例如：每日复盘'}" autocomplete="off" autofocus>`);
  const details = task ? `<div class="form-grid">
      ${formField('安排日期', `<input name="date" type="date" value="${escape(deadline)}">`)}
      ${formField('优先级', `<select name="priority"><option value="normal">普通</option><option value="high" ${item?.priority === 'high' ? 'selected' : ''}>高优先级</option></select>`)}
    </div>${formField('备注', `<textarea name="notes" rows="3" maxlength="5000" placeholder="可以留空">${escape(item?.notes || '')}</textarea>`)}
    <details class="custom-fields" ${item?.fields?.length ? 'open' : ''}><summary>自定义字段</summary>
      <div id="custom-field-list">${(item?.fields || []).map(customField).join('')}</div>${button('add-field', '添加字段', 'plus')}</details>`
    : `${formField('每天几点提醒', `<input name="time" type="time" required value="${escape(item?.time || '09:00')}">`)}
       <p class="form-help">时区：${escape(item?.timeZone || timezone)}</p>`;
  $('#editor-form').innerHTML = `${dialogHeading(`${item ? '编辑' : '新建'}${name}`, 'close-editor')}${title}${details}
    <p class="form-error" role="alert" hidden></p><div class="dialog-actions">
    ${item ? button('delete-record', '删除', '', 'button-danger') : ''}
    ${button('close-editor', '取消', '')}<button type="submit" class="button button-primary">保存</button></div>`;
  $('#editor-dialog').showModal();
}
function editorSubmit(event) {
  event.preventDefault();
  if (!editor) return;
  const form = new FormData(event.target);
  const title = form.get('title').trim();
  if (!title) { showError(event.target, '请填写名称。'); return; }
  const previous = editor.id ? get(editor.type, editor.id) : null;
  const id = editor.id || randomId();
  const values = form.getAll('field-value');
  const fields = form.getAll('field-label').map((label, index) => ({ label: label.trim(), value: values[index].trim() }));
  if (fields.some((field) => !field.label && field.value)) { showError(event.target, '请给填写了内容的自定义字段起个名字。'); return; }
  const details = editor.type === 'tasks'
    ? { notes: form.get('notes'), date: form.get('date') || '', priority: form.get('priority'), done: previous?.done ?? false, fields: fields.filter((field) => field.label) }
    : { time: form.get('time'), enabled: previous?.enabled ?? true, timeZone: previous?.timeZone || timezone };
  if (editor.type === 'tasks' && !validDate(details.date)) { showError(event.target, '请选择有效日期。'); return; }
  if (editor.type === 'reminders' && !validTime(details.time)) { showError(event.target, '请选择有效时间。'); return; }
  writeRecords(editor.type, [{ id, title, ...details, deleted: false }]);
  if (editor.type === 'tasks' && !details.done && view === 'tasks' && filter === 'done') { filter = 'open'; render(); }
  toast(previous ? '已保存修改' : (editor.type === 'tasks' ? '已添加待办' : '已添加每日提醒'));
  $('#editor-dialog').close();
}
function showError(form, message) {
  const error = form.querySelector('.form-error');
  if (!error) return;
  error.hidden = false;
  error.textContent = message;
}

let syncDialogMarkup = '';
function renderSyncDialog() {
  if (!$('#sync-dialog').open) return;
  const form = $('#sync-form');
  const oldCode = form.querySelector('[name=code]');
  if (oldCode?.value || form.querySelector('.form-error:not([hidden])')) return;
  const backupMarkup = `<div class="backup-actions"><p>导出任务和提醒，可在日序重新导入。</p>
    ${button('export-backup', '导出备份', '')}${button('choose-backup', '导入备份', '')}
    <input id="backup-file" type="file" accept=".json,application/json" hidden></div>`;
  const status = $('#sync-label').textContent;
  const markup = deviceOnly
    ? `${dialogHeading('备份与恢复', 'close-sync')}<p class="dialog-hint">${storageFailed ? '浏览器无法保存记录，请先导出备份。' : '待办和提醒保存在当前设备。'}</p>${backupMarkup}`
    : `${dialogHeading('多端同步', 'close-sync')}
    <p class="dialog-hint">${authenticated ? '在其他设备打开同一个网址，用同一个访问码连接，即可同步待办和提醒。' : cloudApi ? '输入你的日序访问码。连接后，本机的待办和提醒会自动同步。' : '用日序服务启动时生成的访问码连接。当前设备上的待办和提醒会一起同步。'}</p>
    ${authenticated ? `<div class="sync-state"><span></span>${status}${pendingCount() ? ` · ${pendingCount()} 项待上传` : ''}</div>`
      : formField('访问码', '<input name="code" type="password" required maxlength="128" autocomplete="current-password" placeholder="输入访问码">')}
    <p class="form-error" role="alert" hidden></p>
    <div class="dialog-actions sync-actions">${authenticated
      ? `${button('log-out', '退出此设备', '', 'button-danger')}${button('sync-now', '立即同步', 'sync')}`
      : '<button type="submit" class="button button-primary">连接同步</button>'}</div>
    ${backupMarkup}`;
  if (syncDialogMarkup === markup && form.firstChild) return;
  const action = document.activeElement?.dataset.action;
  form.innerHTML = markup;
  syncDialogMarkup = markup;
  if (action) form.querySelector(`[data-action="${action}"]`)?.focus({ preventScroll: true });
}
function openSync() { $('#sync-form').replaceChildren(); $('#sync-dialog').showModal(); renderSyncDialog(); }
async function login(event) {
  event.preventDefault();
  const form = event.target;
  const code = new FormData(form).get('code')?.trim();
  if (sessionBusy || !code) return;
  sessionBusy = true;
  form.querySelector('button[type="submit"]').disabled = true;
  try {
    const session = await api('login', { code });
    if (cloudApi) {
      if (!session.token) throw new Error('同步服务未返回会话。');
      accessToken = session.token;
      writeStorage('token', accessToken);
    }
    authenticated = true;
    connectionLost = false;
    useAccount();
    const synced = await sync();
    form.replaceChildren();
    toast(synced ? '设备已连接' : '设备已连接，正在等待同步');
  } catch (error) {
    showError(form, error.status === 401 ? '访问码不正确，请再试一次。' : (error.status === 429 ? '尝试次数过多，请稍后再试。' : '无法连接，请检查网络或稍后重试。'));
  } finally {
    sessionBusy = false;
    const submit = form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = false;
    render();
    renderSyncDialog();
  }
}
async function logOut() {
  if (sessionBusy) return;
  sessionBusy = true;
  try {
    while (pendingCount()) {
      if (!await sync()) { toast('还有更改待同步，联网后再退出。', true); return; }
    }
    if (subscription) await disablePush(false);
    await api('logout', {});
    if (cloudApi) { accessToken = null; writeStorage('token', null); }
    authenticated = false;
    mode = 'device';
    store = storedRecords(mode);
    writeStorage('account', null);
    writeStorage('mode', null);
    $('#sync-form').replaceChildren();
    toast('已退出此设备');
  } catch { toast('无法退出，请检查网络。', true); }
  finally { sessionBusy = false; render(); renderSyncDialog(); }
}

function exportBackup() {
  const content = { format: 'dayorder', version: 1, exportedAt: new Date().toISOString(), tasks: active('tasks'), reminders: active('reminders') };
  const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `日序备份-${today()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const validDate = (value) => value === '' || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(fromKey(value).getTime()) && dateKey(fromKey(value)) === value);
const validTime = (value) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
function validZone(zone) {
  if (typeof zone !== 'string' || !/^[A-Za-z0-9_+\-/]{1,80}$/.test(zone)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; }
  catch { return false; }
}
function restoreRecords(type, records) {
  if (!Array.isArray(records) || records.length > 5000) throw new Error('格式不正确');
  return records.map((record) => {
    if (!record || typeof record.title !== 'string' || !record.title.trim() || record.title.length > 160
      || typeof record.id !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(record.id)) throw new Error('格式不正确');
    const base = { id: record.id, title: record.title.trim(), deleted: false };
    if (type === 'tasks') {
      const { notes, date, priority, done, fields = [] } = record;
      if (typeof notes !== 'string' || notes.length > 5000 || !validDate(date) || !['normal', 'high'].includes(priority) || typeof done !== 'boolean') throw new Error('格式不正确');
      if (!Array.isArray(fields) || fields.length > 8 || fields.some((field) => !field || typeof field.label !== 'string' || !field.label.trim() || field.label.length > 24 || typeof field.value !== 'string' || field.value.length > 120)) throw new Error('字段格式不正确');
      return { ...base, notes, date, priority, done, fields };
    }
    const { enabled, time, timeZone } = record;
    if (typeof enabled !== 'boolean' || !validTime(time) || !validZone(timeZone)) throw new Error('格式不正确');
    return { ...base, enabled, time, timeZone };
  });
}
async function importBackup(file) {
  if (!file) return;
  try {
    if (file.size > 10_000_000) throw new Error('文件过大');
    const data = JSON.parse(await file.text());
    if (data.format !== 'dayorder' || data.version !== 1) throw new Error('格式不正确');
    const changes = Object.fromEntries(collections.map((type) => [type, restoreRecords(type, data[type])]));
    if (!window.confirm(`导入 ${changes.tasks.length} 项待办、${changes.reminders.length} 项提醒？备份中的同一条记录会覆盖现有内容。`)) return;
    for (const type of collections) writeRecords(type, changes[type]);
    toast('备份已导入');
  } catch { toast('无法导入，请选择日序导出的有效备份文件。', true); }
}

function pushKey(value) {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '='));
  return Uint8Array.from(binary, (byte) => byte.charCodeAt(0));
}
let pushBusy = false;
let publicKey = null;
async function initPush() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    registration = await navigator.serviceWorker.ready;
    if (!deviceOnly && !cloudApi && registration.pushManager) subscription = await registration.pushManager.getSubscription();
    render();
  } catch { /* Offline shell and push are optional when the platform disallows workers. */ }
}
async function preparePush() {
  if (cloudApi || !authenticated || !('PushManager' in window)) return;
  try {
    if (!publicKey) publicKey = pushKey((await api('push/key')).publicKey);
  } catch { /* Retry when the user enables notifications. */ }
}
async function enablePush() {
  if (pushBusy || !authenticated) return;
  pushBusy = true;
  try {
    if (!registration || !publicKey) {
      await preparePush();
      if (registration && publicKey) toast('请再次点「开启通知」。');
      else toast('通知服务暂未就绪，请稍后再试。', true);
      return;
    }
    // Calling subscribe directly from the tap also preserves the gesture in Safari.
    const next = subscription || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
    try { await api('push/subscribe', next.toJSON()); }
    catch (error) { if (!subscription) await next.unsubscribe(); throw error; }
    subscription = next;
    toast('已开启本机通知');
  } catch (error) {
    toast(error.name === 'NotAllowedError' ? '请允许日序发送通知。' : '开启通知失败，请检查网络后重试。', true);
  } finally { pushBusy = false; render(); }
}
async function disablePush(notify = true) {
  if (!subscription) return;
  const current = subscription;
  await api('push/unsubscribe', { endpoint: current.endpoint });
  await current.unsubscribe();
  subscription = null;
  if (notify) toast('已关闭本机通知');
  render();
}
async function testPush() {
  if (!subscription || pushBusy) return;
  pushBusy = true;
  try { await api('push/test', { endpoint: subscription.endpoint }); toast('测试通知已发送'); }
  catch { toast('测试通知发送失败，请重新开启通知。', true); }
  finally { pushBusy = false; }
}

const seenReminders = new Set();
const clockFormats = new Map();
function checkReminders() {
  if (document.visibilityState !== 'visible') return;
  if (today() !== lastDay) { lastDay = today(); render(); }
  if (subscription && authenticated && !connectionLost && navigator.onLine) return;
  const now = new Date();
  const due = [];
  for (const item of active('reminders').filter((reminder) => reminder.enabled)) {
    if (!clockFormats.has(item.timeZone)) clockFormats.set(item.timeZone, new Intl.DateTimeFormat('sv-SE', {
      timeZone: item.timeZone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
    }));
    const stamp = clockFormats.get(item.timeZone).format(now);
    if (!stamp.endsWith(item.time)) continue;
    const key = `${item.id}-${stamp}`;
    if (seenReminders.has(key) || readStorage(`shown-${item.id}`) === stamp) continue;
    seenReminders.add(key);
    writeStorage(`shown-${item.id}`, stamp);
    due.push(item.title);
  }
  if (due.length) toast(`每日提醒 · ${due.join('、')}`);
}

document.addEventListener('click', (event) => {
  const control = event.target.closest('button');
  if (!control) return;
  if (control.dataset.view) { navigate(control.dataset.view); return; }
  const { action, id, date, compact } = control.dataset;
  switch (action) {
    case 'new-task': edit('tasks', null, date); break;
    case 'edit-task': edit('tasks', id); break;
    case 'toggle-task': {
      const task = get('tasks', id);
      if (task && !task.deleted) writeRecords('tasks', [{ id, done: !task.done }]);
      break;
    }
    case 'new-reminder': edit('reminders'); break;
    case 'edit-reminder': edit('reminders', id); break;
    case 'toggle-reminder': {
      const reminder = get('reminders', id);
      if (reminder && !reminder.deleted) writeRecords('reminders', [{ id, enabled: !reminder.enabled }]);
      break;
    }
    case 'task-filter': filter = control.dataset.filter; render(); break;
    case 'select-day': selected = date; month = date.slice(0, 7); navigate('calendar'); break;
    case 'calendar-today': selected = today(); month = selected.slice(0, 7); render(); break;
    case 'prev-month': case 'next-month': {
      const [year, number] = (compact === 'true' ? miniMonth : month).split('-').map(Number);
      const next = monthKey(new Date(year, number - 1 + (action === 'prev-month' ? -1 : 1), 1, 12));
      if (compact === 'true') miniMonth = next;
      else month = next;
      render();
      const calendarScope = compact === 'true' ? '#mini-calendar' : '#main-content';
      $(`${calendarScope} [data-action=${action}]`)?.focus({ preventScroll: true });
      break;
    }
    case 'close-editor': $('#editor-dialog').close(); break;
    case 'add-field': {
      const list = $('#custom-field-list');
      if (list.childElementCount >= 8) { showError($('#editor-form'), '一项待办最多可添加 8 个字段。'); break; }
      list.insertAdjacentHTML('beforeend', customField());
      list.lastElementChild.querySelector('input').focus();
      break;
    }
    case 'remove-field': control.closest('.custom-field').remove(); break;
    case 'delete-record':
      if (!editor?.id) break;
      if (!confirmation) { confirmation = true; control.textContent = '确认删除？'; break; }
      writeRecords(editor.type, [{ id: editor.id, deleted: true }]);
      $('#editor-dialog').close(); toast('已删除'); break;
    case 'open-sync': openSync(); break;
    case 'close-sync': $('#sync-dialog').close(); break;
    case 'sync-now': void sync().then((success) => toast(success ? '同步完成' : '同步未完成，请检查网络。', !success)); break;
    case 'log-out': void logOut(); break;
    case 'export-backup': exportBackup(); break;
    case 'choose-backup': $('#backup-file').click(); break;
    case 'enable-push': void enablePush(); break;
    case 'disable-push': void disablePush().catch(() => toast('关闭通知失败，请稍后重试。', true)); break;
    case 'test-push': void testPush(); break;
  }
});
$('#editor-dialog').addEventListener('close', () => { editor = null; });
$('#editor-form').addEventListener('submit', editorSubmit);
$('#sync-button').addEventListener('click', openSync);
$('#sync-form').addEventListener('submit', (event) => { void login(event).then(preparePush); });
$('#sync-form').addEventListener('input', (event) => {
  if (event.target.name === 'code') $('#sync-form .form-error').hidden = true;
});
$('#sync-form').addEventListener('change', (event) => {
  if (event.target.id === 'backup-file') { void importBackup(event.target.files?.[0]); event.target.value = ''; }
});
$('#main-content').addEventListener('submit', (event) => {
  if (event.target.id !== 'quick-task') return;
  event.preventDefault();
  const input = event.target.elements.title;
  const title = input.value.trim();
  if (!title) { input.focus(); return; }
  input.value = '';
  writeRecords('tasks', [{ id: randomId(), title, notes: '', date: today(), priority: 'normal', fields: [], done: false, deleted: false }]);
  toast('已添加待办');
});
window.addEventListener('popstate', () => { view = getView(); render(); });
window.addEventListener('hashchange', () => { view = getView(); render(); });
window.addEventListener('online', () => { void refreshSession().then(preparePush); });
window.addEventListener('offline', () => { connectionLost = true; updateStatus(); });
window.addEventListener('storage', (event) => {
  if (cloudApi && event.key === `${storagePrefix}-token`) {
    accessToken = readStorage('token');
    authenticated = false;
    void refreshSession().then(preparePush);
  } else if (event.key === `${storagePrefix}-mode`) {
    mode = readStorage('mode') === 'account' ? 'account' : 'device';
    store = storedRecords(mode);
    void refreshSession().then(preparePush);
  } else if (event.key === `${storagePrefix}-${mode}`) refreshLocal();
  render();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    checkReminders();
    void refreshSession().then(preparePush);
  } else flushOnHide();
});
window.addEventListener('pageshow', (event) => { if (event.persisted) void refreshSession().then(preparePush); });
setInterval(() => { if (document.visibilityState === 'visible' && !sessionBusy && mode === 'account') void (authenticated ? sync() : refreshSession()); }, cloudApi ? 10000 : 3000);
setInterval(checkReminders, 5000);
render();
void initPush().then(preparePush);
void refreshSession().then(preparePush);
checkReminders();
