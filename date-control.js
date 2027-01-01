const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

export function dateControl({ name, value = '', id, min, max, label, required, readOnly, type = 'date', range, rangeLabel }) {
  const attributes = { type, name, value, id, min, max, 'aria-label': label };
  const serialized = Object.entries(attributes).filter(([, value]) => value !== undefined)
    .map(([key, value]) => ` ${key}="${escape(value)}"`).join('');
  const icon = type === 'time' ? 'clock' : 'calendar';
  return `<span class="date-control${range ? ' date-control-range' : ''}">
    ${range && rangeLabel ? `<span class="date-control-label" aria-hidden="true">${escape(rangeLabel)}</span>` : ''}
    ${range ? `<span class="date-control-caption" aria-hidden="true">${escape(range)}</span>` : ''}
    <input${serialized}${required ? ' required' : ''}${readOnly ? ' readonly' : ''}>
    <svg aria-hidden="true"><use href="#icon-${icon}"/></svg>
  </span>`;
}

export function weekPicker({ scope, value, start, end, max, label }) {
  const range = [start, end].map((date) => `${date.slice(0, 4)}年${date.slice(5, 7)}月${date.slice(8)}日`).join(' 至 ');
  const action = escape(scope);
  return `<div class="week-picker">
    ${dateControl({ id: `${scope}-jump-date`, value, max, label, range, rangeLabel: '选择日期' })}
    <div class="week-picker-actions" role="group" aria-label="按周切换">
      <button type="button" class="button button-secondary" data-action="${action}-prev"><svg aria-hidden="true"><use href="#icon-left"/></svg>上一周</button>
      <button type="button" class="button button-secondary" data-action="${action}-current">本周</button>
      <button type="button" class="button button-secondary" data-action="${action}-next"${max && end >= max ? ' disabled' : ''}>下一周<svg aria-hidden="true"><use href="#icon-right"/></svg></button>
    </div>
  </div>`;
}
