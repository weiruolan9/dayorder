import { planEntryId, planStepEntryDate } from './plans.js?v=ce22b5b93807';
import { validateItemReminder } from './reminders.mjs?v=3299c58a074a';
import { validateSkip } from './skips.mjs?v=39709a0a41ca';

export const recordKinds = {
  task: 'tasks',
  task_entry: 'taskEntries',
  reminder: 'reminders',
  plan: 'plans',
  plan_order: 'planOrders',
  plan_entry: 'planEntries',
  note: 'notes',
  note_group: 'noteGroups',
  habit: 'habits',
  habit_entry: 'habitEntries',
  habit_cooldown: 'habitCooldowns',
  habit_review: 'habitReviews',
};

export const NOTE_BODY_LIMIT = 16000;
export const NOTE_GROUP_NAME_LIMIT = 60;
export const PLAN_ORDER_ID = 'plans';

function recordId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) && !value.includes('--');
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

function text(value, limit, invalid) {
  if (typeof value !== 'string' || value.length > limit) invalid('文字长度或格式有误。');
  return value;
}

function validateVersion(record, invalid) {
  if (!isObject(record) || !Number.isSafeInteger(record.updatedAt) || record.updatedAt < 1 || typeof record.deleted !== 'boolean') {
    invalid('记录标识或更新时间有误。');
  }
}

function validateStepRepeat(repeat, date, planEnd, invalid) {
  if (repeat === undefined || repeat === null) return undefined;
  if (!isObject(repeat)) invalid('步骤重复规则有误。');
  const { frequency, interval, endDate = '' } = repeat;
  if (!['daily', 'weekly', 'monthly'].includes(frequency) || !Number.isInteger(interval) || interval < 1 || interval > 99) {
    invalid('请选择重复单位，并填写 1–99 的间隔。');
  }
  if (!date) invalid('请填写重复步骤的首次日期。');
  if (endDate !== '' && (!calendarDate(endDate) || endDate < date || endDate > planEnd)) {
    invalid('重复结束日期须在首次日期与计划结束日期之间。');
  }
  return { frequency, interval, endDate };
}

export function validatePlan(record, invalid) {
  validateVersion(record, invalid);
  const {
    id, updatedAt, deleted, kind, startDate, endDate = '', notes = '',
    steps = [], weekdays = [], repeatEvery = 1, done = false,
  } = record;
  if (!recordId(id)) invalid('计划标识有误。');
  if (!['project', 'course'].includes(kind) || typeof done !== 'boolean') invalid('计划类型或状态有误。');
  if (!calendarDate(startDate) || (endDate === '' ? kind === 'project' : !calendarDate(endDate) || endDate < startDate)) {
    invalid('计划日期有误。');
  }
  const title = text(record.title ?? '', 160, invalid).trim();
  if (!deleted && !title) invalid('请填写计划名称。');
  const reminder = validateItemReminder(record.reminder, invalid);
  if (kind === 'course' && reminder?.date) invalid('课程提醒按上课日期重复。');
  if (!Array.isArray(steps) || steps.length > 20 || (kind === 'course' && steps.length)) invalid('计划步骤数量有误。');
  if (!Array.isArray(weekdays) || weekdays.length > 7
    || weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
    || new Set(weekdays).size !== weekdays.length
    || (kind === 'course' ? weekdays.length === 0 : weekdays.length !== 0)
    || ![1, 2].includes(repeatEvery)) invalid('课程重复安排有误。');

  const ids = new Set();
  const cleanSteps = steps.map((step) => {
    if (!isObject(step) || !recordId(step.id) || ids.has(step.id)) invalid('计划步骤标识有误。');
    ids.add(step.id);
    const stepTitle = text(step.title, 160, invalid).trim();
    if (!stepTitle) invalid('请填写步骤名称。');
    const date = step.date ?? '';
    if (date !== '' && (!calendarDate(date) || date < startDate || date > endDate)) invalid('步骤日期须在计划周期内。');
    const repeat = validateStepRepeat(step.repeat, date, endDate, invalid);
    return { id: step.id, title: stepTitle, date, ...(repeat ? { repeat } : {}) };
  });

  return {
    id, kind, title, notes: text(notes, 5000, invalid), startDate, endDate, steps: cleanSteps,
    weekdays: [...weekdays].sort((a, b) => a - b), repeatEvery, done, updatedAt, deleted,
    ...(reminder === undefined ? {} : { reminder }),
  };
}

export function validatePlanEntry(record, invalid) {
  validateVersion(record, invalid);
  const { id, planId, kind, key, done = false, notes = '', updatedAt, deleted } = record;
  const occurrenceDate = kind === 'step' ? planStepEntryDate(key) : '';
  const validKey = kind === 'step' ? recordId(occurrenceDate ? key.slice(0, -11) : key) : kind === 'session' && calendarDate(key);
  if (!recordId(planId) || !validKey || id !== planEntryId(planId, key) || typeof done !== 'boolean') invalid('完成记录格式有误。');
  const skip = validateSkip(record.skip, invalid);
  if (skip && !occurrenceDate) invalid('只有重复步骤可逐次跳过。');
  return {
    id, planId, kind, key, done, notes: text(notes, 5000, invalid), updatedAt, deleted,
    ...(skip === undefined ? {} : { skip: done ? null : skip }),
  };
}

export function validatePlanOrder(record, invalid) {
  validateVersion(record, invalid);
  const { id, planIds, updatedAt, deleted } = record;
  if (id !== PLAN_ORDER_ID || !Array.isArray(planIds)) invalid('计划顺序格式有误。');
  const ids = [...new Set(planIds)];
  if (ids.length !== planIds.length || ids.some((planId) => !recordId(planId))) invalid('计划顺序格式有误。');
  return { id, planIds: ids, updatedAt, deleted };
}

export function validateNote(record, invalid) {
  validateVersion(record, invalid);
  const { id, date, groupId = '', updatedAt, deleted } = record;
  if (!recordId(id) || (groupId !== '' && !recordId(groupId)) || !calendarDate(date)) invalid('速记日期或分组有误。');
  const title = text(record.title ?? '', 160, invalid).trim();
  const body = text(record.body ?? '', NOTE_BODY_LIMIT, invalid);
  if (!deleted && !body.trim()) invalid('请写下速记正文。');
  return { id, title: deleted ? '' : title, body: deleted ? '' : body, date, groupId, updatedAt, deleted };
}

export function validateNoteGroup(record, invalid) {
  validateVersion(record, invalid);
  const { id, updatedAt, deleted } = record;
  if (!recordId(id) || ['all', 'ungrouped'].includes(id)) invalid('速记分组标识有误。');
  const name = text(record.name ?? '', NOTE_GROUP_NAME_LIMIT, invalid).trim();
  if (!deleted && !name) invalid('请填写分组名称。');
  return { id, name, updatedAt, deleted };
}

export function syncGroups(data, invalid) {
  if (!isObject(data) || !Array.isArray(data.tasks) || !Array.isArray(data.reminders)
    || Object.values(recordKinds).some((collection) => data[collection] !== undefined && !Array.isArray(data[collection]))) invalid('同步的数据格式有误。');
  const groups = Object.entries(recordKinds).map(([kind, collection]) => [kind, data[collection] ?? []]);
  if (groups.reduce((count, [, records]) => count + records.length, 0) > 1200) invalid('单次同步的记录过多。');
  return groups;
}
