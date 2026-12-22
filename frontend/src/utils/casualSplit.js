// Casual leave = own yearly quota (used first) + carried-forward pool.
// Backend stores casual_total = own + pool, casual_used = all casual used.
export function casualSplit(balance, usedOverride) {
  const pool = Number(balance?.casual_carried_forward || 0);
  const total = Number(balance?.casual_total || 0);
  const used = Number(usedOverride ?? balance?.casual_used ?? 0);
  const ownTotal = Math.max(0, total - pool);
  const ownUsed = Math.min(used, ownTotal);
  const carriedUsed = Math.min(pool, Math.max(0, used - ownTotal));
  return { ownTotal, ownUsed, carriedTotal: pool, carriedUsed };
}
