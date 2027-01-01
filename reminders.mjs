import { isPlanDay, planActiveOn } from './plans.js?v=ce22b5b93807';
import { taskRepeatsOn } from './task-repeat.mjs?v=a70327bfaf57';
import { isSkipped } from './skips.mjs?v=39709a0a41ca';

export function validateItemReminder(value, invalid) {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'object' || Array.isArray(value)) invalid('提醒设置格式有误。');
  const { time, timeZone, date = '' } = value;
  if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) invalid('请选择有效的提醒时间。');
  if (date !== '' && !isPlanDay(date)) invalid('请选择有效的提醒日期。');
  if (typeof timeZone !== 'string' || !/^[A-Za-z0-9_+\-/]{1,80}$/.test(timeZone)) invalid('提醒时区有误。');
  try { new Intl.DateTimeFormat('zh-CN', { timeZone }); }
  catch { invalid('提醒时区有误。'); }
  return { time, timeZone, date };
}

export function validateTaskReminder(value, taskDate, invalid) {
  const reminder = validateItemReminder(value, invalid);
  if (reminder && !reminder.date && !taskDate) invalid('开启提醒后，请为待办填写安排日期或提醒日期。');
  return reminder;
}

export function itemReminder(kind, record, date, occurrenceHandled = false) {
  const settings = record.reminder;
  const task = kind === 'task';
  const dailyTask = task && record.repeatDaily === true;
  const course = kind === 'plan' && record.kind === 'course';
  const handled = dailyTask ? occurrenceHandled : record.done || (task && isSkipped(record));
  if (!settings?.time || record.deleted || handled) return null;
  if (course) {
    if (occurrenceHandled || !planActiveOn(record, date)) return null;
  } else if (dailyTask) {
    if (!taskRepeatsOn(record, date) || (settings.date && date < settings.date)) return null;
  } else if (date !== (settings.date || (task ? record.date : record.endDate))) return null;
  const label = task ? '待办提醒' : course ? '上课提醒' : '计划提醒';
  return {
    id: `${kind}:${record.id}`, title: record.title, time: settings.time,
    body: `日序 · ${label} ${settings.time}`, url: task ? './#tasks' : './#plans',
  };
}
