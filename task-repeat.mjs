import { isPlanDay } from './plans.js?v=92741713b582';

export const taskEntryId = (taskId, date) => `${taskId}--${date}`;

export function validateTaskRepeat(value, invalid) {
  if (value !== undefined && typeof value !== 'boolean') invalid('待办的重复设置有误。');
  return value;
}

export function validateTaskEntry(record, invalid) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) invalid('待办完成记录格式有误。');
  const { id, taskId, date, done, updatedAt, deleted } = record;
  if (typeof taskId !== 'string' || !/^[\w-]{1,80}$/.test(taskId) || !isPlanDay(date)
    || id !== taskEntryId(taskId, date) || typeof done !== 'boolean'
    || !Number.isSafeInteger(updatedAt) || updatedAt < 1 || typeof deleted !== 'boolean') invalid('待办完成记录格式有误。');
  return { id, taskId, date, done, updatedAt, deleted };
}

export function taskRepeatsOn(task, date) {
  return task.repeatDaily === true && !task.deleted && Boolean(task.date) && isPlanDay(date) && date >= task.date;
}
