import { planDate, planWeekday, planActiveOn, planEntriesFor, planProgress, planEntryId, planStepEntryDate, planStepEntryKey, isPlanDay } from './plans.js?v=ce22b5b93807';
import { validatePlan, validatePlanEntry, PLAN_ORDER_ID, validatePlanOrder, validateNote, validateNoteGroup, recordKinds } from './plan-records.mjs?v=afaba6595cad';
import { attachPlanOrder } from './plan-order.js?v=d03802bc07c7';
import { ALL_NOTES, UNGROUPED_NOTES, renderNotes, renderNoteEditor, renderNoteGroupEditor } from './notes.js?v=a8c13845158a';
import { dateControl, weekPicker } from './date-control.js?v=93a68a39835a';
import { readReminderFields, renderReminderFields, updateReminderFields } from './reminder-fields.js?v=72f20a73a858';
import { itemReminder, validateItemReminder, validateTaskReminder } from './reminders.mjs?v=3299c58a074a';
import { taskEntryId, taskRepeatsOn, validateTaskEntry, validateTaskRepeat } from './task-repeat.mjs?v=a70327bfaf57';
import { isSkipped, SKIP_REASON_LIMIT, validateSkip } from './skips.mjs?v=39709a0a41ca';
import { habitCanStartCooldown, habitCooldownIsReady, habitCooldownReminder, habitEntryId, habitNeedsReminder, habitSchedule, habitWeekStart, validateHabit, validateHabitCooldown, validateHabitEntry, validateHabitReview } from './habits.mjs?v=691d590ac575';
import { renderHabitToday, renderHabits, renderHabitEditor, renderHabitCooldownEditor, renderHabitEntry, renderHabitReview, updateHabitCooldownClocks } from './habit-view.js?v=c03956e6abb1';
import { dashboardDateRange, summarizeDashboard } from './dashboard-metrics.mjs?v=202d1fc87b0f';
import { renderDashboard } from './dashboard-view.js?v=5812edab359d';

const $ = (selector) => document.querySelector(selector);
const icon = (name) => `<svg aria-hidden="true"><use href="#icon-${name}"/></svg>`;
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const titles = { today: '今天', habits: '习惯', calendar: '日历', tasks: '待办', plans: '计划', notes: '速记', dashboard: '数据看板', reminders: '提醒' };
const habitsEnabled = document.documentElement.dataset.habits !== 'off';
const habitsAdvanced = document.documentElement.dataset.habits !== 'core';
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const collections = Object.values(recordKinds);
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
const cloudApi = document.documentElement.dataset.apiOrigin || '';
const deviceOnly = document.documentElement.dataset.edition === 'local';
const sitePath = new URL('./', location.href).pathname;
const storagePrefix = `dayorder-v1${deviceOnly || cloudApi ? `-local:${sitePath}` : ''}`;
const emptyCollections = () => Object.fromEntries(collections.map((type) => [type, []]));
const initialStore = () => ({ ...emptyCollections(), pending: emptyCollections() });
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
  try {
    const saved = JSON.parse(readStorage(key));
    return { ...initialStore(), ...saved, pending: { ...emptyCollections(), ...saved?.pending } };
  } catch { return initialStore(); }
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
let systemPushAvailable = !cloudApi;
const supportsPush = !deviceOnly && isSecureContext && (!iOS || homeScreen)
  && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let pushRegistered = false;
const devicePushId = supportsPush ? readStorage('push-device') || randomId() : '';
if (supportsPush) writeStorage('push-device', devicePushId);
let editor = null;
let filter = 'open';
let taskScope = 'ordinary';
let planTaskFilter = 'open';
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
const timelineDays = 21;
const weekStart = (day) => planDate(day, 1 - planWeekday(day));
let planStart = weekStart(today());
let planLayout = readStorage('plan-layout') === 'list' ? 'list' : 'timeline';
let openedPlan = '';
const expandedRepeatSteps = new Set();
let detachPlanOrder;
let habitDate = today();
let habitFilter = 'all';
let noteGroup = ALL_NOTES;
let noteQuery = '';
let dashboardSelection = { period: 'week' };

function getView() {
  const route = location.hash.slice(1);
  return Object.hasOwn(titles, route) && (route !== 'habits' || habitsEnabled) ? route : 'today';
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
function pendingCount() { return collections.reduce((total, type) => total + store.pending[type].length, 0); }
function randomId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
function writeRecords(type, changes) {
  return writeRecordGroups({ [type]: changes });
}
function writeRecordGroups(groups) {
  refreshLocal();
  for (const [type, changes] of Object.entries(groups)) {
    for (const change of changes) {
      const previous = get(type, change.id);
      const record = { ...previous, ...change, updatedAt: Math.max(Date.now(), (previous?.updatedAt || 0) + 1) };
      store[type] = mergeRecords(store[type], [record]);
      if (!deviceOnly) store.pending[type] = mergeRecords(store.pending[type], [record]);
    }
  }
  const saved = saveLocal();
  render();
  if (authenticated) {
    if (cloudApi && !syncing && navigator.onLine) void sync();
    else scheduleSync(160);
  }
  return saved;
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

function notesView() {
  const groups = active('noteGroups');
  if (noteGroup !== ALL_NOTES && noteGroup !== UNGROUPED_NOTES && !groups.some(({ id }) => id === noteGroup)) noteGroup = ALL_NOTES;
  return renderNotes({ notes: active('notes'), groups, selectedGroup: noteGroup, query: noteQuery });
}
function scheduleSync(delay) {
  clearTimeout(syncSoon);
  syncSoon = setTimeout(() => { void sync(); }, delay);
}
function syncBatch(limit, byteLimit) {
  const batch = emptyCollections();
  const encoder = new TextEncoder();
  let bytes = encoder.encode(JSON.stringify(batch)).length;
  for (const type of collections) {
    for (const record of store.pending[type].slice(0, limit)) {
      const size = encoder.encode(JSON.stringify(record)).length + 1;
      if (bytes + size > byteLimit && Object.values(batch).some((items) => items.length)) return batch;
      batch[type].push(record);
      bytes += size;
    }
  }
  return batch;
}
function flushOnHide() {
  if (!cloudApi || !authenticated || mode !== 'account' || !navigator.onLine) return;
  refreshLocal();
  if (!pendingCount()) return;
  // Leave these changes queued locally until a foreground sync acknowledges them.
  const batch = syncBatch(1, 30_000);
  void api('sync', batch, true).catch(() => {});
}
async function sync() {
  if (syncing) return syncing;
  if (!authenticated || mode !== 'account' || !navigator.onLine) return false;
  refreshLocal();
  // Send one bounded batch and preserve any records edited while it is in flight.
  const outgoing = syncBatch(cloudApi ? 3 : 50, cloudApi ? 30_000 : 500_000);
  const sending = collections.some((type) => outgoing[type].length);
  syncing = (async () => {
    try {
      const remote = await (sending ? api('sync', outgoing, true) : api('state'));
      if (!authenticated || mode !== 'account') return false;
      connectionLost = false;
      refreshLocal();
      for (const type of collections) {
        if (!Array.isArray(remote[type])) continue;
        const acknowledged = new Map(outgoing[type].map((record) => [record.id, record.updatedAt]));
        store.pending[type] = store.pending[type].filter((record) => record.updatedAt !== acknowledged.get(record.id));
        store[type] = mergeRecords(remote[type], store.pending[type]);
      }
      saveLocal();
      if (collections.some((type) => Array.isArray(remote[type]) && store.pending[type].length)) scheduleSync(120);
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
    if (cloudApi) systemPushAvailable = session.pushSupported === true;
    if (authenticated) {
      useAccount();
      await sync();
    } else {
      pushRegistered = false;
      render();
    }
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
  return [...tasks].sort((a, b) => Number(a.done || isSkipped(a)) - Number(b.done || isSkipped(b))
    || (a.date || '9999').localeCompare(b.date || '9999')
    || Number(b.priority === 'high') - Number(a.priority === 'high')
    || b.updatedAt - a.updatedAt);
}
function recurringTaskEntry(id, date) {
  const entry = get('taskEntries', taskEntryId(id, date));
  return entry && !entry.deleted ? entry : null;
}
function taskStatus(record) {
  return { done: record?.done === true, skip: isSkipped(record) ? record.skip : null };
}
function writeTaskEntry(taskId, date, status) {
  writeRecords('taskEntries', [{ id: taskEntryId(taskId, date), taskId, date, ...status, deleted: false }]);
}
function taskOccurrence(task, date) {
  return { ...task, date, ...taskStatus(recurringTaskEntry(task.id, date)) };
}
function taskListOccurrence(task, current) {
  return task.repeatDaily && task.date ? taskOccurrence(task, task.date > current ? task.date : current) : task;
}
function tasksForDay(tasks, date) {
  return tasks.flatMap((task) => {
    if (taskRepeatsOn(task, date)) return [taskOccurrence(task, date)];
    return !task.repeatDaily && task.date === date ? [task] : [];
  });
}
function isTaskOverdue(task, date) {
  return !task.repeatDaily && Boolean(task.date) && task.date < date && !task.done && !isSkipped(task);
}
function taskRows(tasks) {
  const current = today();
  return `<ul class="task-list">${sortTasks(tasks).map((task) => {
    const occurrence = task.repeatDaily && task.date ? `data-date="${escape(task.date)}"` : '';
    const attrs = `data-id="${escape(task.id)}" ${occurrence}`;
    const skipped = isSkipped(task);
    const overdue = isTaskOverdue(task, current);
    const rowState = task.done ? ' is-completed'
      : skipped ? ' is-skipped'
      : overdue ? ' is-overdue'
      : task.priority === 'high' ? ' is-priority' : '';
    const skip = skipped ? '<span class="task-tag is-skipped">已跳过</span>' : '';
    const dateState = overdue ? ' is-overdue' : task.date === current ? ' is-today' : '';
    const dateText = task.date
      ? `<time class="task-date${dateState}" datetime="${escape(task.date)}">${overdue ? '逾期 · ' : ''}${task.date === current ? '今天' : dateFormat.format(fromKey(task.date))}</time>`
      : '未安排日期';
    const fields = (task.fields || []).slice(0, 2).map(({ label, value }) => `<span class="task-tag">${escape(label)}${value ? ` · ${escape(value)}` : ''}</span>`).join('');
    return `<li class="task-row${rowState}">
      <button type="button" class="task-check" role="checkbox" aria-checked="${task.done}" aria-label="${escape(task.title)}" data-action="toggle-task" ${attrs}>${icon('check')}</button>
      <button type="button" class="task-copy" data-action="edit-task" ${attrs}>
        <span class="task-title">${escape(task.title)}</span>
        <span class="task-meta">${icon('calendar')}${dateText}${skip}${task.repeatDaily ? '<span class="task-tag is-repeat">每天重复</span>' : ''}${task.priority === 'high' ? '<span class="task-tag is-high">高优先级</span>' : ''}${fields}</span>
      </button>${iconButton('edit-task', '编辑待办', 'more', attrs)}
    </li>`;
  }).join('')}</ul>`;
}

const planKinds = { project: '长期任务', course: '重复课程' };
const stepRepeatUnits = { daily: '天', weekly: '周', monthly: '个月' };
const dayLabel = (day) => dateFormat.format(fromKey(day));
const shortDay = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
function stepRepeatText({ frequency, interval }) {
  if (interval === 1) return { daily: '每天', weekly: '每周', monthly: '每月' }[frequency];
  return `每 ${interval} ${stepRepeatUnits[frequency]}`;
}
function sameDayPlans(day, scheduledOnly) {
  const entries = active('planEntries');
  return active('plans').flatMap((plan) => {
    const scheduled = planEntriesFor(plan, entries, day, day).filter((entry) =>
      entry.date === day && (!scheduledOnly || !plan.done || entry.done || isSkipped(entry)));
    if (!scheduled.length && (scheduledOnly || plan.kind === 'course' || plan.done || !planActiveOn(plan, day))) return [];
    return [{ plan, scheduled }];
  });
}
function planAttrs(planId, key) {
  return `data-plan="${escape(planId)}"${key ? ` data-key="${escape(key)}"` : ''}`;
}
function planBadge(plan) { return `<span class="plan-kind" data-kind="${plan.kind}">${planKinds[plan.kind]}</span>`; }
function planEntryLookup(plan, key) {
  const date = plan.kind === 'course' ? key : planStepEntryDate(key) || undefined;
  return planEntriesFor(plan, active('planEntries'), date, date).find((entry) => entry.key === key);
}
function planEntryRow(plan, entry, { withPlan = false, dateOnly = false } = {}) {
  const showParent = withPlan && entry.kind === 'step';
  const title = showParent ? `${plan.title} · ${entry.title}` : entry.title;
  const attrs = planAttrs(plan.id, entry.key);
  const date = entry.date ? `<time datetime="${escape(entry.date)}">${dayLabel(entry.date)}</time>` : '未安排日期';
  const skipped = isSkipped(entry);
  const status = skipped ? '<span class="task-tag is-skipped">已跳过</span>' : '';
  const label = entry.recurring ? `${title} · ${dayLabel(entry.date)}` : title;
  const notes = entry.notes ? escape(entry.notes) : '';
  const parent = showParent ? `<span class="plan-entry-parent">计划 · ${escape(plan.title)}</span>` : '';
  const copy = dateOnly
    ? `<span class="plan-entry-date plan-entry-group-date">${date}${status}</span>${notes ? `<span class="plan-entry-date">${notes}</span>` : ''}`
    : `<span class="plan-name${showParent ? ' plan-entry-step-name' : ''}">${escape(entry.title)}</span>${parent}<span class="plan-entry-date">${date}${status}${notes ? ` · ${notes}` : ''}</span>`;
  return `<li class="plan-entry${entry.done ? ' is-done' : skipped ? ' is-skipped' : ''}" data-kind="${entry.kind}">
    <button type="button" class="task-check" role="checkbox" aria-checked="${entry.done}" aria-label="${escape(label)}" data-action="toggle-plan-entry" ${attrs}>${icon('check')}</button>
    <button type="button" class="plan-entry-copy" data-action="edit-plan-entry" ${attrs}>${copy}</button>
    ${iconButton('edit-plan-entry', '编辑完成记录', 'more', attrs)}</li>`;
}
function dayPlansSection(day, heading, { scheduledOnly = false } = {}) {
  const plans = sameDayPlans(day, scheduledOnly);
  if (!plans.length) return '';
  return `<section class="task-section day-plans">${section(heading)}<ul class="plan-entries">${plans.flatMap(({ plan, scheduled }) => {
    if (scheduled.length) return scheduled.map((entry) => planEntryRow(plan, entry, { withPlan: true }));
    return [`<li class="plan-entry"><span class="plan-day-icon">${icon('plans')}</span>
      <button type="button" class="plan-entry-copy" data-action="show-plan" ${planAttrs(plan.id)}>
        <span class="plan-name">${escape(plan.title)}</span><span class="plan-entry-date">进行中 · ${dayLabel(plan.endDate)}结束</span>
      </button></li>`];
  }).join('')}</ul></section>`;
}

function planPeriodText(plan) {
  const format = (day) => (day.slice(0, 4) === today().slice(0, 4) ? dayLabel(day) : `${day.slice(0, 4)}年${dayLabel(day)}`);
  return `${format(plan.startDate)} ${plan.endDate ? `— ${format(plan.endDate)}` : '起'}`;
}
function planProgressText(plan, progress) {
  if (plan.kind === 'course') return progress.total === null ? `已上 ${progress.completed} 节` : `已上 ${progress.completed} / ${progress.total} 节`;
  if (progress.total) return `${progress.done ? '已完成 · ' : ''}${progress.completed} / ${progress.total} ${progress.recurring ? '次' : '步'}`;
  return progress.done ? '已完成' : (plan.endDate < today() ? '已过结束日期' : plan.startDate > today() ? '未开始' : '进行中');
}
function timelineView(plans, entries, dates) {
  const first = dates[0];
  const last = dates.at(-1);
  const columns = new Map(dates.map((day, index) => [day, index + 1]));
  const dateClass = (day) => `${day === today() ? ' is-today' : ''}${planWeekday(day) > 5 ? ' is-weekend' : ''}${day.endsWith('-01') ? ' is-month-start' : ''}`;
  const headers = dates.map((day, index) => `<button type="button" class="timeline-day${dateClass(day)}" data-action="select-day" data-date="${day}" aria-label="查看${dayLabel(day)}">${weekdays[planWeekday(day) - 1]}<time datetime="${day}">${index === 0 || day.endsWith('-01') ? shortDay(day) : Number(day.slice(8))}</time></button>`).join('');
  const slots = dates.map((day) => `<span class="timeline-slot${dateClass(day)}" data-column="${columns.get(day)}" aria-hidden="true"></span>`).join('');
  const rows = plans.map((plan) => {
    const project = plan.kind === 'project';
    if (project && (plan.startDate > last || plan.endDate < first)) return '';
    const attrs = planAttrs(plan.id);
    const progress = planProgress(plan, entries);
    const items = planEntriesFor(plan, entries, first, last);
    if (!project && !items.length) return '';

    let marks;
    if (project) {
      const start = columns.get(plan.startDate < first ? first : plan.startDate);
      const end = columns.get(plan.endDate > last ? last : plan.endDate) + 1;
      const label = planProgressText(plan, progress);
      marks = `<button type="button" class="timeline-bar project-bar${progress.done ? ' is-done' : ''}" data-action="show-plan" ${attrs} aria-label="${escape(plan.title)}，${label}" data-column="${start}" data-end-column="${end}">${end - start > 2 ? `<span>${label}</span>` : ''}</button>`;
    } else {
      marks = items.map((entry) => {
        const title = `${entry.title} · ${dayLabel(entry.date)}${entry.done ? ' · 已完成' : ''}`;
        return `<button class="timeline-session${entry.done ? ' is-done' : ''}" type="button" data-action="edit-plan-entry" ${planAttrs(plan.id, entry.key)} title="${escape(title)}" aria-label="${escape(title)}" data-column="${columns.get(entry.date)}">${entry.done ? icon('check') : ''}</button>`;
      }).join('');
    }

    const steps = project ? [...plan.steps].sort((a, b) => (a.date || '9999-99-99').localeCompare(b.date || '9999-99-99')) : [];
    const singleSteps = project ? new Map(planEntriesFor(plan, entries).filter((entry) => !entry.recurring).map((entry) => [entry.key, entry])) : new Map();
    const stepItems = new Map(steps.map(({ id }) => [id, []]));
    for (const entry of items) {
      if (columns.has(entry.date)) stepItems.get(entry.stepId)?.push(entry);
    }
    const stepRows = steps.map((step) => {
      const date = step.date;
      const dateText = date ? `${date.slice(0, 4) === today().slice(0, 4) ? '' : `${date.slice(0, 4)}/`}${shortDay(date)}` : '未排期';
      const repeat = step.repeat ? stepRepeatText(step.repeat) : '';
      const entry = singleSteps.get(step.id);
      const label = `${step.title} · ${repeat ? `${repeat} · ` : ''}${date ? fullDateFormat.format(fromKey(date)) : '未安排日期'}${entry?.done ? ' · 已完成' : ''}`;
      const stepAttrs = planAttrs(plan.id, entry?.key);
      const dateClass = `timeline-step-date${columns.has(date) ? ' is-in-window' : ''}`;
      const dateLine = date ? `<time class="${dateClass}" datetime="${date}">${repeat ? `${repeat} · ` : ''}${dateText}${repeat ? ' 起' : ''}</time>` : `<span class="${dateClass}">${dateText}</span>`;
      const markers = stepItems.get(step.id).map((item) => {
        const skipped = isSkipped(item);
        const name = `${item.title} · ${fullDateFormat.format(fromKey(item.date))}${item.done ? ' · 已完成' : skipped ? ' · 已跳过' : ''}`;
        return `<button class="timeline-step${item.done ? ' is-done' : skipped ? ' is-skipped' : ''}" type="button" data-action="edit-plan-entry" ${planAttrs(plan.id, item.key)} title="${escape(name)}" aria-label="${escape(name)}" data-column="${columns.get(item.date)}">${item.done ? icon('check') : skipped ? icon('close') : ''}</button>`;
      }).join('');
      return `<div class="timeline-row timeline-step-row${entry?.done ? ' is-done' : ''}">
        <div class="timeline-label"><button class="timeline-step-label" type="button" data-action="${entry ? 'edit-plan-entry' : 'edit-plan'}" ${stepAttrs} title="${escape(label)}" aria-label="${escape(label)}">
          <span class="timeline-step-name">${escape(step.title)}</span>${dateLine}</button></div>
        <div class="timeline-track">${slots}${markers}</div>
      </div>`;
    }).join('');

    return `<div class="timeline-row${steps.length ? ' timeline-project-row' : ''}"><div class="timeline-label"><button type="button" class="timeline-plan-button" data-action="show-plan" ${attrs}>
      <strong>${escape(plan.title)}</strong>${planBadge(plan)}</button></div><div class="timeline-track">${slots}${marks}</div></div>${stepRows}`;
  }).join('');
  return `<section class="timeline-panel" aria-label="计划时间轴">
    <div class="timeline-scroll" tabindex="0" aria-label="横向滑动查看日期"><div class="timeline-head"><span class="timeline-header-label">计划 / 日期</span><div class="timeline-dates">${headers}</div></div>${rows}</div>
    ${rows ? '' : '<p class="timeline-empty">这段时间没有计划。</p>'}
    <div class="timeline-legend"><span class="timeline-legend-item"><i class="timeline-legend-swatch"></i>长期任务</span><span class="timeline-legend-item"><i class="timeline-legend-swatch course"></i>课程</span><span class="timeline-legend-item">左右滑动查看日期</span></div>
  </section>`;
}

function planRecordList(plan, rows) {
  const single = [];
  const grouped = new Map();
  for (const entry of rows) {
    if (!entry.recurring) {
      single.push(planEntryRow(plan, entry));
      continue;
    }
    if (!grouped.has(entry.stepId)) grouped.set(entry.stepId, []);
    grouped.get(entry.stepId).push(entry);
  }
  const groups = [...grouped].map(([stepId, occurrences]) => {
    const key = planEntryId(plan.id, stepId);
    const repeat = plan.steps.find(({ id }) => id === stepId)?.repeat;
    return `<li><details class="plan-repeat-group" data-repeat-step="${escape(key)}"${expandedRepeatSteps.has(key) ? ' open' : ''}>
      <summary><span class="plan-repeat-group-title"><span class="plan-name">${escape(occurrences[0].title)}</span>
        <span class="plan-meta">${repeat ? `${stepRepeatText(repeat)} · ` : ''}本段 ${occurrences.length} 次</span></span>${icon('right')}</summary>
      <ul class="plan-entries">${occurrences.map((entry) => planEntryRow(plan, entry, { dateOnly: true })).join('')}</ul>
    </details></li>`;
  });
  return `<ul class="plan-entries">${single.join('')}${groups.join('')}</ul>`;
}

function plansList(plans, entries, from, to) {
  const linkedHabits = habitsEnabled ? active('habits') : [];
  return `<ul class="plan-list">${plans.map((plan) => {
    const attrs = planAttrs(plan.id);
    const progress = planProgress(plan, entries);
    const expanded = openedPlan === plan.id;
    const rows = expanded ? planEntriesInWindow(plan, entries, from, to) : [];
    const related = expanded ? linkedHabits.filter((habit) => habit.planId === plan.id) : [];
    return `<li class="plan-card" ${attrs}><div class="plan-card-header">
      <button class="plan-copy" type="button" data-action="expand-plan" ${attrs} aria-expanded="${expanded}">
        <span class="plan-card-title"><strong class="plan-name">${escape(plan.title)}</strong>${planBadge(plan)}</span>
        <span class="plan-meta">${planPeriodText(plan)}${plan.kind === 'course' ? ` · ${plan.repeatEvery === 2 ? '每两周' : '每周'}${plan.weekdays.map((day) => weekdays[day - 1]).join('、')}` : ''}</span>
      </button>${iconButton('edit-plan', '编辑计划', 'more', attrs)}
    </div><div class="plan-progress-info"><span>${planProgressText(plan, progress)}</span>${button('expand-plan', expanded ? '收起' : '查看记录', '', 'button-quiet', attrs)}</div>
    ${progress.total ? `<progress class="plan-progress" aria-label="${escape(plan.title)}完成进度" max="${progress.total}" value="${progress.completed}"></progress>` : ''}
    ${expanded ? `<div class="plan-summary">${plan.notes ? `<p class="plan-notes">${escape(plan.notes)}</p>` : ''}
      ${rows.length ? planRecordList(plan, rows) : `<p class="plan-meta">${plan.kind === 'course' || plan.steps.length ? '这段时间没有安排，可以切换上方日期。' : '还没有步骤，可以在编辑计划时添加。'}</p>`}
      ${related.length ? `<div class="habit-actions">${related.map((habit) => button('open-habits', `习惯 · ${escape(habit.title)}`, '', 'button-secondary', `data-habit="${escape(habit.id)}"`)).join('')}</div>` : ''}
      <div class="plan-detail-actions">${button('edit-plan', '编辑计划', '', 'button-secondary', attrs)}${plan.kind === 'project' ? button('toggle-plan', progress.done ? '重新打开' : '标记计划完成', 'check', 'button-primary', attrs) : ''}</div>
    </div>` : ''}</li>`;
  }).join('')}</ul>`;
}

function planEntriesInWindow(plan, entries, from, to) {
  const window = planEntriesFor(plan, entries, from, to);
  if (plan.kind === 'course') return window;
  const once = planEntriesFor(plan, entries).filter((entry) => !entry.recurring);
  return [...once, ...window.filter((entry) => entry.recurring)];
}

function orderedPlans() {
  const plans = active('plans').sort((a, b) => Number(a.done) - Number(b.done) || a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
  const order = get('planOrders', PLAN_ORDER_ID);
  if (!order || order.deleted) return plans;
  const rank = new Map(order.planIds.map((id, index) => [id, index]));
  return plans.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));
}

function plansView() {
  const plans = orderedPlans();
  const entries = active('planEntries');
  const dates = Array.from({ length: timelineDays }, (_, index) => planDate(planStart, index));
  const end = dates.at(-1);
  return `<div class="plans-toolbar plans-date-toolbar">
    ${plans.length ? weekPicker({ scope: 'plan', value: planStart, start: planStart, end, label: '跳到指定日期' }) : ''}
    <div class="plan-view-actions">
      <div class="plans-views" aria-label="查看方式">
        ${[['timeline', '时间轴'], ['list', '列表']].map(([key, label]) => `<button type="button" class="filter-chip" data-action="plan-layout" data-layout="${key}" aria-pressed="${planLayout === key}">${label}</button>`).join('')}
      </div>
      ${plans.length > 1 ? button('edit-plan-order', '排序', 'reorder', 'button-secondary plan-order-trigger', 'aria-haspopup="dialog"') : ''}
    </div>
  </div>
    ${plans.length ? (planLayout === 'timeline' ? timelineView(plans, entries, dates) : plansList(plans, entries, planStart, end))
      : `${empty('还没有计划', 'plans', '添加长期任务，或为课程安排重复日期。')}<div class="plan-empty-actions">${button('new-plan', '新建长期任务', 'plus')}${button('new-course', '新建重复课程', 'plus')}</div>`}`;
}

function savePlanOrder(planIds) {
  refreshLocal();
  const activeIds = new Set(orderedPlans().map(({ id }) => id));
  const retained = planIds.filter((id) => activeIds.delete(id));
  const order = validatePlanOrder({
    id: PLAN_ORDER_ID, planIds: [...retained, ...activeIds], updatedAt: Date.now(), deleted: false,
  }, rejectPlan);
  writeRecords('planOrders', [order]);
}

function editPlanOrder() {
  const dialog = $('#plan-order-dialog');
  if (dialog.open) return;
  refreshLocal();
  const plans = orderedPlans();
  if (plans.length < 2) return;
  dialog.innerHTML = `<div class="plan-order-panel">
    ${dialogHeading('调整计划顺序', 'close-plan-order')}
    <p class="form-help">按住左侧手柄，上下拖动。</p>
    <ol id="plan-order-list" class="plan-order-list" aria-label="计划顺序">${plans.map((plan) => {
      const title = escape(plan.title);
      return `<li data-plan-id="${escape(plan.id)}" class="plan-order-row">
        <button type="button" class="icon-button plan-order-handle" data-drag-handle tabindex="-1" aria-label="拖动 ${title}" title="拖动排序">${icon('grip')}</button>
        <span class="plan-order-title" title="${title}">${title}</span>
        <div class="plan-order-moves">
          <button type="button" class="icon-button" data-move-plan="up" aria-label="上移 ${title}" title="上移">${icon('right')}</button>
          <button type="button" class="icon-button" data-move-plan="down" aria-label="下移 ${title}" title="下移">${icon('right')}</button>
        </div>
      </li>`;
    }).join('')}</ol>
    <div class="dialog-actions">${button('close-plan-order', '完成', '', 'button-primary')}</div>
  </div>`;
  detachPlanOrder = attachPlanOrder($('#plan-order-list'), savePlanOrder);
  dialog.showModal();
}

function calendar(displayMonth, compact = false) {
  const [year, monthNumber] = displayMonth.split('-').map(Number);
  const first = new Date(year, monthNumber - 1, 1, 12);
  const offset = (first.getDay() + 6) % 7;
  const tasks = active('tasks');
  const marked = new Set(tasks.filter((task) => !task.repeatDaily && !task.done && !isSkipped(task) && task.date).map((task) => task.date));
  const repeating = tasks.filter((task) => task.repeatDaily && task.date);
  const settled = new Set(repeating.length ? active('taskEntries').filter((entry) => entry.done || isSkipped(entry)).map((entry) => entry.id) : []);
  const calendarStart = dateKey(new Date(year, monthNumber - 1, 1 - offset, 12));
  const calendarEnd = planDate(calendarStart, 41);
  const planEntries = active('planEntries');
  const scheduledDates = new Set(active('plans').flatMap((plan) => planEntriesFor(plan, planEntries, calendarStart, calendarEnd).map(({ date }) => date)));
  const side = `data-compact="${compact}"`;
  const current = today();
  const dayCells = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(year, monthNumber - 1, 1 + index - offset, 12);
    const key = dateKey(day);
    const chosen = key === (view === 'calendar' ? selected : current);
    const hasTasks = marked.has(key) || repeating.some((task) => taskRepeatsOn(task, key) && !settled.has(taskEntryId(task.id, key)));
    const scheduled = scheduledDates.has(key);
    const classes = `calendar-cell${monthKey(day) !== displayMonth ? ' is-outside' : ''}${key === current ? ' is-today' : ''}${chosen ? ' is-selected' : ''}`;
    return `<button type="button" class="${classes}" data-action="select-day" data-date="${key}" aria-label="${fullDateFormat.format(day)}${hasTasks ? '，有待办' : ''}${scheduled ? '，有计划安排' : ''}" aria-pressed="${chosen}" ${key === current ? 'aria-current="date"' : ''}>${day.getDate()}${hasTasks || scheduled ? '<span class="calendar-dot" aria-hidden="true"></span>' : ''}</button>`;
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
  const due = tasksForDay(tasks, current);
  const overdue = tasks.filter((task) => isTaskOverdue(task, current));
  const scheduled = due.filter((task) => !isSkipped(task));
  const done = scheduled.filter((task) => task.done).length;
  const count = scheduled.length - done;
  const summary = count ? `还有 <strong class="hero-count">${count}</strong> 项待办` : scheduled.length ? '今日待办已完成' : due.length ? '今日待办均已跳过' : '今天还没有待办';
  return `<article class="hero-card">
    <div class="hero-content">
      <h2 class="hero-title">${summary}</h2>
      ${scheduled.length ? `<p class="hero-progress-label">已完成 <strong>${done} / ${scheduled.length}</strong></p>` : ''}
    </div>
    ${scheduled.length ? `<progress class="hero-progress" aria-label="今日完成进度" value="${done}" max="${scheduled.length}"></progress>` : ''}
  </article>
  <section class="task-section">
    ${section('今日待办', due.length ? `<span class="section-count">${due.length} 项</span>` : '')}
    <form id="quick-task" class="quick-task">
      <label class="visually-hidden" for="quick-title">今天要做什么？</label>${icon('plus')}
      <input id="quick-title" name="title" maxlength="160" placeholder="今天要做什么？" required autocomplete="off">
      <button class="button button-secondary" type="submit">添加</button>
    </form>
    ${due.length ? taskRows(due) : empty('暂无待办', 'inbox', '在上方输入一件事，加入今天。')}
  </section>${habitsEnabled ? renderHabitToday({ habits: active('habits'), entries: active('habitEntries'), date: current }) : ''}
  ${dayPlansSection(current, '今日计划', { scheduledOnly: true })}${overdue.length ? `<section class="task-section task-overdue">${section('已逾期')}${taskRows(overdue)}</section>` : ''}`;
}
function calendarView() {
  const tasks = tasksForDay(active('tasks'), selected);
  return `${calendar(month)}<section class="task-section">
    ${section(`${dateFormat.format(fromKey(selected))}的待办`, button('new-task', '新建', 'plus', 'button-secondary', `data-date="${selected}"`))}
    ${tasks.length ? taskRows(tasks) : empty('这一天暂无待办', 'calendar')}
  </section>${dayPlansSection(selected, '计划安排')}`;
}
function taskFilters(labels, counts, selectedFilter, action, label) {
  return `<div class="filter-bar" aria-label="${label}">${Object.entries(labels).map(([key, title]) =>
    `<button type="button" class="filter-chip" data-action="${action}" data-filter="${key}" aria-pressed="${key === selectedFilter}">${title}<span>${counts[key]}</span></button>`).join('')}</div>`;
}
function ordinaryTasksView() {
  const current = today();
  const tasks = active('tasks').map((task) => taskListOccurrence(task, current));
  const groups = { open: [], done: [], skipped: [], all: tasks };
  for (const task of tasks) groups[task.done ? 'done' : isSkipped(task) ? 'skipped' : 'open'].push(task);
  const visible = groups[filter];
  const labels = { open: '待完成', done: '已完成', skipped: '已跳过', all: '全部' };
  const counts = Object.fromEntries(Object.entries(groups).map(([key, entries]) => [key, entries.length]));
  return `<section class="task-section">${taskFilters(labels, counts, filter, 'task-filter', '筛选待办')}
    ${visible.length ? taskRows(visible) : empty(`暂无${filter === 'all' ? '' : labels[filter] + '的'}待办`, 'inbox')}
  </section>`;
}
function plannedTasksView() {
  const current = today();
  const start = weekStart(current);
  const end = planDate(start, timelineDays - 1);
  const plans = active('plans').sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
  const records = active('planEntries');
  const counts = { open: 0, done: 0, skipped: 0, all: 0 };
  const groups = plans.flatMap((plan) => {
    const course = plan.kind === 'course';
    const entries = course ? planEntriesFor(plan, records, start, end) : planEntriesInWindow(plan, records, current, current);
    const visible = entries.filter((entry) => {
      const skipped = isSkipped(entry);
      if (!course && plan.done && !entry.done && !skipped) return false;
      const state = entry.done ? 'done' : skipped ? 'skipped' : 'open';
      counts[state]++;
      counts.all++;
      return planTaskFilter === 'all' || planTaskFilter === state;
    });
    if (!visible.length) return [];
    return [`<li class="plan-card"><div class="plan-card-header">
      <button class="plan-copy" type="button" data-action="show-plan" ${planAttrs(plan.id)} aria-label="打开计划：${escape(plan.title)}">
        <span class="plan-card-title"><strong class="plan-name">${escape(plan.title)}</strong>${planBadge(plan)}${icon('right')}</span>
      </button>
    </div><ul class="plan-entries">${visible.map((entry) => planEntryRow(plan, entry)).join('')}</ul></li>`];
  });
  const labels = { open: '待完成', done: '已完成', skipped: '已跳过', all: '全部' };
  const range = plans.some((plan) => plan.kind === 'course')
    ? `<p class="plan-meta">课次范围 · ${dayLabel(start)}至${dayLabel(end)}</p>` : '';
  return `<section class="task-section">${taskFilters(labels, counts, planTaskFilter, 'plan-task-filter', '筛选计划待办')}${range}
    ${groups.length ? `<ul class="plan-list">${groups.join('')}</ul>` : empty(`暂无${planTaskFilter === 'all' ? '' : labels[planTaskFilter] + '的'}计划待办`, 'plans')}
  </section>`;
}
function tasksView() {
  const scopes = { ordinary: '普通待办', plan: '计划待办' };
  return `<div class="plans-toolbar"><div class="plans-views" role="group" aria-label="待办类型">${Object.entries(scopes).map(([key, label]) =>
    `<button type="button" class="filter-chip" data-action="task-scope" data-scope="${key}" aria-pressed="${key === taskScope}">${label}</button>`).join('')}
  </div></div>${taskScope === 'plan' ? plannedTasksView() : ordinaryTasksView()}`;
}
function notificationPanel() {
  let heading = '系统通知';
  let message = '在这台设备开启后，锁屏或关闭日序时也能收到定时提醒。';
  let controls = button('enable-push', '开启系统通知', 'reminders');
  if (deviceOnly) {
    heading = '页面内提醒';
    message = '日序在屏幕上打开时会显示提醒。';
    controls = '';
  } else if (iOS && !homeScreen) {
    heading = '从主屏幕开启系统通知';
    message = '在 iOS 16.4 或更新版本，点 Safari「分享 → 添加到主屏幕」，从日序图标进入「今天 → 提醒」开启通知。';
    controls = '';
  } else if (!supportsPush) {
    heading = '系统通知暂未可用';
    message = iOS ? 'iPhone 需要 iOS 16.4 或更新版本。日序打开时仍可显示提醒。' : '系统通知需要支持网页推送的浏览器及 HTTPS 地址。日序打开时仍可显示提醒。';
    controls = '';
  } else if (!authenticated) {
    message = '连接同步后，可以在这台设备开启系统通知。';
    controls = button('open-sync', '连接同步', 'sync');
  } else if (Notification.permission === 'denied') {
    message = iOS ? '请到 iPhone「设置 → 通知 → 日序」开启允许通知。' : '请在系统或浏览器的通知设置中允许日序发送通知。';
    controls = '';
  } else if (subscription && pushRegistered) {
    heading = '本机通知已开启';
    message = '锁屏或退出日序仍可收提醒。手机关机期间，云端会请求保留通知 24 小时。';
    controls = `${button('test-push', '发送测试', '')}${button('disable-push', '关闭本机通知', '')}`;
  } else if (!systemPushAvailable || !registration || !publicKey) {
    message = '正在连接通知服务。日序打开时仍可显示提醒。';
    controls = button('refresh-push', '重新连接', 'sync');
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
function habitsView() {
  return renderHabits({ habits: active('habits'), entries: active('habitEntries'), cooldowns: active('habitCooldowns'), reviews: active('habitReviews'), plans: active('plans'), date: habitDate, today: today(), filter: habitFilter, advanced: habitsAdvanced });
}
function dashboardView() {
  const current = today();
  const { period, draft, error } = dashboardSelection;
  const range = dashboardSelection.range ?? dashboardDateRange(period, current);
  return renderDashboard({ range, period, today: current, metrics: summarizeDashboard(store, range), draft, error });
}
const viewRenderers = { today: todayView, calendar: calendarView, tasks: tasksView, plans: plansView, notes: notesView, reminders: remindersView, habits: habitsView, dashboard: dashboardView };

function refreshDashboardView(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  for (const selector of ['#dashboard-applied-range', '.dashboard-presets', '.dashboard-metrics']) {
    const current = $(selector);
    const next = template.content.querySelector(selector);
    if (current.innerHTML !== next.innerHTML) current.innerHTML = next.innerHTML;
  }
  const form = $('#dashboard-range-form');
  const nextForm = template.content.querySelector('#dashboard-range-form');
  for (const name of ['start', 'end']) {
    const field = form.elements[name];
    const next = nextForm.elements[name];
    if (field.max !== next.max) field.max = next.max;
    if (field.value !== next.value) field.value = next.value;
  }
  const error = form.querySelector('.form-error');
  const nextError = nextForm.querySelector('.form-error');
  if (error.textContent !== nextError.textContent) error.textContent = nextError.textContent;
  error.hidden = nextError.hidden;
}

let mainMarkup = '';
let miniCalendarMarkup = '';
let miniRemindersMarkup = '';
function render() {
  const current = new Date();
  $('#top-date').textContent = `${dateFormat.format(current)} · ${weekdayFormat.format(current)}`;
  $('#page-title').textContent = titles[view];
  $('#page-subtitle').textContent = {
    today: fullDateFormat.format(current), calendar: '按日期查看和安排待办', plans: '长期任务与重复课程',
  }[view] || '';
  $('#today-reminders-link').hidden = view !== 'today';
  $('#reminders-back').hidden = view !== 'reminders';
  const create = $('.top-create');
  create.hidden = view === 'dashboard';
  const creationView = view === 'tasks' && taskScope === 'plan' ? 'plans' : view;
  const [createLabel, createAction] = {
    plans: ['新建计划', 'new-plan'], notes: ['写速记', 'new-note'], habits: ['新建习惯', 'new-habit'],
  }[creationView] || ['新建待办', 'new-task'];
  create.dataset.action = createAction;
  create.setAttribute('aria-label', createLabel);
  create.querySelector('span').textContent = createLabel;
  const primaryView = view === 'reminders' ? 'today' : view;
  for (const control of document.querySelectorAll('.nav-item[data-view]')) {
    const isActive = control.dataset.view === primaryView;
    control.classList.toggle('is-active', isActive);
    if (isActive) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
  const nextMain = viewRenderers[view]();
  if (nextMain !== mainMarkup) {
    const quick = $('#quick-title');
    const focused = quick && document.activeElement === quick;
    const draft = quick?.value;
    const cursor = focused ? [quick.selectionStart, quick.selectionEnd] : null;
    const search = $('#notes-search');
    const timelineScroll = $('.timeline-scroll')?.scrollLeft;
    const focusData = $('#main-content').contains(document.activeElement) ? document.activeElement.dataset : null;
    if (view === 'notes' && search) {
      const template = document.createElement('template');
      template.innerHTML = nextMain;
      for (const selector of ['.notes-controls-actions', '.notes-groups', '.notes-results']) {
        const region = $(selector);
        const markup = template.content.querySelector(selector).innerHTML;
        if (region.innerHTML !== markup) region.innerHTML = markup;
      }
      if (document.activeElement !== search && search.value !== noteQuery) search.value = noteQuery;
    } else if (view === 'dashboard' && $('#dashboard-range-form')) {
      refreshDashboardView(nextMain);
    } else $('#main-content').innerHTML = nextMain;
    mainMarkup = nextMain;
    $('.timeline-panel')?.style.setProperty('--timeline-days', timelineDays);
    for (const mark of $('#main-content').querySelectorAll('[data-column]')) {
      mark.style.setProperty('--timeline-start', mark.dataset.column);
      if (mark.dataset.endColumn) mark.style.setProperty('--timeline-end', mark.dataset.endColumn);
    }
    if (timelineScroll && $('.timeline-scroll')) $('.timeline-scroll').scrollLeft = timelineScroll;
    if (focusData?.action) {
      const replacement = Array.from($('#main-content').querySelectorAll('button[data-action]')).find((el) =>
        ['action', 'plan', 'habit', 'key', 'date', 'layout', 'id', 'group', 'filter', 'period', 'scope'].every((key) => focusData[key] === el.dataset[key]));
      replacement?.focus({ preventScroll: true });
    }
    if (draft && $('#quick-title')) $('#quick-title').value = draft;
    if (cursor && $('#quick-title')) {
      $('#quick-title').focus({ preventScroll: true });
      $('#quick-title').setSelectionRange(...cursor);
    }
  }
  const fullWidth = ['calendar', 'plans', 'notes', 'habits', 'dashboard'].includes(view);
  const nextCalendar = fullWidth ? '' : calendar(miniMonth, true);
  if (nextCalendar !== miniCalendarMarkup) {
    $('#mini-calendar').innerHTML = nextCalendar;
    miniCalendarMarkup = nextCalendar;
  }
  const reminders = sortedReminders().filter((reminder) => reminder.enabled).slice(0, 3);
  const nextReminders = fullWidth || view === 'reminders' ? '' : `<section class="panel reminders-card" aria-label="每日提醒概览">
    ${section('每日提醒', iconButton('new-reminder', '新建提醒', 'plus'))}
    ${reminders.length ? reminderRows(reminders) : empty('暂无启用的提醒', 'clock')}
  </section>`;
  if (nextReminders !== miniRemindersMarkup) {
    $('#mini-reminders').innerHTML = nextReminders;
    miniRemindersMarkup = nextReminders;
  }
  $('.right-rail').hidden = fullWidth;
  $('.page-layout').classList.toggle('without-rail', fullWidth);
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
const rejectPlan = (message) => { throw new Error(message); };
function stepLine({ id = randomId(), title = '', date = '', repeat } = {}) {
  const frequency = repeat?.frequency || 'none';
  const dateLabel = repeat ? '首次日期' : '步骤日期（可选）';
  const options = [['none', '不重复'], ['daily', '按天'], ['weekly', '按周'], ['monthly', '按月']];
  return `<div class="plan-step-line" data-key="${escape(id)}">
    <div class="plan-step-title">
      <input name="step-title" aria-label="步骤名称" placeholder="例如：完成初稿" maxlength="160" value="${escape(title)}">
      ${iconButton('remove-step', '移除步骤', 'close')}
    </div>
    <div class="plan-step-settings">
      <label class="form-field"><span data-step-date-label>${dateLabel}</span>${dateControl({ name: 'step-date', value: date })}</label>
      ${formField('重复频率', `<select name="step-repeat">${options.map(([key, label]) => `<option value="${key}"${frequency === key ? ' selected' : ''}>${label}</option>`).join('')}</select>`)}
    </div>
    <div class="plan-step-settings" data-step-repeat-fields${repeat ? '' : ' hidden'}>
      ${formField('重复间隔', `<span class="plan-step-interval"><span>每</span><input name="step-interval" type="number" min="1" max="99" step="1" inputmode="numeric" value="${repeat?.interval ?? 1}"${repeat ? '' : ' disabled'}><span data-step-unit>${stepRepeatUnits[frequency] || ''}</span></span>`)}
      ${formField('结束重复（可选）', dateControl({ name: 'step-repeat-end', value: repeat?.endDate }))}
    </div>
  </div>`;
}
function updateStepFields(select) {
  const line = select.closest('.plan-step-line');
  const enabled = select.value !== 'none';
  line.querySelector('[data-step-repeat-fields]').hidden = !enabled;
  line.querySelector('[name=step-interval]').disabled = !enabled;
  line.querySelector('[data-step-date-label]').textContent = enabled ? '首次日期' : '步骤日期（可选）';
  line.querySelector('[data-step-unit]').textContent = stepRepeatUnits[select.value] || '';
  const date = line.querySelector('[name=step-date]');
  if (enabled && !date.value) {
    const { elements } = select.form;
    const start = elements['start-date'].value;
    const end = elements['end-date'].value;
    const current = today();
    date.value = start <= current && current <= end ? current : start;
  }
}
function readPlanStep(line) {
  const value = (name) => line.querySelector(`[name=${name}]`).value;
  const frequency = value('step-repeat');
  const title = value('step-title').trim();
  const date = value('step-date');
  if (!title && !date && frequency === 'none') return [];
  return [{ id: line.dataset.key, title, date, ...(frequency === 'none' ? {} : {
    repeat: { frequency, interval: Number(value('step-interval')), endDate: value('step-repeat-end') },
  }) }];
}
function convertedStepRecords(previous, plan) {
  if (!previous) return [];
  const previousSteps = new Map(previous.steps.map((step) => [step.id, step]));
  return plan.steps.flatMap((step) => {
    const old = previousSteps.get(step.id);
    if (!step.repeat || !old || old.repeat) return [];
    const saved = get('planEntries', planEntryId(plan.id, step.id));
    if (!saved || saved.deleted || (!saved.done && !saved.notes)) return [];
    const key = planStepEntryKey(step.id, old.date || step.date);
    const id = planEntryId(plan.id, key);
    const entry = get('planEntries', id);
    const dated = entry ? [] : [validatePlanEntry({ ...saved, id, key }, rejectPlan)];
    return [...dated, { id: saved.id, deleted: true }];
  });
}
function setPlanKind(kind) {
  const course = kind === 'course';
  $('#plan-course-settings').hidden = !course;
  $('#plan-step-editor').hidden = course;
  $('#plan-end-date').required = !course;
  $('#plan-end-label').textContent = course ? '结束日期（可选）' : '结束日期';
  $('#editor-form [name=title]').placeholder = course ? '例如：口语课' : '例如：完成季度复盘';
  $('#plan-steps').querySelectorAll('[name=step-interval]').forEach((input) => {
    input.disabled = course || input.closest('[data-step-repeat-fields]').hidden;
  });
  updateReminderFields($('#editor-form'), kind);
}
function editPlan(id, requestedKind = 'project') {
  const plan = id ? get('plans', id) : null;
  if (id && (!plan || plan.deleted)) return;
  const kind = plan?.kind || requestedKind;
  const start = plan?.startDate || (view === 'calendar' ? selected : today());
  const end = plan?.endDate ?? (kind === 'course' ? '' : planDate(start, 6));
  const chosenDays = plan?.weekdays.length ? plan.weekdays : [planWeekday(start)];
  editor = { type: 'plans', id, kind };
  confirmation = false;
  $('#editor-form').innerHTML = `${dialogHeading(plan ? '编辑计划' : '新建计划', 'close-editor')}
    ${plan ? `<div>${planBadge(plan)}</div>` : formField('计划类型', `<select name="plan-kind"><option value="project">长期任务</option><option value="course" ${kind === 'course' ? 'selected' : ''}>重复课程</option></select>`)}
    ${formField('计划名称', `<input name="title" required maxlength="160" value="${escape(plan?.title || '')}" autocomplete="off" autofocus>`)}
    <div class="plan-date-grid">${formField('开始日期', dateControl({ name: 'start-date', value: start, required: true }))}
    <label class="form-field"><span id="plan-end-label">结束日期</span>${dateControl({ name: 'end-date', id: 'plan-end-date', value: end })}</label></div>
    <section id="plan-course-settings" class="plan-course-settings">
      ${formField('重复频率', `<select name="repeat-every"><option value="1">每周</option><option value="2" ${plan?.repeatEvery === 2 ? 'selected' : ''}>每两周</option></select>`)}
      <div class="form-field"><span>上课日</span><div class="plan-weekdays">${weekdays.map((day, index) => `<label class="plan-weekday"><input type="checkbox" name="weekday" value="${index + 1}" ${chosenDays.includes(index + 1) ? 'checked' : ''}><span>${day}</span></label>`).join('')}</div></div>
    </section>
    ${renderReminderFields(kind, plan?.reminder)}
    <section id="plan-step-editor" class="plan-step-editor"><div class="plan-step-actions"><span>分步完成</span>${button('add-step', '添加步骤', 'plus')}</div>
      <div id="plan-steps">${(plan?.steps || []).map(stepLine).join('')}</div></section>
    ${formField('备注', `<textarea name="notes" rows="3" maxlength="5000" placeholder="可以留空">${escape(plan?.notes || '')}</textarea>`)}
    <p class="form-error" role="alert" hidden></p><div class="dialog-actions">
    ${plan ? button('delete-record', '删除', '', 'button-danger') : ''}
    ${button('close-editor', '取消', '')}<button type="submit" class="button button-primary">保存</button></div>`;
  setPlanKind(kind);
  $('#editor-dialog').showModal();
}
function planEditorSubmit(element, data) {
  refreshLocal();
  const previous = editor.id ? get('plans', editor.id) : null;
  if (editor.id && (!previous || previous.deleted)) { showError(element, '该计划已删除。'); return; }
  const kind = previous?.kind || data.get('plan-kind');
  const steps = kind === 'project' ? [...element.querySelectorAll('.plan-step-line')].flatMap(readPlanStep) : [];
  const startDate = data.get('start-date');
  const endDate = data.get('end-date');
  try {
    if (endDate && endDate < startDate) rejectPlan('结束日期不能早于开始日期。');
    const plan = validatePlan({
      id: editor.id || randomId(), title: data.get('title'), kind, startDate, endDate,
      notes: data.get('notes'), steps, weekdays: kind === 'course' ? data.getAll('weekday').map(Number) : [],
      repeatEvery: kind === 'course' ? Number(data.get('repeat-every')) : 1,
      done: previous?.done ?? false, updatedAt: Date.now(), deleted: false,
      reminder: readReminderFields(data, previous?.reminder?.timeZone || timezone),
    }, rejectPlan);
    if (view === 'plans' && (plan.startDate > planDate(planStart, timelineDays - 1) || (plan.endDate && plan.endDate < planStart))) {
      planStart = weekStart(plan.startDate);
    }
    writeRecordGroups({ plans: [plan], planEntries: convertedStepRecords(previous, plan) });
    toast(previous ? '计划已更新' : (kind === 'course' ? '重复课程已添加' : '长期任务已添加'));
    $('#editor-dialog').close();
  } catch (error) { showError(element, error.message); }
}
function editPlanEntry(plan, entry) {
  editor = { type: 'planEntries', id: entry.id, planId: plan.id, key: entry.key, entry };
  const course = entry.kind === 'session';
  const fixedDate = course || entry.recurring;
  const skipped = isSkipped(entry);
  $('#editor-form').innerHTML = `${dialogHeading(entry.kind === 'session' ? '课程记录' : '步骤记录', 'close-editor')}
    <div class="plan-edit-heading"><strong>${escape(entry.title)}</strong>${fixedDate ? `<p class="form-help">${fullDateFormat.format(fromKey(entry.date))}</p>` : ''}</div>
    ${fixedDate ? '' : formField('步骤日期（可选）', dateControl({ name: 'step-date', value: entry.date, min: plan.startDate, max: plan.endDate }))}
    ${entry.recurring ? `${formField('本次状态', `<select name="step-status"><option value="open">待完成</option><option value="done"${entry.done ? ' selected' : ''}>已完成</option><option value="skipped"${skipped ? ' selected' : ''}>跳过本次</option></select>`)}
      <label class="form-field" data-step-skip${skipped ? '' : ' hidden'}><span>跳过原因（可选）</span><input name="step-skip-reason" maxlength="${SKIP_REASON_LIMIT}" value="${escape(entry.skip?.reason || '')}"></label>`
      : `<label class="plan-entry-checkbox"><input type="checkbox" name="done" ${entry.done ? 'checked' : ''}>${course ? '这节课已上完' : '这一步已完成'}</label>`}
    ${formField(course ? '上课笔记' : '完成记录', `<textarea name="notes" rows="5" maxlength="5000" placeholder="记录进展或下一步">\n${escape(entry.notes)}</textarea>`)}
    <p class="form-error" role="alert" hidden></p><div class="dialog-actions">${button('close-editor', '取消', '')}<button class="button button-primary" type="submit">保存记录</button></div>`;
  $('#editor-dialog').showModal();
}
function changePlanEntry(plan, entry, changes) {
  refreshLocal();
  const latestPlan = get('plans', plan.id);
  const latestEntry = latestPlan && planEntryLookup(latestPlan, entry.key);
  if (!latestEntry || latestPlan.deleted) rejectPlan('该安排已被移除。');
  const updatedPlan = latestEntry.kind === 'step' && !latestEntry.recurring && changes.date !== undefined && changes.date !== latestEntry.date ? validatePlan({
    ...latestPlan, steps: latestPlan.steps.map((step) => step.id === entry.key ? { ...step, date: changes.date } : step),
  }, rejectPlan) : null;
  const done = changes.done ?? latestEntry.done;
  const notes = changes.notes ?? latestEntry.notes;
  const skip = done ? null : (changes.skip !== undefined ? changes.skip : latestEntry.skip);
  const skipChanged = skip?.reason !== latestEntry.skip?.reason;
  const updatedEntry = done !== latestEntry.done || notes !== latestEntry.notes || skipChanged ? validatePlanEntry({
    id: planEntryId(plan.id, entry.key), planId: plan.id, kind: entry.kind, key: entry.key,
    done, notes, updatedAt: Date.now(), deleted: false,
    ...(latestEntry.recurring ? { skip } : {}),
  }, rejectPlan) : null;
  if (updatedPlan || updatedEntry) writeRecordGroups({
    ...(updatedPlan ? { plans: [updatedPlan] } : {}),
    ...(updatedEntry ? { planEntries: [updatedEntry] } : {}),
  });
}
function planEntrySubmit(element, data) {
  const plan = get('plans', editor.planId);
  const entry = plan && planEntryLookup(plan, editor.key);
  if (!entry || plan.deleted) { showError(element, '该安排已被移除。'); return; }
  const date = data.get('step-date');
  const notes = data.get('notes');
  const status = data.get('step-status');
  const done = status === null ? data.has('done') : status === 'done';
  try {
    const changes = {};
    if (entry.kind === 'step' && !entry.recurring && date !== editor.entry.date) changes.date = date;
    if (notes !== editor.entry.notes) changes.notes = notes;
    if (done !== editor.entry.done) changes.done = done;
    if (entry.recurring) {
      const skip = status === 'skipped' ? validateSkip({ reason: data.get('step-skip-reason') || '' }, rejectPlan) : null;
      if (skip?.reason !== editor.entry.skip?.reason) {
        changes.skip = skip;
        changes.done = done;
      }
    }
    changePlanEntry(plan, entry, changes);
    toast('记录已保存');
    $('#editor-dialog').close();
  } catch (error) { showError(element, error.message); }
}
function editNote(type, id) {
  const item = id ? get(type, id) : null;
  if (id && (!item || item.deleted)) return;
  editor = { type, id };
  confirmation = false;
  const group = type === 'noteGroups';
  $('#editor-dialog').classList.toggle('note-dialog', !group);
  $('#editor-form').innerHTML = group ? renderNoteGroupEditor(item)
    : renderNoteEditor({ note: item, groups: active('noteGroups'), date: today(), selectedGroup: noteGroup });
  if (!$('#editor-dialog').open) $('#editor-dialog').showModal();
  else $('#editor-form [name=body]')?.focus();
}
function noteEditorSubmit(element, data) {
  const type = editor.type;
  const previous = editor.id ? get(type, editor.id) : null;
  if (editor.id && (!previous || previous.deleted)) { showError(element, '这条记录已在另一台设备删除。'); return; }
  const base = { id: editor.id || randomId(), updatedAt: Date.now(), deleted: false };
  try {
    if (type === 'noteGroups') {
      const group = validateNoteGroup({ ...base, name: data.get('name') }, rejectPlan);
      if (active(type).some(({ id, name }) => id !== group.id && name.toLocaleLowerCase('zh-CN') === group.name.toLocaleLowerCase('zh-CN'))) {
        showError(element, '已有同名分组。');
        return;
      }
      noteGroup = group.id;
      const saved = writeRecords(type, [group]);
      toast(saved ? '分组已保存' : '本机存储空间不足，请检查同步状态。', !saved);
    } else {
      const groupId = data.get('group-id') || '';
      const group = groupId && get('noteGroups', groupId);
      const note = validateNote({ ...base, title: data.get('title'), body: data.get('body'), date: data.get('date'),
        groupId: group && !group.deleted ? group.id : '' }, rejectPlan);
      noteQuery = '';
      if (noteGroup !== ALL_NOTES) noteGroup = note.groupId || UNGROUPED_NOTES;
      const saved = writeRecords(type, [note]);
      toast(saved ? '速记已保存' : '本机存储空间不足，请检查同步状态。', !saved);
    }
    $('#editor-dialog').close();
  } catch (error) { showError(element, error.message); }
}
function openHabitDialog(type, id, day = today(), startSkipped = false) {
  if (!habitsEnabled) return;
  const child = type === 'habitEntries' || type === 'habitCooldowns';
  const original = id ? get(child ? 'habits' : type, id) : null;
  if (id && (!original || original.deleted) && type !== 'habitReviews') return;
  if (type === 'habitCooldowns' && !habitCanStartCooldown(original, today())) return;
  const date = type === 'habitReviews' ? habitWeekStart(day) : day;
  const record = type === 'habitEntries' ? get(type, habitEntryId(id, date)) : type === 'habitCooldowns' ? null : original;
  const item = record && !record.deleted ? record : null;
  if (type === 'habitEntries' && (!isPlanDay(date) || date > today() || (!item && (original.mode === 'cooldown' || !habitSchedule(original, date))))) return;
  editor = { type, id: item?.id, habitId: id, date };
  confirmation = false;
  const form = $('#editor-form');
  if (type === 'habits') form.innerHTML = renderHabitEditor({ habit: item, habits: active('habits'), plans: active('plans'), date, advanced: habitsAdvanced });
  if (type === 'habitCooldowns') form.innerHTML = renderHabitCooldownEditor(original);
  if (type === 'habitEntries') form.innerHTML = renderHabitEntry({ habit: original, entry: item, notes: active('notes'), date, today: today(), startSkipped });
  if (type === 'habitReviews') form.innerHTML = renderHabitReview({ review: item, date });
  const dialog = $('#editor-dialog');
  if (!dialog.open) dialog.showModal();
  else form.querySelector('input:not([type=hidden]), textarea')?.focus();
}

function changeHabitFields(form) {
  const build = form.elements['habit-kind'].value === 'build';
  const frequency = form.elements.frequency.value;
  const cooldown = form.elements['habit-mode'].value === 'cooldown';
  const routineFields = form.querySelector('.habit-routine-settings');
  const cooldownFields = form.querySelector('.habit-cooldown-settings');
  routineFields.hidden = routineFields.disabled = cooldown;
  cooldownFields.hidden = cooldownFields.disabled = !cooldown;
  form.querySelector('.habit-kind-settings').hidden = cooldown;
  form.querySelector('.habit-minimum-settings').hidden = !build;
  form.querySelector('.habit-quota-settings').hidden = !build || frequency !== 'weekly';
  form.querySelector('.habit-limit-settings').hidden = build;
  form.querySelector('.habit-weekday-settings').hidden = frequency !== 'weekdays';
  form.elements['end-date'].min = form.elements['start-date'].value;
}

function changeHabitEntryFields(form) {
  const skipped = form.elements.status.value === 'excused';
  form.querySelector('[data-habit-skip-reason]').hidden = !skipped;
  form.elements['skip-reason'].disabled = !skipped;
  const amount = form.querySelector('[data-habit-entry-amount]');
  if (amount) amount.hidden = form.elements.amount.disabled = skipped;
}

function revisedHabitSchedules(previous, schedule, startDate) {
  if (!previous) return [{ ...schedule, from: startDate }];
  const current = today();
  const schedules = [...previous.schedules];
  if (startDate < schedules[0].from) schedules.unshift({ ...schedules[0], from: startDate });
  const currentSchedule = schedules.findLast(({ from }) => from <= (current < startDate ? startDate : current));
  const last = schedules.at(-1);
  const sameSettings = ['frequency', 'days', 'target', 'limit'].every((key) => JSON.stringify(last[key]) === JSON.stringify(schedule[key]));
  const { paused } = schedule;
  if (sameSettings && paused === currentSchedule.paused) return schedules;
  if (current < startDate) return [...schedules.filter(({ from }) => from < startDate), { ...schedule, from: startDate }];
  const nextWeek = planDate(habitWeekStart(current), 7);
  const revised = schedules.filter((item) => item.from < current);
  if (paused !== currentSchedule.paused || currentSchedule.from === current) revised.push({ ...currentSchedule, from: current, paused });
  if (!sameSettings || last.from > current) revised.push({ ...schedule, from: nextWeek });
  return revised.length ? revised : [{ ...schedule, from: startDate }];
}

function saveHabitEntry(habit, date, values) {
  if (!habit || habit.deleted) throw new Error('这项习惯已删除。');
  const id = habitEntryId(habit.id, date);
  const entry = get('habitEntries', id);
  const existing = entry && !entry.deleted;
  if (!isPlanDay(date) || date > today() || (!existing && (habit.mode === 'cooldown' || !habitSchedule(habit, date)))) {
    throw new Error('请选择习惯的有效日期。');
  }
  const allowed = habit.kind === 'build' ? ['standard', 'minimum', 'skip', 'rest'] : ['reduce', 'skip', 'rest'];
  if (!allowed.includes(values.status)) throw new Error('请选择适合这项习惯的记录状态。');
  const record = validateHabitEntry({ id, habitId: habit.id, date, updatedAt: Date.now(), deleted: false, ...values });
  if (!writeRecords('habitEntries', [record])) toast('本机存储不可用，请检查同步状态。', true);
  else toast('习惯记录已保存');
}

function resolveHabitCooldown(id, status) {
  refreshLocal();
  const record = get('habitCooldowns', id);
  if (!record || record.deleted || record.status !== 'waiting') return;
  const habit = get('habits', record.habitId);
  if (!habit || habit.deleted) return;
  const now = Date.now();
  if (status === 'proceed' && !habitCooldownIsReady(record, now)) {
    toast('冷静期还未满 24 小时。', true);
    return;
  }
  const updated = validateHabitCooldown({ ...record, status, updatedAt: now });
  if (!writeRecords('habitCooldowns', [updated])) toast('本机存储不可用，请检查同步状态。', true);
  else toast(status === 'proceed' ? '已记录继续' : '已记录放弃');
}

function habitEditorSubmit(form, data) {
  const record = editor.id ? get(editor.type, editor.id) : null;
  if (editor.id && (!record || record.deleted)) { showError(form, '这条记录已在另一台设备删除。'); return; }
  const reference = { id: record?.id || randomId(), updatedAt: Date.now(), deleted: false };
  try {
    if (editor.type === 'habitEntries') {
      const habit = get('habits', editor.habitId);
      const excused = data.get('status') === 'excused';
      const status = excused ? 'rest' : data.get('status');
      const rawAmount = data.get('amount');
      if (status === 'reduce' && !rawAmount) throw new Error('请输入用量，没有发生时填 0。');
      const amount = ['skip', 'rest'].includes(status) ? 0 : Number(rawAmount || 0);
      saveHabitEntry(habit, data.get('date'), {
        status, amount, notes: data.get('notes'), noteId: data.get('note-id') ?? record?.noteId ?? '',
        skip: excused ? { reason: data.get('skip-reason') || '' } : null,
      });
    } else if (editor.type === 'habitCooldowns') {
      const habit = get('habits', editor.habitId);
      if (!habitCanStartCooldown(habit, today())) throw new Error('这项习惯当前无法开启冷静期。');
      const cooldown = validateHabitCooldown({ ...reference, habitId: habit.id, title: data.get('cooldown-title'), startedAt: reference.updatedAt, status: 'waiting' });
      if (!writeRecords('habitCooldowns', [cooldown])) toast('本机存储不可用，请检查同步状态。', true);
      else toast('冷静期已开始');
    } else if (editor.type === 'habitReviews') {
      const date = editor.date;
      const keep = data.get('keep'), adjust = data.get('adjust');
      if (!keep.trim() && !adjust.trim()) throw new Error('请至少记一条复盘。');
      const review = validateHabitReview({ ...reference, id: date, date, keep, adjust });
      writeRecords('habitReviews', [review]);
      toast('周复盘已保存');
    } else {
      const kind = record?.kind || data.get('habit-kind');
      const mode = data.get('habit-mode');
      const startDate = data.get('start-date');
      const endDate = data.get('end-date') || '';
      const frequency = data.get('frequency');
      const schedule = mode === 'cooldown' ? { frequency: 'daily', days: [], target: 1, limit: 0, ...record?.schedules.at(-1), paused: data.has('paused') }
        : { frequency, days: frequency === 'weekdays' ? data.getAll('day').map(Number).sort() : [],
          target: frequency === 'weekly' && kind === 'build' ? Number(data.get('target')) : 1,
          limit: kind === 'reduce' ? Number(data.get('limit') || 0) : 0, paused: data.has('paused') };
      const fields = ['title', 'standard', 'minimum', 'unit', 'identity', 'cue', 'location', 'context', 'reward', 'obstacle', 'replacement'];
      const content = Object.fromEntries(fields.map((field) => [field, data.get(field) ?? record?.[field] ?? '']));
      const timeZone = record?.timeZone || timezone;
      const time = habitsAdvanced && mode !== 'cooldown' ? readReminderFields(data, timeZone)?.time || '' : record?.time || '';
      const notifyCooldown = habitsAdvanced && mode === 'cooldown' ? data.has('notify-cooldown') : record?.notifyCooldown || false;
      const habit = validateHabit({ ...reference, ...content, startDate, endDate, kind, mode, notifyCooldown, schedules: revisedHabitSchedules(record, schedule, startDate),
        planId: data.get('plan-id'), triggerHabitId: data.get('trigger-habit-id'), time, timeZone });
      writeRecords('habits', [habit]);
      habitDate = today();
      if (habitFilter !== (mode === 'cooldown' ? mode : kind)) habitFilter = 'all';
      if (view !== 'habits') navigate('habits');
      else render();
      toast('习惯已保存');
    }
    $('#editor-dialog').close();
  } catch (error) { showError(form, error.message); }
}
function updateTaskRepeatFields(form) {
  const repeating = form.elements['repeat-daily'].checked;
  form.querySelector('[data-task-date-label]').textContent = repeating ? '开始日期' : '安排日期';
  form.elements.date.required = repeating;
  updateReminderFields(form, repeating ? 'task-repeat' : 'task');
}
function taskSkipFields(task, occurrenceDate) {
  const skipped = isSkipped(task);
  return `<div class="form-field" data-task-skip>
    <input type="hidden" name="task-skip" value="${skipped ? '1' : '0'}">
    <div>${button('task-skip-draft', skipped ? '恢复待办' : '跳过本次', '', 'button-secondary', `aria-expanded="${skipped}" aria-controls="task-skip-reason"`)}</div>
    ${occurrenceDate ? `<p class="form-help">本次待办 · ${dayLabel(occurrenceDate)}</p>` : ''}
    <label class="form-field" id="task-skip-reason" ${skipped ? '' : 'hidden'}><span>跳过原因（可选）</span>
      <input name="skip-reason" maxlength="${SKIP_REASON_LIMIT}" value="${escape(task.skip?.reason || '')}" ${skipped ? '' : 'disabled'}>
    </label>
  </div>`;
}
function toggleTaskSkipDraft(control) {
  const form = control.form;
  const toggle = form.elements['task-skip'];
  const skipped = toggle.value !== '1';
  toggle.value = skipped ? '1' : '0';
  form.querySelector('#task-skip-reason').hidden = !skipped;
  form.elements['skip-reason'].disabled = !skipped;
  control.setAttribute('aria-expanded', String(skipped));
  control.querySelector('span').textContent = skipped ? '恢复待办' : '跳过本次';
}
function saveTaskOccurrenceStatus(form, previous, repeatDaily, date) {
  const skip = form.get('task-skip') === '1'
    ? validateSkip({ reason: form.get('skip-reason') || '' }, rejectPlan) : null;
  const changed = (skip?.reason ?? null) !== (editor.taskSkip?.reason ?? null);
  const wasRepeating = previous?.repeatDaily === true && Boolean(previous.date);
  const occurrenceDate = editor.taskDate || previous?.date || date;
  const previousStatus = taskStatus(wasRepeating ? recurringTaskEntry(previous.id, occurrenceDate) : previous);
  const status = changed ? { done: false, skip } : previousStatus;
  if (wasRepeating && changed) writeTaskEntry(previous.id, occurrenceDate, status);
  if (repeatDaily) {
    if (previous && !wasRepeating && (status.done || status.skip || recurringTaskEntry(previous.id, occurrenceDate))) {
      writeTaskEntry(previous.id, occurrenceDate, status);
    }
    return { done: false, skip: null };
  }
  return wasRepeating && occurrenceDate !== date ? taskStatus(recurringTaskEntry(previous.id, date)) : status;
}
function edit(type, id, date, allowRepeat = Boolean(id)) {
  const item = id ? get(type, id) : null;
  if (id && (!item || item.deleted)) return;
  const task = type === 'tasks';
  const name = task ? '待办' : '提醒';
  const repeating = item?.repeatDaily === true;
  if (task && item && date && !taskRepeatsOn(item, date)) return;
  const occurrence = task && item && date ? taskOccurrence(item, date) : item;
  editor = { type, id, ...(task && item ? { taskDate: occurrence.date, taskSkip: taskStatus(occurrence).skip } : {}) };
  confirmation = false;
  const deadline = item?.date ?? date ?? (view === 'calendar' ? selected : today());
  const title = formField(task ? '待办名称' : '提醒内容', `<input name="title" required maxlength="160" value="${escape(item?.title || '')}" placeholder="${task ? '要做什么？' : '例如：每日复盘'}" autocomplete="off" autofocus>`);
  const details = task ? `<div class="form-grid">
      <label class="form-field"><span data-task-date-label>${repeating ? '开始日期' : '安排日期'}</span>${dateControl({ name: 'date', value: deadline, required: repeating })}</label>
      ${formField('优先级', `<select name="priority"><option value="normal">普通</option><option value="high" ${item?.priority === 'high' ? 'selected' : ''}>高优先级</option></select>`)}
    </div>${allowRepeat ? `<label class="plan-entry-checkbox"><input type="checkbox" name="repeat-daily" ${repeating ? 'checked' : ''}>每天重复</label>` : ''}
    ${item ? taskSkipFields(occurrence, repeating && date) : ''}
    ${renderReminderFields(repeating ? 'task-repeat' : 'task', item?.reminder)}
    ${formField('备注', `<textarea name="notes" rows="3" maxlength="5000" placeholder="可以留空">${escape(item?.notes || '')}</textarea>`)}
    <details class="custom-fields" ${item?.fields?.length ? 'open' : ''}><summary>自定义字段</summary>
      <div id="custom-field-list">${(item?.fields || []).map(customField).join('')}</div>${button('add-field', '添加字段', 'plus')}</details>`
    : `${formField('每天几点提醒', dateControl({ name: 'time', type: 'time', value: item?.time || '09:00', required: true }))}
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
  if (editor.type === 'plans') { planEditorSubmit(event.target, form); return; }
  if (editor.type === 'planEntries') { planEntrySubmit(event.target, form); return; }
  if (editor.type === 'notes' || editor.type === 'noteGroups') { noteEditorSubmit(event.target, form); return; }
  if (['habits', 'habitEntries', 'habitCooldowns', 'habitReviews'].includes(editor.type)) { habitEditorSubmit(event.target, form); return; }
  const title = form.get('title').trim();
  if (!title) { showError(event.target, '请填写名称。'); return; }
  if (editor.type === 'tasks') refreshLocal();
  const previous = editor.id ? get(editor.type, editor.id) : null;
  if (editor.id && (!previous || previous.deleted)) { showError(event.target, '该记录已删除。'); return; }
  const id = editor.id || randomId();
  const values = form.getAll('field-value');
  const fields = form.getAll('field-label').map((label, index) => ({ label: label.trim(), value: values[index].trim() }));
  if (fields.some((field) => !field.label && field.value)) { showError(event.target, '请给填写了内容的自定义字段起个名字。'); return; }
  let details;
  if (editor.type === 'tasks') {
    const date = form.get('date') || '';
    if (!validDate(date)) { showError(event.target, '请选择有效日期。'); return; }
    try {
      const repeatDaily = form.has('repeat-daily');
      if (repeatDaily && !date) throw new Error('每天重复需要开始日期。');
      const reminder = validateTaskReminder(readReminderFields(form, previous?.reminder?.timeZone || timezone), date, rejectPlan);
      const status = saveTaskOccurrenceStatus(form, previous, repeatDaily, date);
      details = { notes: form.get('notes'), date, priority: form.get('priority'), ...status,
        fields: fields.filter((field) => field.label), reminder, repeatDaily };
    } catch (error) { showError(event.target, error.message); return; }
  } else {
    const time = form.get('time');
    if (!validTime(time)) { showError(event.target, '请选择有效时间。'); return; }
    details = { time, enabled: previous?.enabled ?? true, timeZone: previous?.timeZone || timezone };
  }
  writeRecords(editor.type, [{ id, title, ...details, deleted: false }]);
  if (editor.type === 'tasks' && view === 'tasks' && filter === 'done' && !taskListOccurrence({ id, ...details }, today()).done) {
    filter = 'open'; render();
  }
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
  const backupMarkup = `<div class="backup-actions"><p>导出日序的待办、计划、速记、提醒和习惯记录，可在日序重新导入。</p>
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
      systemPushAvailable = session.pushSupported === true;
    }
    pushRegistered = false;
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
    pushRegistered = false;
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
  const activePlanIds = new Set(active('plans').map((plan) => plan.id));
  const records = Object.fromEntries(collections.map((type) => [type, active(type)]));
  const activeTaskIds = new Set(records.tasks.map((task) => task.id));
  records.taskEntries = records.taskEntries.filter((entry) => activeTaskIds.has(entry.taskId));
  records.planEntries = records.planEntries.filter((entry) => activePlanIds.has(entry.planId));
  const habitIds = new Set(records.habits.map((habit) => habit.id));
  records.habitEntries = records.habitEntries.filter((entry) => habitIds.has(entry.habitId));
  records.habitCooldowns = records.habitCooldowns.filter((entry) => habitIds.has(entry.habitId));
  const content = { format: 'dayorder', version: 1, exportedAt: new Date().toISOString(), ...records };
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
  const validate = { taskEntries: validateTaskEntry, plans: validatePlan, planEntries: validatePlanEntry, planOrders: validatePlanOrder, notes: validateNote, noteGroups: validateNoteGroup,
    habits: validateHabit, habitEntries: validateHabitEntry, habitCooldowns: validateHabitCooldown, habitReviews: validateHabitReview }[type];
  if (validate) {
    return records.map((record) => validate({ ...record, updatedAt: Date.now(), deleted: false }, rejectPlan));
  }
  return records.map((record) => {
    if (!record || typeof record.title !== 'string' || !record.title.trim() || record.title.length > 160
      || typeof record.id !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(record.id)) throw new Error('格式不正确');
    const base = { id: record.id, title: record.title.trim(), deleted: false };
    if (type === 'tasks') {
      const { notes, date, priority, done, fields = [] } = record;
      if (typeof notes !== 'string' || notes.length > 5000 || !validDate(date) || !['normal', 'high'].includes(priority) || typeof done !== 'boolean') throw new Error('格式不正确');
      if (!Array.isArray(fields) || fields.length > 8 || fields.some((field) => !field || typeof field.label !== 'string' || !field.label.trim() || field.label.length > 24 || typeof field.value !== 'string' || field.value.length > 120)) throw new Error('字段格式不正确');
      const reminder = validateItemReminder(record.reminder, rejectPlan);
      const repeatDaily = validateTaskRepeat(record.repeatDaily, rejectPlan);
      const skip = validateSkip(record.skip, rejectPlan);
      return { ...base, notes, date, priority, done, fields,
        ...(repeatDaily === undefined ? {} : { repeatDaily }), ...(reminder === undefined ? {} : { reminder }),
        ...(done ? { skip: null } : skip === undefined ? {} : { skip }) };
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
    const changes = Object.fromEntries(collections.map((type) => [type, restoreRecords(type, data[type] ?? [])]));
    const counts = { tasks: '项待办', taskEntries: '条重复待办记录', plans: '项计划', planEntries: '条完成记录', planOrders: '份计划顺序',
      reminders: '项提醒', notes: '条速记', noteGroups: '个分组', habits: '项习惯', habitEntries: '条习惯记录',
      habitCooldowns: '条冷静期记录', habitReviews: '篇周复盘' };
    const summary = Object.entries(counts).filter(([type]) => changes[type].length).map(([type, label]) => `${changes[type].length} ${label}`).join('、');
    if (!summary) { toast('备份里还没有记录。'); return; }
    if (!window.confirm(`导入 ${summary}？备份中的同一条记录会覆盖现有内容。`)) return;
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
let preparingPush = null;
async function initPush() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    registration = await navigator.serviceWorker.ready;
    if (supportsPush && registration.pushManager) subscription = await registration.pushManager.getSubscription();
    render();
  } catch { /* Offline shell and push are optional when the platform disallows workers. */ }
}
async function preparePush() {
  if (!supportsPush || !authenticated || !systemPushAvailable || pushBusy) return;
  if (preparingPush) return preparingPush;
  preparingPush = (async () => {
    try {
      if (!publicKey) publicKey = pushKey((await api('push/key')).publicKey);
      if (subscription && !pushRegistered && Notification.permission === 'granted') {
        const activeKey = subscription.options?.applicationServerKey;
        const keyBytes = activeKey && new Uint8Array(activeKey);
        if (keyBytes && (publicKey.length !== keyBytes.length || !publicKey.every((byte, index) => byte === keyBytes[index]))) {
          await subscription.unsubscribe();
          subscription = null;
        } else {
          await api('push/subscribe', { ...subscription.toJSON(), deviceId: devicePushId });
          pushRegistered = true;
        }
      }
    } catch { /* The notification panel offers a retry. */ }
    finally { preparingPush = null; render(); }
  })();
  return preparingPush;
}
async function enablePush() {
  if (pushBusy || !authenticated) return;
  if (!registration || !publicKey || !systemPushAvailable) return;
  pushBusy = true;
  try {
    // Calling subscribe directly from the tap also preserves the gesture in Safari.
    const next = subscription || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
    try { await api('push/subscribe', { ...next.toJSON(), deviceId: devicePushId }); }
    catch (error) { if (!subscription) await next.unsubscribe(); throw error; }
    subscription = next;
    pushRegistered = true;
    toast('已开启本机通知');
  } catch (error) {
    toast(error.name === 'NotAllowedError' ? '请允许日序发送通知。' : error.status ? error.message : '开启通知失败，请检查网络后重试。', true);
  } finally { pushBusy = false; render(); }
}
async function disablePush(notify = true) {
  if (!subscription || pushBusy) return;
  pushBusy = true;
  const current = subscription;
  try {
    await api('push/unsubscribe', { endpoint: current.endpoint });
    subscription = null;
    pushRegistered = false;
    await current.unsubscribe();
    if (notify) toast('已关闭本机通知');
  } finally { pushBusy = false; render(); }
}
async function testPush() {
  if (!subscription || !pushRegistered || pushBusy) return;
  pushBusy = true;
  try { await api('push/test', { endpoint: subscription.endpoint }); toast('测试通知已发送，请查看系统通知。'); }
  catch (error) {
    if (error.status === 410 || error.status === 404) {
      const previous = subscription;
      subscription = null;
      pushRegistered = false;
      await previous?.unsubscribe().catch(() => {});
    }
    toast(error.status ? error.message : '测试通知发送失败，请检查网络后重试。', true);
  } finally { pushBusy = false; render(); }
}

const seenReminders = new Set();
const clockFormats = new Map();
function reminderStamp(timeZone, now) {
  if (!clockFormats.has(timeZone)) clockFormats.set(timeZone, new Intl.DateTimeFormat('sv-SE', {
    timeZone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
  }));
  return clockFormats.get(timeZone).format(now);
}
function checkReminders() {
  if (document.visibilityState !== 'visible') return;
  if (today() !== lastDay) { lastDay = today(); render(); }
  if (pushRegistered && authenticated && !connectionLost && navigator.onLine) return;
  const now = new Date();
  const due = [];
  function queue(id, title, stamp) {
    const key = `${id}-${stamp}`;
    if (seenReminders.has(key) || readStorage(`shown-${id}`) === stamp) return;
    seenReminders.add(key);
    writeStorage(`shown-${id}`, stamp);
    due.push(title);
  }
  const entries = habitsEnabled ? active('habitEntries') : [];
  const habitAlerts = habitsEnabled ? active('habits').filter((habit) => habit.time) : [];
  for (const item of [...active('reminders').filter((reminder) => reminder.enabled), ...habitAlerts]) {
    const stamp = reminderStamp(item.timeZone, now);
    if (!stamp.endsWith(item.time)) continue;
    if (item.kind && !habitNeedsReminder(item, entries, stamp.slice(0, 10))) continue;
    queue(item.kind ? `habit-${item.id}` : item.id, item.title, stamp);
  }
  for (const [kind, collection] of [['task', 'tasks'], ['plan', 'plans']]) {
    for (const record of active(collection)) {
      if (!record.reminder?.time) continue;
      const stamp = reminderStamp(record.reminder.timeZone, now);
      if (!stamp.endsWith(record.reminder.time)) continue;
      const date = stamp.slice(0, 10);
      const entry = kind === 'task' && record.repeatDaily ? recurringTaskEntry(record.id, date) : null;
      const occurrenceDone = kind === 'task'
        ? entry?.done === true || isSkipped(entry)
        : record.kind === 'course' && planEntryLookup(record, date)?.done === true;
      const reminder = itemReminder(kind, record, date, occurrenceDone);
      if (reminder) queue(reminder.id, reminder.title, stamp);
    }
  }
  if (habitsEnabled && habitsAdvanced) {
    for (const cooldown of active('habitCooldowns')) {
      const alert = habitCooldownReminder(get('habits', cooldown.habitId), cooldown, now.getTime(), 5 * 60_000);
      if (alert) queue(alert.reminder.id, alert.reminder.body, alert.date);
    }
  }
  if (due.length) toast(`定时提醒 · ${due.join('、')}`);
}

document.addEventListener('click', (event) => {
  const control = event.target.closest('button');
  if (!control) return;
  if (control.dataset.view) { navigate(control.dataset.view); return; }
  const { action, id, date, compact, plan: planId, key, layout, group, habit: habitId } = control.dataset;
  switch (action) {
    case 'new-task': edit('tasks', null, date, control.classList.contains('top-create')); break;
    case 'edit-task': edit('tasks', id, date); break;
    case 'task-skip-draft': toggleTaskSkipDraft(control); break;
    case 'toggle-task': {
      refreshLocal();
      const task = get('tasks', id);
      if (!task || task.deleted) break;
      if (taskRepeatsOn(task, date)) {
        writeTaskEntry(id, date, { done: !recurringTaskEntry(id, date)?.done, skip: null });
      } else if (!date && !(task.repeatDaily && task.date)) writeRecords('tasks', [{ id, done: !task.done, skip: null }]);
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
    case 'task-scope': taskScope = control.dataset.scope; render(); break;
    case 'plan-task-filter': planTaskFilter = control.dataset.filter; render(); break;
    case 'dashboard-range': {
      const { period } = control.dataset;
      if (dashboardDateRange(period, today())) {
        dashboardSelection = { period };
        render();
      }
      break;
    }
    case 'new-plan': editPlan(null); break;
    case 'new-course': editPlan(null, 'course'); break;
    case 'edit-plan': editPlan(planId); break;
    case 'new-note': editNote('notes'); break;
    case 'edit-note': editNote('notes', id); break;
    case 'new-note-group': editNote('noteGroups'); break;
    case 'edit-note-group': editNote('noteGroups', id); break;
    case 'filter-notes': noteGroup = group; render(); break;
    case 'open-habits':
      habitDate = today(); habitFilter = 'all'; navigate('habits');
      if (habitId) Array.from(document.querySelectorAll('.habit-card[data-habit]')).find((card) => card.dataset.habit === habitId)?.scrollIntoView({ block: 'nearest' });
      break;
    case 'new-habit': openHabitDialog('habits'); break;
    case 'edit-habit': openHabitDialog('habits', habitId); break;
    case 'log-habit': case 'skip-habit':
      openHabitDialog('habitEntries', habitId, date, action === 'skip-habit'); break;
    case 'start-cooldown': openHabitDialog('habitCooldowns', habitId); break;
    case 'finish-cooldown': case 'skip-cooldown':
      resolveHabitCooldown(id, action === 'finish-cooldown' ? 'proceed' : 'skip'); break;
    case 'edit-habit-review': openHabitDialog('habitReviews', date, date); break;
    case 'habit-filter': habitFilter = control.dataset.filter; render(); break;
    case 'habit-current': habitDate = today(); render(); break;
    case 'habit-prev': case 'habit-next': {
      const moved = planDate(habitDate, action === 'habit-prev' ? -7 : 7);
      if (moved) { habitDate = moved > today() ? today() : moved; render(); }
      break;
    }
    case 'mark-habit': {
      try { saveHabitEntry(get('habits', habitId), date, { status: control.dataset.status, amount: 0, notes: '', noteId: '' }); }
      catch (error) { toast(error.message, true); }
      break;
    }
    case 'plan-layout': planLayout = layout; writeStorage('plan-layout', layout); render(); break;
    case 'edit-plan-order': editPlanOrder(); break;
    case 'close-plan-order': $('#plan-order-dialog').close(); break;
    case 'plan-prev': case 'plan-next': case 'plan-current': {
      const target = action === 'plan-current' ? weekStart(today()) : planDate(planStart, action === 'plan-prev' ? -7 : 7);
      if (target && planDate(target, timelineDays - 1)) { planStart = target; render(); }
      break;
    }
    case 'show-plan':
      if (view === 'tasks' && taskScope === 'plan') planStart = weekStart(today());
      openedPlan = planId;
      planLayout = 'list';
      navigate('plans');
      Array.from(document.querySelectorAll('.plan-card')).find((card) => card.dataset.plan === planId)?.scrollIntoView({ block: 'nearest' });
      break;
    case 'expand-plan': openedPlan = openedPlan === planId ? '' : planId; render(); break;
    case 'toggle-plan': {
      const plan = get('plans', planId);
      if (plan?.kind === 'project' && !plan.deleted) writeRecords('plans', [{ id: plan.id, done: !plan.done }]);
      break;
    }
    case 'edit-plan-entry': case 'toggle-plan-entry': {
      const plan = get('plans', planId);
      const entry = plan && planEntryLookup(plan, key);
      if (!entry || plan.deleted) break;
      if (action === 'edit-plan-entry') editPlanEntry(plan, entry);
      else {
        try { changePlanEntry(plan, entry, { done: !entry.done }); }
        catch (error) { toast(error.message, true); }
      }
      break;
    }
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
    case 'add-step': {
      const list = $('#plan-steps');
      if (list.childElementCount >= 20) { showError($('#editor-form'), '一项计划最多可以添加 20 个步骤。'); break; }
      list.insertAdjacentHTML('beforeend', stepLine());
      list.lastElementChild.querySelector('input').focus();
      break;
    }
    case 'remove-step': control.closest('.plan-step-line').remove(); break;
    case 'delete-record':
      if (!editor?.id) break;
      if (!confirmation) { confirmation = true; control.textContent = '确认删除？'; break; }
      if (editor.type === 'noteGroups' && noteGroup === editor.id) noteGroup = UNGROUPED_NOTES;
      writeRecords(editor.type, [{ id: editor.id, ...(editor.type === 'notes' ? { title: '', body: '' } : {}), deleted: true }]);
      $('#editor-dialog').close(); toast(editor.type === 'habitEntries' ? '已撤销记录' : '已删除'); break;
    case 'open-sync': openSync(); break;
    case 'close-sync': $('#sync-dialog').close(); break;
    case 'sync-now': void sync().then((success) => toast(success ? '同步完成' : '同步未完成，请检查网络。', !success)); break;
    case 'log-out': void logOut(); break;
    case 'export-backup': exportBackup(); break;
    case 'choose-backup': $('#backup-file').click(); break;
    case 'enable-push': void enablePush(); break;
    case 'disable-push': void disablePush().catch(() => toast('关闭通知失败，请稍后重试。', true)); break;
    case 'test-push': void testPush(); break;
    case 'refresh-push': void refreshSession().then(preparePush); break;
  }
});
$('#editor-dialog').addEventListener('close', () => { editor = null; $('#editor-dialog').classList.remove('note-dialog'); });
$('#plan-order-dialog').addEventListener('close', () => {
  detachPlanOrder?.();
  detachPlanOrder = undefined;
  $('[data-action=edit-plan-order]')?.focus({ preventScroll: true });
});

const viewport = window.visualViewport;
const mobileLayout = matchMedia('(max-width: 620px), (max-height: 500px) and (pointer: coarse)');
let lastKeyboardHeight = 0;
function fitKeyboard() {
  if (!viewport) return;
  const root = document.documentElement;
  const occupied = root.clientHeight - viewport.height;
  const active = document.activeElement;
  const inputFocused = active?.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="date"], [type="time"], [type="file"])');
  const keyboard = mobileLayout.matches && viewport.scale < 1.1 && occupied > 100 && (inputFocused || lastKeyboardHeight > 0);
  root.classList.toggle('keyboard-open', keyboard);
  if (keyboard) {
    root.style.setProperty('--keyboard-top', `${viewport.offsetTop}px`);
    root.style.setProperty('--keyboard-height', `${viewport.height}px`);
    if (Math.abs(lastKeyboardHeight - viewport.height) > 8 && inputFocused && active.closest('dialog')) {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  lastKeyboardHeight = keyboard ? viewport.height : 0;
}
if (viewport) {
  viewport.addEventListener('resize', fitKeyboard);
  viewport.addEventListener('scroll', fitKeyboard);
  document.addEventListener('focusin', () => requestAnimationFrame(fitKeyboard));
  document.addEventListener('focusout', () => requestAnimationFrame(fitKeyboard));
}
$('#editor-form').addEventListener('submit', editorSubmit);
$('#editor-form').addEventListener('change', (event) => {
  if (event.target.name === 'plan-kind') setPlanKind(event.target.value);
  if (event.target.name === 'step-repeat') updateStepFields(event.target);
  if (event.target.name === 'step-status') event.currentTarget.querySelector('[data-step-skip]').hidden = event.target.value !== 'skipped';
  if (event.target.name === 'reminder-enabled') updateReminderFields(event.currentTarget);
  if (event.target.name === 'repeat-daily') updateTaskRepeatFields(event.currentTarget);
  if (editor?.type === 'habits' && ['habit-kind', 'habit-mode', 'frequency', 'start-date'].includes(event.target.name)) changeHabitFields(event.currentTarget);
  if (editor?.type === 'habitEntries' && event.target.name === 'status') changeHabitEntryFields(event.currentTarget);
});
$('#main-content').addEventListener('toggle', (event) => {
  const group = event.target;
  if (!group.matches('.plan-repeat-group')) return;
  const key = group.dataset.repeatStep;
  if (group.open) expandedRepeatSteps.add(key);
  else expandedRepeatSteps.delete(key);
}, true);
$('#main-content').addEventListener('change', (event) => {
  const input = event.target;
  if (input.id === 'habit-jump-date') {
    const start = habitWeekStart(input.value);
    if (!start || !planDate(start, 6) || input.value > today()) {
      input.value = habitDate;
      return;
    }
    habitDate = input.value;
    render();
    return;
  }
  if (input.id !== 'plan-jump-date') return;
  const target = weekStart(input.value);
  if (!target || !planDate(target, timelineDays - 1)) {
    input.value = planStart;
    return;
  }
  planStart = target;
  input.value = target;
  render();
});
function filterNotes(event) {
  if (event.target.id !== 'notes-search' || event.isComposing) return;
  noteQuery = event.target.value;
  render();
}
$('#main-content').addEventListener('input', filterNotes);
$('#main-content').addEventListener('compositionend', filterNotes);
function readDashboardRange(form) {
  return { start: form.elements.start.value, end: form.elements.end.value };
}
$('#main-content').addEventListener('input', (event) => {
  const form = event.target.form;
  if (form?.id !== 'dashboard-range-form') return;
  dashboardSelection.draft = readDashboardRange(form);
  dashboardSelection.error = '';
  form.querySelector('.form-error').hidden = true;
});
$('#sync-button').addEventListener('click', openSync);
$('#sync-form').addEventListener('submit', (event) => { void login(event).then(preparePush); });
$('#sync-form').addEventListener('input', (event) => {
  if (event.target.name === 'code') $('#sync-form .form-error').hidden = true;
});
$('#sync-form').addEventListener('change', (event) => {
  if (event.target.id === 'backup-file') { void importBackup(event.target.files?.[0]); event.target.value = ''; }
});
$('#main-content').addEventListener('submit', (event) => {
  if (event.target.id === 'dashboard-range-form') {
    event.preventDefault();
    const form = event.target;
    const range = readDashboardRange(form);
    let error = '';
    if (!isPlanDay(range.start) || !isPlanDay(range.end)) error = '请选择开始日期和结束日期。';
    else if (range.start > range.end) error = '开始日期不能晚于结束日期。';
    else if (range.end > today()) error = '统计日期不能晚于今天。';
    if (error) {
      dashboardSelection = { ...dashboardSelection, draft: range, error };
      showError(form, error);
      return;
    }
    dashboardSelection = { period: 'custom', range };
    render();
    return;
  }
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
    pushRegistered = false;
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
function refreshHabitCooldownClocks() {
  if (view === 'habits' && document.visibilityState === 'visible') updateHabitCooldownClocks($('#main-content'));
}
if (habitsEnabled) {
  document.addEventListener('visibilitychange', refreshHabitCooldownClocks);
  setInterval(refreshHabitCooldownClocks, 5000);
}
setInterval(() => { if (document.visibilityState === 'visible' && !sessionBusy && mode === 'account') void (authenticated ? sync() : refreshSession()); }, cloudApi ? 10000 : 3000);
setInterval(checkReminders, 5000);
render();
void initPush().then(preparePush);
void refreshSession().then(preparePush);
checkReminders();
