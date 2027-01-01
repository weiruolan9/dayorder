export const SKIP_REASON_LIMIT = 200;

export function validateSkip(value, invalid) {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'object' || Array.isArray(value)) invalid('跳过记录格式有误。');
  const reason = value.reason ?? '';
  if (typeof reason !== 'string' || reason.length > SKIP_REASON_LIMIT) invalid('跳过原因请控制在 200 字以内。');
  return { reason: reason.trim() };
}

export function isSkipped(record) {
  return Boolean(record?.skip && !record.deleted && !record.done);
}
