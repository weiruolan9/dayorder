import { isPlanDay, planDate, planWeekday } from './plans.js?v=ed249683eb05';
import { isSkipped, validateSkip } from './skips.mjs?v=39709a0a41ca';

export const habitWeekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export const habitStatuses = { standard: '标准版', minimum: '最小版', skip: '未做', rest: '休息', reduce: '已记录' };
export const HABIT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const reject = (message) => { throw new Error(message); };
const identifier = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value) && !value.includes('--');

function text(value, length, invalid) {
  if (typeof value !== 'string' || value.length > length) invalid('有文字超过长度限制。');
  return value;
}
function recordBase(record, invalid) {
  if (!record || typeof record !== 'object' || !Number.isSafeInteger(record.updatedAt) || record.updatedAt < 1 || typeof record.deleted !== 'boolean') {
    invalid('习惯记录的格式有误。');
  }
  return { id: record.id, updatedAt: record.updatedAt, deleted: record.deleted };
}

export function validateHabit(record, invalid = reject) {
  const base = recordBase(record, invalid);
  const { id, deleted } = base;
  const { kind, startDate, endDate, mode, notifyCooldown, schedules, time = '', timeZone = 'Asia/Shanghai' } = record;
  if (!identifier(id) || !['build', 'reduce'].includes(kind) || !isPlanDay(startDate)) invalid('习惯类型或开始日期有误。');
  if (endDate !== undefined && endDate !== '' && (!isPlanDay(endDate) || endDate < startDate)) invalid('结束日期不能早于开始日期。');
  if (mode !== undefined && !['routine', 'cooldown'].includes(mode)) invalid('习惯的记录方式有误。');
  if (notifyCooldown !== undefined && typeof notifyCooldown !== 'boolean') invalid('冷静期提醒设置有误。');
  const title = text(record.title ?? '', 120, invalid).trim();
  if (!deleted && !title) invalid('请输入习惯名称。');
  if (!Array.isArray(schedules) || schedules.length < 1 || schedules.length > 400) invalid('习惯安排的格式有误。');
  const clean = schedules.map((schedule, index) => {
    if (!schedule || typeof schedule !== 'object') invalid('习惯安排的格式有误。');
    const { from, frequency, days = [], target = 1, limit = 0, paused = false } = schedule;
    if (!isPlanDay(from) || (index ? from <= schedules[index - 1]?.from : from > startDate)
      || !['daily', 'weekdays', 'weekly'].includes(frequency) || typeof paused !== 'boolean') invalid('习惯安排的日期或频率有误。');
    if (!Array.isArray(days) || days.length > 7 || days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
      || new Set(days).size !== days.length || (frequency === 'weekdays' && !days.length)) invalid('请选择至少一个星期几。');
    if (!Number.isInteger(target) || target < 1 || target > 7) invalid('每周次数请填 1 到 7。');
    if (!Number.isFinite(limit) || limit < 0 || limit > 100000) invalid('每周上限请填写 0 到 100000。');
    return { from, frequency, days: frequency === 'weekdays' ? [...days].sort() : [], target, limit, paused };
  });
  if (typeof time !== 'string' || (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) invalid('请选择有效的提醒时间。');
  if (typeof timeZone !== 'string' || !/^[\w+\-/]{1,80}$/.test(timeZone)) invalid('提醒时区有误。');
  try { new Intl.DateTimeFormat('zh-CN', { timeZone }); } catch { invalid('提醒时区有误。'); }
  const details = Object.fromEntries(Object.entries({ standard: 240, minimum: 160, unit: 16, identity: 240, cue: 240,
    location: 120, context: 240, reward: 160, obstacle: 240, replacement: 240 }).map(([key, size]) => [key, text(record[key] ?? '', size, invalid).trim()]));
  const { planId = '', triggerHabitId = '' } = record;
  if ((planId && !identifier(planId)) || (triggerHabitId && (!identifier(triggerHabitId) || triggerHabitId === id))) invalid('关联的计划或习惯有误。');
  return {
    ...base, ...details, title, kind, startDate, schedules: clean, time, timeZone, planId, triggerHabitId,
    ...(endDate === undefined ? {} : { endDate }),
    ...(mode === undefined ? {} : { mode }),
    ...(notifyCooldown === undefined ? {} : { notifyCooldown }),
  };
}

export function validateHabitEntry(record, invalid = reject) {
  const base = recordBase(record, invalid);
  const { habitId, date, status, amount = 0, notes = '', noteId = '' } = record;
  if (!identifier(habitId) || !isPlanDay(date) || base.id !== habitEntryId(habitId, date) || !Object.hasOwn(habitStatuses, status)) invalid('打卡日期或状态有误。');
  if (!Number.isFinite(amount) || amount < 0 || amount > 100000) invalid('数量请填写 0 到 100000。');
  if (noteId && !identifier(noteId)) invalid('关联的速记有误。');
  const skip = status === 'rest' ? validateSkip(record.skip, invalid) : null;
  return {
    ...base, habitId, date, status, amount, notes: text(notes, 2000, invalid), noteId,
    ...(skip === undefined ? {} : { skip }),
  };
}

export function validateHabitReview(record, invalid = reject) {
  const base = recordBase(record, invalid);
  const { date, keep = '', adjust = '' } = record;
  if (!isPlanDay(date) || date !== habitWeekStart(date) || base.id !== date) invalid('周复盘的日期有误。');
  return { ...base, date, keep: text(keep, 3000, invalid), adjust: text(adjust, 3000, invalid) };
}

export function validateHabitCooldown(record, invalid = reject) {
  const base = recordBase(record, invalid);
  const { habitId, title = '', startedAt, status } = record;
  const latestStart = Date.UTC(10000, 0, 1) - HABIT_COOLDOWN_MS - 1;
  if (!identifier(base.id) || !identifier(habitId) || !Number.isSafeInteger(startedAt) || startedAt < 1
    || startedAt > latestStart || !['waiting', 'proceed', 'skip'].includes(status)) invalid('冷静期记录的格式有误。');
  if (status === 'proceed' && !base.deleted && base.updatedAt < habitCooldownDueAt(record)) invalid('冷静期结束后才能记录继续。');
  return { ...base, habitId, title: text(title, 120, invalid).trim(), startedAt, status };
}

export const habitEntryId = (habitId, date) => `${habitId}--${date}`;
export const habitWeekStart = (date) => planDate(date, 1 - planWeekday(date));
export const habitDone = (entry) => entry?.status === 'standard' || entry?.status === 'minimum';
export const habitSkipped = (entry) => entry?.status === 'rest' && isSkipped(entry);

export function habitSchedule(habit, date) {
  if (!habit || habit.deleted || date < habit.startDate || (habit.endDate && date > habit.endDate)) return null;
  return habit.schedules.findLast((schedule) => schedule.from <= date) || null;
}
export function habitCanStartCooldown(habit, date) {
  if (habit?.mode !== 'cooldown') return false;
  const schedule = habitSchedule(habit, date);
  return Boolean(schedule && !schedule.paused);
}

export function habitCooldownDueAt(cooldown) {
  return cooldown.startedAt + HABIT_COOLDOWN_MS;
}

export function habitCooldownIsReady(cooldown, now = Date.now()) {
  return cooldown.status === 'waiting' && !cooldown.deleted && now >= habitCooldownDueAt(cooldown);
}

export function habitCooldownReminder(habit, cooldown, now, graceMs) {
  if (!habit?.notifyCooldown || habit.deleted || habit.id !== cooldown.habitId || !habitCooldownIsReady(cooldown, now)) return null;
  const dueAt = habitCooldownDueAt(cooldown);
  if (now - dueAt >= graceMs) return null;
  return {
    date: new Date(dueAt).toISOString().slice(0, 10),
    reminder: {
      id: `habit-cooldown:${cooldown.id}`,
      title: habit.title,
      body: cooldown.title ? `${cooldown.title}的 24 小时冷静期已结束。` : '24 小时冷静期已结束，可以重新决定。',
      url: './#habits',
    },
  };
}

export function habitDue(habit, date) {
  if (habit?.mode === 'cooldown') return false;
  const schedule = habitSchedule(habit, date);
  return Boolean(schedule && !schedule.paused && (schedule.frequency !== 'weekdays' || schedule.days.includes(planWeekday(date))));
}
export function habitNext(habit, date, { includeToday = false } = {}) {
  if (!habit || habit.deleted || habit.mode === 'cooldown') return '';
  let candidate = planDate(date, includeToday ? 0 : 1);
  if (!candidate) return '';
  if (candidate < habit.startDate) candidate = habit.startDate;
  // Search each enabled date range without walking through distant pauses.
  for (let index = 0; index < habit.schedules.length; index++) {
    const schedule = habit.schedules[index];
    const end = habit.schedules[index + 1]?.from;
    if (schedule.paused || (end && candidate >= end)) continue;
    const first = candidate < schedule.from ? schedule.from : candidate;
    for (let offset = 0; offset < 7; offset++) {
      const next = planDate(first, offset);
      if (!next || (habit.endDate && next > habit.endDate)) return '';
      if (end && next >= end) break;
      if (habitDue(habit, next)) return next;
    }
  }
  return '';
}

export function habitWeek(habit, entries, date, asOf = date) {
  const start = habitWeekStart(date);
  const end = planDate(start, 6);
  const indexed = new Map(entries.filter((entry) => !entry.deleted && entry.habitId === habit.id && entry.date >= start && entry.date <= end)
    .map((entry) => [entry.date, entry]));
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = planDate(start, index);
    return { date: day, schedule: habitSchedule(habit, day), due: habitDue(habit, day), entry: indexed.get(day) };
  });
  const eligible = days.filter((day) => day.due && day.entry?.status !== 'rest');
  const fixed = eligible.filter(({ schedule }) => schedule.frequency !== 'weekly');
  const flexible = eligible.filter(({ schedule }) => schedule.frequency === 'weekly');
  // Retain earlier fixed opportunities and apply the last in-week flexible quota to eligible flexible days.
  const flexibleTarget = Math.min(flexible.length, flexible.at(-1)?.schedule.target ?? 0);
  const target = fixed.length + flexibleTarget;
  const full = [...indexed.values()].filter((entry) => entry.status === 'standard').length;
  const minimum = [...indexed.values()].filter((entry) => entry.status === 'minimum').length;
  const actual = full + minimum;
  const credited = fixed.filter(({ entry }) => habitDone(entry)).length
    + Math.min(flexibleTarget, flexible.filter(({ entry }) => habitDone(entry)).length);
  const amount = Math.round([...indexed.values()].reduce((total, entry) => total + (entry.status === 'reduce' ? entry.amount : 0), 0) * 100) / 100;
  const limit = days.filter(({ schedule }) => schedule && !schedule.paused).at(-1)?.schedule.limit ?? 0;
  const fixedMissed = fixed.filter(({ entry, date }) => date <= asOf && (entry?.status === 'skip' || (date < asOf && !habitDone(entry)))).length;
  const flexiblePossible = flexible.filter(({ date, entry }) => habitDone(entry) || (date >= asOf && !entry)).length;
  return { start, end, days, actual, credited, target, full, minimum, amount, limit, withinLimit: amount <= limit,
    rest: days.filter(({ entry }) => entry?.status === 'rest').length,
    missed: fixedMissed + Math.max(0, flexibleTarget - flexiblePossible),
    remaining: Math.max(0, target - credited), recorded: indexed.size, logged: [...indexed.values()].filter((entry) => entry.status === 'reduce').length };
}

export function habitNeedsReminder(habit, entries, date) {
  if (!habitDue(habit, date) || entries.some((entry) => !entry.deleted && entry.habitId === habit.id && entry.date === date)) return false;
  const schedule = habitSchedule(habit, date);
  return habit.kind === 'reduce' || schedule.frequency !== 'weekly' || habitWeek(habit, entries, date).remaining > 0;
}

export function habitRecovery(habit, entries, date) {
  if (habit.kind !== 'build' || !habitDue(habit, date)) return false;
  const schedule = habitSchedule(habit, date);
  if (schedule.frequency === 'weekly') return habitWeek(habit, entries, planDate(habitWeekStart(date), -1)).remaining > 0;
  const seen = new Map(entries.filter((entry) => !entry.deleted && entry.habitId === habit.id).map((entry) => [entry.date, entry]));
  for (let offset = 1; offset <= 7; offset++) {
    const earlier = planDate(date, -offset);
    if (!habitDue(habit, earlier) || seen.get(earlier)?.status === 'rest') continue;
    return !habitDone(seen.get(earlier));
  }
  return false;
}
