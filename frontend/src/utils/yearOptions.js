// Single source for year dropdowns across the portal.
// Range: FIRST_YEAR .. (current year + 1), so next year's leaves are always selectable.
const FIRST_YEAR = 2024;

export function getYearOptions({ descending = false, extra = [] } = {}) {
  const last = new Date().getFullYear() + 1;
  const set = new Set(extra.map(Number).filter(Boolean));
  for (let y = FIRST_YEAR; y <= last; y++) set.add(y);
  const years = [...set].sort((a, b) => a - b);
  return descending ? years.reverse() : years;
}

// Years an employee can view balance / apply for: the current year, plus next
// year only during December (year-end planning).
export function getApplyYearOptions(today = new Date()) {
  const y = today.getFullYear();
  return today.getMonth() === 11 ? [y, y + 1] : [y];
}
