import { dateControl } from './date-control.js?v=93a68a39835a';

const periods = [
  ['week', '近7天'], ['month', '近1个月'], ['quarter', '近3个月'], ['year', '近1年'],
];
const numberFormat = new Intl.NumberFormat('zh-CN');
const percentFormat = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

function formatDate(date) {
  return `<time datetime="${escape(date)}">${escape(date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日'))}</time>`;
}

function counts({ completed, total }) {
  return `${numberFormat.format(completed)} / ${numberFormat.format(total)}`;
}

function rate({ completed, total }) {
  const fraction = completed / total;
  if (fraction > 0 && fraction < 0.001) return '&lt;0.1%';
  if (fraction > 0.999 && fraction < 1) return '&gt;99.9%';
  return percentFormat.format(fraction);
}

function cardTitle(title, icon) {
  return `<h2 class="dashboard-card-title"><span aria-hidden="true"><svg><use href="#icon-${icon}"/></svg></span>${title}</h2>`;
}

function completionCard(title, icon, metric, description, breakdown = '', emptyText = metric.skipped ? '区间内无应完成项' : '区间内暂无安排') {
  const { completed, total } = metric;
  return `<article class="dashboard-card" data-metric="${icon}">
    ${cardTitle(title, icon)}
    <div class="dashboard-result">
      <strong class="dashboard-value"${total ? '' : ' aria-label="暂无统计数据"'}>${total ? rate(metric) : '—'}</strong>
      <span class="dashboard-count">${total ? `已完成 ${counts(metric)}` : emptyText}</span>
    </div>
    ${total ? `<progress class="dashboard-progress" aria-hidden="true" value="${completed}" max="${total}"></progress>` : ''}
    ${breakdown}
    <p class="dashboard-rule">${description}</p>
  </article>`;
}

function skippedCount(metric, unit) {
  const skipped = metric.skipped ?? 0;
  return `<p class="dashboard-breakdown${skipped ? ' dashboard-skips' : ''}">已跳过 ${numberFormat.format(skipped)} ${unit}</p>`;
}

export function renderDashboard({ range, period, today, metrics, error = '', draft = range }) {
  const { start, end } = range;
  const { habits, tasks, plans, notes } = metrics;
  const cooldowns = habits.cooldowns.total ? `<p class="dashboard-breakdown">冷静期已处理 ${counts(habits.cooldowns)} 次</p>` : '';
  const planParts = [['长期计划', plans.projects], ['课次', plans.courses]]
    .filter(([, metric]) => metric.total)
    .map(([label, metric]) => `<span>${label} ${counts(metric)}</span>`).join('');
  const planBreakdown = planParts ? `<p class="dashboard-breakdown">${planParts}</p>` : '';
  const steps = plans.recurringSteps;
  const stepCounts = steps?.total ? `<span>重复步骤已完成 ${counts(steps)} 次</span>` : '';
  const stepSkips = steps?.skipped ? `<span>${stepCounts ? '' : '重复步骤'}已跳过 ${numberFormat.format(steps.skipped)} 次</span>` : '';
  const stepBreakdown = stepCounts || stepSkips ? `<p class="dashboard-breakdown">${stepCounts}${stepSkips}</p>` : '';

  return `<div class="dashboard">
    <section class="dashboard-range" aria-labelledby="dashboard-range-heading">
      <div class="dashboard-range-heading">
        <h2 id="dashboard-range-heading">统计范围</h2>
        <p id="dashboard-applied-range" class="dashboard-applied-range">${formatDate(start)}${start === end ? '' : `<span>至</span>${formatDate(end)}`}</p>
      </div>
      <div class="dashboard-presets" role="group" aria-label="快捷统计范围">
        ${periods.map(([key, title]) => `<button type="button" class="filter-chip" data-action="dashboard-range" data-period="${key}" aria-pressed="${key === period}">${title}</button>`).join('')}
      </div>
      <form id="dashboard-range-form" class="dashboard-range-form">
        <label class="form-field dashboard-date-field"><span>开始日期</span>
          ${dateControl({ name: 'start', value: draft.start, max: today, required: true })}
        </label>
        <label class="form-field dashboard-date-field"><span>结束日期</span>
          ${dateControl({ name: 'end', value: draft.end, max: today, required: true })}
        </label>
        <button type="submit" class="button button-primary dashboard-apply">应用日期</button>
        <p id="dashboard-range-error" class="form-error" role="alert"${error ? '' : ' hidden'}>${escape(error)}</p>
      </form>
    </section>
    <section class="dashboard-metrics" aria-label="完成率与速记数量">
      ${completionCard('习惯完成率', 'habits', habits, '按应打卡次数计算，最小版也算完成。减少型以记录用量为完成。', skippedCount(habits, '次') + cooldowns)}
      ${completionCard('待办完成率', 'tasks', tasks, '按安排日期计算，重复待办每天算一项。', skippedCount(tasks, '项'))}
      ${completionCard('计划完成率', 'plans', plans, '长期计划按结束日计算，课程按每次上课日期计算。', planBreakdown + stepBreakdown, '区间内无到期计划或课次')}
      <article class="dashboard-card" data-metric="notes">
        ${cardTitle('速记数量', 'notes')}
        <div class="dashboard-result"><strong class="dashboard-value">${numberFormat.format(notes.count)}</strong><span class="dashboard-count">条</span></div>
        <p class="dashboard-rule">按速记填写的日期统计。</p>
      </article>
    </section>
  </div>`;
}
