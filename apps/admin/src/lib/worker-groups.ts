export function workerGroups(rows: readonly { area: string | null; trade: string | null }[], field: 'area' | 'trade') {
  const groups = new Map<string, number>();
  for (const row of rows) {
    const key = row[field]?.trim() || 'Chưa cập nhật';
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return [...groups].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'));
}
