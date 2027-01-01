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
