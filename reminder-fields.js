import { dateControl } from './date-control.js?v=64ecfdcd6719';

const reminderHints = {
  task: '提醒日期留空时，使用待办的安排日期。',
  'task-repeat': '提醒开始日留空时，从待办开始日每天提醒。',
  project: '提醒日期留空时，使用计划的结束日期。',
  course: '按课程安排，在每次上课当天提醒。',
  habit: '按习惯频率提醒，已记录或暂停时跳过。',
};
const hasReminderDate = (kind) => ['task', 'task-repeat', 'project'].includes(kind);
const reminderDateLabel = (kind) => kind === 'task-repeat' ? '提醒开始日（可选）' : '提醒日期（可选）';

export function renderReminderFields(kind, reminder) {
  const enabled = Boolean(reminder?.time);
  const showDate = hasReminderDate(kind);
  return `<div class="reminder-fields" data-reminder-fields="${kind}">
    <label class="plan-entry-checkbox"><input type="checkbox" name="reminder-enabled" ${enabled ? 'checked' : ''}>定时提醒</label>
    <fieldset class="reminder-options" ${enabled ? '' : 'hidden disabled'}>
      <label class="form-field"><span>提醒时间</span>${dateControl({ name: 'reminder-time', type: 'time', value: reminder?.time || '09:00', required: true })}</label>
      ${kind === 'habit' ? '' : `<label class="form-field" data-reminder-date ${showDate ? '' : 'hidden'}><span data-reminder-date-label>${reminderDateLabel(kind)}</span>${dateControl({ name: 'reminder-date', value: reminder?.date || '' })}</label>`}
      <p class="form-help" data-reminder-hint>${reminderHints[kind]}</p>
    </fieldset>
  </div>`;
}

export function updateReminderFields(form, kind) {
  const fields = form.querySelector('[data-reminder-fields]');
  if (!fields) return;
  if (kind) fields.dataset.reminderFields = kind;
  const enabled = form.elements['reminder-enabled'].checked;
  const options = fields.querySelector('fieldset');
  options.hidden = options.disabled = !enabled;
  const dateField = fields.querySelector('[data-reminder-date]');
  if (dateField) {
    const currentKind = fields.dataset.reminderFields;
    const showDate = hasReminderDate(currentKind);
    dateField.hidden = form.elements['reminder-date'].disabled = !showDate;
    dateField.querySelector('[data-reminder-date-label]').textContent = reminderDateLabel(currentKind);
  }
  fields.querySelector('[data-reminder-hint]').textContent = reminderHints[fields.dataset.reminderFields];
}

export function readReminderFields(formData, timeZone) {
  if (!formData.has('reminder-enabled')) return null;
  return { time: formData.get('reminder-time'), timeZone, date: formData.get('reminder-date') || '' };
}
