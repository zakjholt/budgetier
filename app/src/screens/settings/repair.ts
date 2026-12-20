// Pure helpers for Settings › About and repair.

/** The count of everything Actual's split and transfer repair fixed. */
export function repairedCount(result: Record<string, unknown> | null | undefined): number {
  return Object.values(result ?? {}).reduce<number>((sum, v) => sum + (typeof v === 'number' && Number.isFinite(v) ? v : 0), 0);
}
