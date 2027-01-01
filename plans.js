import { isSkipped } from './skips.mjs?v=39709a0a41ca';

const DAY_MS = 86_400_000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function dayNumber(key) {
  if (typeof key !== 'string' || !DAY_PATTERN.test(key)) return NaN;
  const timestamp = Date.parse(`${key}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== key) return NaN;
  return timestamp / DAY_MS;
}

function dayKey(day) {
  const timestamp = day * DAY_MS;
  if (!Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) return '';
  return date.toISOString().slice(0, 10);
}

function weekday(day) {
  return ((day + 3) % 7 + 7) % 7 + 1;
}

export function isPlanDay(key) {
  return Number.isFinite(dayNumber(key));
}

export function planDate(key, delta = 0) {
  return Number.isInteger(delta) ? dayKey(dayNumber(key) + delta) : '';
}

export function planDaysBetween(start, end) {
  return dayNumber(end) - dayNumber(start);
}

export function planWeekday(key) {
  return weekday(dayNumber(key));
}

export function planEntryId(planId, key) {
  return `${planId}--${key}`;
}

export function planStepEntryKey(stepId, date) {
  return `${stepId}~${date}`;
}

export function planStepEntryDate(key) {
  if (typeof key !== 'string' || key.at(-11) !== '~') return '';
  const date = key.slice(-10);
  return isPlanDay(date) ? date : '';
}

function monthIndex(day) {
  const date = new Date(day * DAY_MS);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function stepSchedule(plan, step) {
  const repeat = step.repeat;
  if (!repeat || plan.kind !== 'project' || plan.deleted) return null;
  const first = dayNumber(step.date);
  const end = Math.min(dayNumber(plan.endDate), repeat.endDate ? dayNumber(repeat.endDate) : Infinity);
  if (!Number.isFinite(first) || !Number.isFinite(end) || first > end || step.date < plan.startDate
    || !Number.isInteger(repeat.interval) || repeat.interval < 1) return null;
  const byMonth = repeat.frequency === 'monthly';
  const interval = repeat.interval * (repeat.frequency === 'weekly' ? 7 : 1);
  return { first, end, byMonth, interval };
}

function stepDay({ first, byMonth, interval }, index) {
  const offset = index * interval;
  if (!byMonth) return first + offset;
  const date = new Date(first * DAY_MS);
  const anchor = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + offset + 1, 0);
  date.setUTCDate(Math.min(anchor, date.getUTCDate()));
  return date.getTime() / DAY_MS;
}

function stepIndexRange(schedule, from, to) {
  if (!schedule) return null;
  const { first, end, interval, byMonth } = schedule;
  const min = Math.max(first, from ? dayNumber(from) : first);
  const max = Math.min(end, to ? dayNumber(to) : end);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return null;
  if (!byMonth) return [Math.ceil((min - first) / interval), Math.floor((max - first) / interval)];

  const anchor = monthIndex(first);
  const lower = Math.ceil((monthIndex(min) - anchor) / interval);
  const upper = Math.floor((monthIndex(max) - anchor) / interval);
  return [lower + Number(stepDay(schedule, lower) < min), upper - Number(stepDay(schedule, upper) > max)];
}

function countStepIndices(range) {
  return range ? Math.max(0, range[1] - range[0] + 1) : 0;
}

export function planStepRepeatsOn(plan, step, date) {
  return isPlanDay(date) && planStepOccurrenceCount(plan, step, date, date) > 0;
}

export function planStepOccurrenceCount(plan, step, from, to) {
  return countStepIndices(stepIndexRange(stepSchedule(plan, step), from, to));
}

function stepDates(plan, step, from, to) {
  const schedule = stepSchedule(plan, step);
  const range = stepIndexRange(schedule, from, to);
  return Array.from({ length: countStepIndices(range) }, (_, index) => dayKey(stepDay(schedule, range[0] + index)));
}

function courseSchedule(plan) {
  const start = dayNumber(plan.startDate);
  const end = plan.endDate ? dayNumber(plan.endDate) : Infinity;
  const weekdays = [...new Set(plan.weekdays || [])]
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 7)
    .sort((a, b) => a - b);
  const monday = start - weekday(start) + 1;
  const interval = plan.repeatEvery === 2 ? 14 : 7;
  return { start, end, weekdays, monday, interval };
}

function courseMeetsOn(schedule, day) {
  return day >= schedule.start && day <= schedule.end
    && (day - schedule.monday) % schedule.interval < 7
    && schedule.weekdays.includes(weekday(day));
}

export function planOccurrences(plan, from, to) {
  if (plan.kind !== 'course' || plan.deleted) return [];
  const schedule = courseSchedule(plan);
  const min = Math.max(schedule.start, from ? dayNumber(from) : schedule.start);
  const max = Math.min(schedule.end, to ? dayNumber(to) : schedule.end);
  if (!schedule.weekdays.length || !Number.isFinite(min) || !Number.isFinite(max) || max < min) return [];

  const dates = [];
  const firstWeek = schedule.monday + Math.floor((min - schedule.monday) / schedule.interval) * schedule.interval;
  for (let week = firstWeek; week <= max; week += schedule.interval) {
    for (const weekdayNumber of schedule.weekdays) {
      const day = week + weekdayNumber - 1;
      if (day >= min && day <= max) dates.push(dayKey(day));
    }
  }
  return dates;
}

export function planActiveOn(plan, key) {
  if (!isPlanDay(key) || plan.deleted) return false;
  if (plan.kind === 'course') return courseMeetsOn(courseSchedule(plan), dayNumber(key));
  return key >= plan.startDate && key <= (plan.endDate || plan.startDate);
}

function logsFor(plan, entries, kind) {
  return new Map((entries || [])
    .filter((entry) => !entry.deleted && entry.planId === plan.id && entry.kind === kind)
    .map((entry) => [entry.key, entry]));
}

const inWindow = (date, from, to) => (!from || date >= from) && (!to || date <= to);
const meaningfulStep = (log) => Boolean(log?.done || log?.notes || isSkipped(log));
const emptyDates = new Map();

function stepLogsFor(plan, entries) {
  const logs = new Map();
  for (const entry of entries || []) {
    if (entry.deleted || entry.planId !== plan.id || entry.kind !== 'step') continue;
    const date = planStepEntryDate(entry.key);
    const stepId = date ? entry.key.slice(0, -11) : entry.key;
    if (!logs.has(stepId)) logs.set(stepId, { once: null, dates: new Map() });
    const stepLogs = logs.get(stepId);
    if (date) stepLogs.dates.set(date, entry);
    else stepLogs.once = entry;
  }
  return logs;
}

function datedStepLogs(step, logs) {
  if (!logs) return emptyDates;
  // A legacy one-off record can seed its first occurrence until that date has a record of its own.
  if (step.repeat && meaningfulStep(logs.once) && !logs.dates.has(step.date)) {
    return new Map(logs.dates).set(step.date, logs.once);
  }
  return logs.dates;
}

function hasOnceEntry(step, logs) {
  // Keep the recorded occurrence on the same date when turning a repeating step into a one-off.
  return !step.repeat && (meaningfulStep(logs?.once) || !meaningfulStep(logs?.dates.get(step.date)));
}

function projectEntriesFor(plan, entries, from, to) {
  const logsByStep = stepLogsFor(plan, entries);
  return (plan.steps || []).flatMap((step) => {
    const logs = logsByStep.get(step.id);
    const datedLogs = datedStepLogs(step, logs);
    const dates = new Set(from && to ? stepDates(plan, step, from, to) : []);
    for (const [date, log] of datedLogs) {
      if (meaningfulStep(log) && inWindow(date, from, to)) dates.add(date);
    }

    function row(key, date, log, recurring) {
      return {
        id: planEntryId(plan.id, key), kind: 'step', key, title: step.title, date,
        stepId: step.id, recurring, done: log?.done === true, notes: log?.notes || '', skip: log?.skip ?? null,
      };
    }

    const rows = [...dates].sort().map((date) => row(planStepEntryKey(step.id, date), date, datedLogs.get(date), true));
    if (hasOnceEntry(step, logs) && (!step.date || inWindow(step.date, from, to))) {
      rows.unshift(row(step.id, step.date || '', logs?.once, false));
    }
    return rows;
  });
}

export function planEntriesFor(plan, entries, from, to) {
  if (plan.deleted) return [];
  if (plan.kind !== 'course') return projectEntriesFor(plan, entries, from, to);
  const logs = logsFor(plan, entries, 'session');
  // Keep completed sessions and notes available if the recurring schedule changes later.
  const recordedDates = [...logs].filter(([date, log]) => (log.done || log.notes) && inWindow(date, from, to)).map(([date]) => date);
  const dates = [...new Set([...planOccurrences(plan, from, to), ...recordedDates])].sort();
  return dates.map((date) => {
    const log = logs.get(date);
    return {
      id: planEntryId(plan.id, date), kind: 'session', key: date, title: plan.title,
      date, done: log?.done === true, notes: log?.notes || '',
    };
  });
}

function totalSessions(schedule) {
  if (schedule.end === Infinity) return null;
  if (!Number.isFinite(schedule.start) || !Number.isFinite(schedule.end) || schedule.end < schedule.start) return 0;
  let total = 0;
  for (const weekdayNumber of schedule.weekdays) {
    const firstInWeek = schedule.monday + weekdayNumber - 1;
    const firstDate = firstInWeek + Math.ceil((schedule.start - firstInWeek) / schedule.interval) * schedule.interval;
    if (firstDate <= schedule.end) total += Math.floor((schedule.end - firstDate) / schedule.interval) + 1;
  }
  return total;
}

export function planOccurrenceCount(plan, from, to) {
  if (plan.kind !== 'course' || plan.deleted) return 0;
  const schedule = courseSchedule(plan);
  return totalSessions({
    ...schedule,
    start: Math.max(schedule.start, dayNumber(from)),
    end: Math.min(schedule.end, dayNumber(to)),
  });
}

function recurringStepStats(plan, logsByStep, from, to) {
  const stats = { completed: 0, total: 0, skipped: 0 };
  if (plan.kind !== 'project' || plan.deleted) return stats;
  for (const step of plan.steps || []) {
    stats.total += planStepOccurrenceCount(plan, step, from, to);
    for (const [date, log] of datedStepLogs(step, logsByStep.get(step.id))) {
      if (!inWindow(date, from, to) || !meaningfulStep(log)) continue;
      const scheduled = planStepRepeatsOn(plan, step, date);
      if (isSkipped(log)) {
        stats.skipped++;
        if (scheduled) stats.total--;
      } else {
        if (!scheduled) stats.total++;
        if (log.done) stats.completed++;
      }
    }
  }
  return stats;
}

export function planRecurringStepStats(plan, entries, from, to) {
  return recurringStepStats(plan, stepLogsFor(plan, entries), from, to);
}

export function planProgress(plan, entries) {
  if (plan.kind !== 'course') {
    const steps = plan.steps || [];
    const logsByStep = stepLogsFor(plan, entries);
    const repeating = recurringStepStats(plan, logsByStep);
    const oneOff = steps.filter((step) => hasOnceEntry(step, logsByStep.get(step.id)));
    const completed = oneOff.filter((step) => logsByStep.get(step.id)?.once?.done === true).length;
    const recurring = steps.some((step) => step.repeat) || repeating.total > 0 || repeating.skipped > 0;
    return {
      completed: completed + repeating.completed, total: oneOff.length + repeating.total,
      done: plan.done === true, ...(recurring ? { recurring: true } : {}),
    };
  }

  const schedule = courseSchedule(plan);
  const logs = logsFor(plan, entries, 'session');
  let completed = 0;
  let additional = 0;
  for (const [date, log] of logs) {
    if (log.done) completed += 1;
    if ((log.done || log.notes) && !courseMeetsOn(schedule, dayNumber(date))) additional += 1;
  }
  const scheduled = totalSessions(schedule);
  const total = scheduled === null ? null : scheduled + additional;
  return { completed, total, done: total > 0 && completed === total };
}
