export interface TabGroupSnapshot {
  viewColumn: number;
  tabUris: readonly string[];
}

export function resolveLinkTargetViewColumn(input: {
  sourceColumn: number | undefined;
  sourceUri?: string;
  targetUri: string;
  tabGroups: readonly TabGroupSnapshot[];
  recentViewColumns?: readonly number[];
}): number | undefined;

export function recordRecentViewColumn(
  recent: number[],
  viewColumn: number | undefined,
  limit?: number,
): number[];
