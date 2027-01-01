import { isPlanDay } from './plans.js?v=ce22b5b93807';
import { validateSkip } from './skips.mjs?v=39709a0a41ca';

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
  const skip = validateSkip(record.skip, invalid);
  return { id, taskId, date, done, updatedAt, deleted, ...(done ? { skip: null } : skip === undefined ? {} : { skip }) };
}

export function taskRepeatsOn(task, date) {
  return task.repeatDaily === true && !task.deleted && Boolean(task.date) && isPlanDay(date) && date >= task.date;
}
