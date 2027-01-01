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

export function planEntriesFor(plan, entries, from, to) {
  if (plan.deleted) return [];
  const course = plan.kind === 'course';
  const kind = course ? 'session' : 'step';
  const logs = logsFor(plan, entries, kind);
  // Keep completed sessions and notes available if the recurring schedule changes later.
  const recordedDates = course ? [...logs].filter(([date, log]) => (log.done || log.notes)
    && (!from || date >= from) && (!to || date <= to)).map(([date]) => date) : [];
  const template = course
    ? [...new Set([...planOccurrences(plan, from, to), ...recordedDates])].sort().map((date) => ({ id: date, date, title: plan.title }))
    : (plan.steps || []).filter(({ date }) => !date || ((!from || date >= from) && (!to || date <= to)));

  return template.map((item) => {
    const log = logs.get(item.id);
    return {
      id: planEntryId(plan.id, item.id), kind, key: item.id, title: item.title,
      date: item.date || '', done: log?.done === true, notes: log?.notes || '',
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

export function planProgress(plan, entries) {
  if (plan.kind !== 'course') {
    const steps = plan.steps || [];
    const logs = logsFor(plan, entries, 'step');
    const completed = steps.filter((step) => logs.get(step.id)?.done === true).length;
    return { completed, total: steps.length, done: plan.done === true };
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
