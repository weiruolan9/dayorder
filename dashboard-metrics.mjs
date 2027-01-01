import { habitDone, habitDue, habitSchedule, habitSkipped } from './habits.mjs?v=691d590ac575';
import { isPlanDay, planActiveOn, planDate, planDaysBetween, planOccurrenceCount, planRecurringStepStats, planWeekday } from './plans.js?v=ce22b5b93807';
import { taskRepeatsOn } from './task-repeat.mjs?v=a70327bfaf57';
import { isSkipped } from './skips.mjs?v=39709a0a41ca';

const firstCalendarDay = '0000-01-01';
const rollingMonths = { month: 1, quarter: 3, year: 12 };
const emptyRate = () => ({ completed: 0, total: 0 });
const rows = (records, key) => Array.isArray(records?.[key]) ? records[key] : [];
const dayOffset = (date) => planDaysBetween(firstCalendarDay, date);
const mondayOffset = (date) => dayOffset(date) - planWeekday(date) + 1;

export function dashboardDateRange(period, today) {
  if (!isPlanDay(today)) return null;
  if (period === 'week') return { start: planDate(today, -6) || firstCalendarDay, end: today };
  const months = rollingMonths[period];
  if (!Number.isInteger(months)) return null;

  const boundary = new Date(`${today}T00:00:00Z`);
  const dayOfMonth = boundary.getUTCDate();
  boundary.setUTCDate(1);
  boundary.setUTCMonth(boundary.getUTCMonth() - months + 1, 0);
  boundary.setUTCDate(Math.min(dayOfMonth, boundary.getUTCDate()) + 1);
  const start = boundary.getUTCFullYear() < 0 ? firstCalendarDay : boundary.toISOString().slice(0, 10);
  return { start, end: today };
}

function indexEntries(entries, ownerKey, dateKey, inRange) {
  const index = new Map();
  for (const entry of entries) {
    const date = entry[dateKey];
    if (entry.deleted || !inRange(date)) continue;
    const owner = entry[ownerKey];
    if (!index.has(owner)) index.set(owner, new Map());
    index.get(owner).set(date, entry);
  }
  return index;
}

function scheduledDayCount(from, to, schedule) {
  const days = planDaysBetween(from, to) + 1;
  if (schedule.frequency !== 'weekdays') return days;
  const firstWeekday = planWeekday(from);
  const tail = schedule.days.filter((weekday) => (weekday - firstWeekday + 7) % 7 < days % 7);
  return Math.floor(days / 7) * schedule.days.length + tail.length;
}

function countFlexibleSegment(rate, affectedWeeks, from, to, target) {
  const firstWeek = mondayOffset(from);
  const lastWeek = mondayOffset(to);
  const firstPartial = planWeekday(from) !== 1;
  const lastPartial = planWeekday(to) !== 7;
  const firstFull = firstWeek + (firstPartial ? 7 : 0);
  const lastFull = lastWeek - (lastPartial ? 7 : 0);
  rate.total += Math.max(0, (lastFull - firstFull) / 7 + 1) * target;
  if (firstPartial) affectedWeeks.set(firstWeek, 0);
  if (lastPartial) affectedWeeks.set(lastWeek, 0);
}

function flexibleWeekRate(habit, entries, monday, from, to) {
  const rate = emptyRate();
  let target = 0;
  const first = Math.max(monday, dayOffset(from));
  const last = Math.min(monday + 6, dayOffset(to));
  for (let day = first; day <= last; day++) {
    const date = planDate(firstCalendarDay, day);
    const schedule = habitSchedule(habit, date);
    const entry = entries.get(date);
    if (schedule?.frequency !== 'weekly' || schedule.paused || entry?.status === 'rest') continue;
    target = schedule.target ?? 1;
    rate.total++;
    if (habitDone(entry)) rate.completed++;
  }
  rate.total = Math.min(rate.total, target);
  rate.completed = Math.min(rate.completed, rate.total);
  return rate;
}

function routineHabitRate(habit, entries, start, end) {
  const rate = emptyRate();
  const from = habit.startDate > start ? habit.startDate : start;
  const to = habit.endDate && habit.endDate < end ? habit.endDate : end;
  if (habit.mode === 'cooldown' || from > to) return rate;

  const affectedWeeks = new Map();
  const flexible = (schedule) => habit.kind === 'build' && schedule.frequency === 'weekly';
  const schedules = habit.schedules ?? [];
  // Count unchanged schedule intervals arithmetically. Only partial weeks and weeks with entries need inspection.
  schedules.forEach((schedule, index) => {
    if (schedule.paused) return;
    const first = schedule.from > from ? schedule.from : from;
    const next = schedules[index + 1]?.from;
    const last = next && next <= to ? planDate(next, -1) : to;
    if (first > last) return;
    if (flexible(schedule)) countFlexibleSegment(rate, affectedWeeks, first, last, schedule.target ?? 1);
    else rate.total += scheduledDayCount(first, last, schedule);
  });

  for (const [date, entry] of entries) {
    if (!habitDue(habit, date)) continue;
    const schedule = habitSchedule(habit, date);
    if (flexible(schedule)) {
      const monday = mondayOffset(date);
      if (!affectedWeeks.has(monday)) affectedWeeks.set(monday, schedule.target ?? 1);
    } else if (entry.status === 'rest') {
      rate.total--;
    } else if (habit.kind === 'reduce' ? entry.status === 'reduce' : habitDone(entry)) {
      rate.completed++;
    }
  }

  for (const [monday, countedTarget] of affectedWeeks) {
    const week = flexibleWeekRate(habit, entries, monday, from, to);
    rate.total += week.total - countedTarget;
    rate.completed += week.completed;
  }
  return rate;
}

function cooldownStartDate(startedAt) {
  if (!Number.isSafeInteger(startedAt) || startedAt < 1) return '';
  const date = new Date(startedAt);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
}

export function summarizeDashboard(records = {}, { start, end } = {}) {
  const habits = { ...emptyRate(), skipped: 0, cooldowns: emptyRate() };
  const tasks = { ...emptyRate(), skipped: 0 };
  const plans = { ...emptyRate(), projects: emptyRate(), courses: emptyRate(), recurringSteps: { ...emptyRate(), skipped: 0 } };
  const notes = { count: 0 };
  if (!isPlanDay(start) || !isPlanDay(end) || start > end) return { habits, tasks, plans, notes };
  const inRange = (date) => date >= start && date <= end && isPlanDay(date);

  const habitEntries = indexEntries(rows(records, 'habitEntries'), 'habitId', 'date', inRange);
  const habitIds = new Set();
  for (const habit of rows(records, 'habits')) {
    if (habit.deleted) continue;
    habitIds.add(habit.id);
    const entries = habitEntries.get(habit.id) ?? new Map();
    const rate = routineHabitRate(habit, entries, start, end);
    habits.total += rate.total;
    habits.completed += rate.completed;
    for (const entry of entries.values()) if (habitSkipped(entry)) habits.skipped++;
  }
  for (const cycle of rows(records, 'habitCooldowns')) {
    if (cycle.deleted || !habitIds.has(cycle.habitId) || !inRange(cooldownStartDate(cycle.startedAt))) continue;
    habits.cooldowns.total++;
    if (cycle.status === 'proceed' || cycle.status === 'skip') habits.cooldowns.completed++;
  }

  const taskEntries = indexEntries(rows(records, 'taskEntries'), 'taskId', 'date', inRange);
  for (const task of rows(records, 'tasks')) {
    if (task.deleted) continue;
    const oneOff = task.repeatDaily !== true && inRange(task.date);
    if (oneOff) {
      if (isSkipped(task)) tasks.skipped++;
      else {
        tasks.total++;
        if (task.done) tasks.completed++;
      }
    } else if (taskRepeatsOn(task, end)) {
      const first = task.date > start ? task.date : start;
      tasks.total += planDaysBetween(first, end) + 1;
    }
    for (const [date, entry] of taskEntries.get(task.id) ?? []) {
      if (oneOff && date === task.date) continue;
      const scheduled = taskRepeatsOn(task, date);
      if (isSkipped(entry)) {
        tasks.skipped++;
        if (scheduled) tasks.total--;
        continue;
      }
      if (!scheduled) tasks.total++;
      if (entry.done) tasks.completed++;
    }
  }

  const planEntries = rows(records, 'planEntries');
  const lessons = planEntries.filter((entry) => entry.kind === 'session');
  const courseEntries = indexEntries(lessons, 'planId', 'key', inRange);
  const stepEntries = new Map();
  for (const entry of planEntries) {
    if (entry.kind !== 'step' || entry.deleted) continue;
    if (!stepEntries.has(entry.planId)) stepEntries.set(entry.planId, []);
    stepEntries.get(entry.planId).push(entry);
  }
  for (const plan of rows(records, 'plans')) {
    if (plan.deleted) continue;
    if (plan.kind === 'course') {
      plans.courses.total += planOccurrenceCount(plan, start, end);
      for (const [date, entry] of courseEntries.get(plan.id) ?? []) {
        if ((entry.done || entry.notes) && !planActiveOn(plan, date)) plans.courses.total++;
        if (entry.done) plans.courses.completed++;
      }
    } else if (plan.kind === 'project') {
      if (inRange(plan.endDate)) {
        plans.projects.total++;
        if (plan.done) plans.projects.completed++;
      }
      const steps = planRecurringStepStats(plan, stepEntries.get(plan.id) ?? [], start, end);
      plans.recurringSteps.completed += steps.completed;
      plans.recurringSteps.total += steps.total;
      plans.recurringSteps.skipped += steps.skipped;
    }
  }
  plans.total = plans.projects.total + plans.courses.total;
  plans.completed = plans.projects.completed + plans.courses.completed;
  notes.count = rows(records, 'notes').filter((note) => !note.deleted && inRange(note.date)).length;
  return { habits, tasks, plans, notes };
}
