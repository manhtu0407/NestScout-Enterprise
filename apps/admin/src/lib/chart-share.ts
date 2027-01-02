export function moneyShare(first: bigint, second: bigint) {
  const total = first + second;
  if (first < BigInt(0) || second < BigInt(0) || total === BigInt(0)) return undefined;
  return Number(first * BigInt(1000000) / total) / 1000000;
}

const completedCases = new Set(['resolved', 'accepted', 'declined', 'revision_requested']);

export function supportProgress(rows: { status: string | null }[]) {
  let done = 0;
  let pending = 0;
  for (const { status } of rows) {
    if (status && completedCases.has(status)) done++;
    else if (status === 'open' || status === 'escalated' || status === 'reviewing') pending++;
  }
  const known = done + pending;
  return { done, pending, unknown: rows.length - known, share: known ? done / known : undefined };
}
