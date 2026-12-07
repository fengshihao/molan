/**
 * 为预览里的相对链接挑选目标编辑器分组（ViewColumn）。
 * 当预览位于新窗口或侧边分栏时，优先跳回已有分组（例如原窗口），保持当前预览窗口不变。
 *
 * @param {{
 *   sourceColumn: number | undefined;
 *   sourceUri?: string;
 *   targetUri: string;
 *   tabGroups: ReadonlyArray<{ viewColumn: number; tabUris: ReadonlyArray<string> }>;
 *   recentViewColumns?: ReadonlyArray<number>;
 * }} input
 * @returns {number | undefined}
 */
export function resolveLinkTargetViewColumn(input) {
  const { sourceColumn, sourceUri, targetUri, tabGroups, recentViewColumns = [] } = input;
  if (typeof sourceColumn !== "number" || sourceColumn <= 0) return undefined;
  if (sourceUri && targetUri === sourceUri) return undefined;

  const otherGroups = tabGroups.filter(
    (group) =>
      typeof group.viewColumn === "number" &&
      group.viewColumn > 0 &&
      group.viewColumn !== sourceColumn,
  );
  if (otherGroups.length === 0) return undefined;

  const recentRank = new Map();
  recentViewColumns.forEach((col, index) => {
    if (!recentRank.has(col)) recentRank.set(col, index);
  });

  // 1. 目标文件已经在其它分组打开：直接跳到该分组（多个时取最近活跃的）
  const matchingGroups = otherGroups.filter((group) => group.tabUris.includes(targetUri));
  if (matchingGroups.length > 0) {
    matchingGroups.sort((a, b) => {
      const rankA = recentRank.has(a.viewColumn) ? recentRank.get(a.viewColumn) : Number.MAX_SAFE_INTEGER;
      const rankB = recentRank.has(b.viewColumn) ? recentRank.get(b.viewColumn) : Number.MAX_SAFE_INTEGER;
      if (rankA !== rankB) return rankA - rankB;
      return a.viewColumn - b.viewColumn;
    });
    return matchingGroups[0].viewColumn;
  }

  // 2. 其次使用最近活跃过的其它分组
  const otherSet = new Set(otherGroups.map((group) => group.viewColumn));
  for (const col of recentViewColumns) {
    if (otherSet.has(col)) return col;
  }

  // 3. 兜底：取编号最小的其它分组（主窗口第一分组即 ViewColumn.One）
  const sorted = [...otherGroups].sort((a, b) => a.viewColumn - b.viewColumn);
  return sorted[0].viewColumn;
}

/**
 * 维护最近活跃的编辑器分组列表（去重，最近的在前）。
 *
 * @param {number[]} recent
 * @param {number | undefined} viewColumn
 * @param {number} [limit]
 * @returns {number[]}
 */
export function recordRecentViewColumn(recent, viewColumn, limit = 16) {
  if (typeof viewColumn !== "number" || viewColumn <= 0) return recent;
  const next = [viewColumn, ...recent.filter((col) => col !== viewColumn)];
  return next.slice(0, limit);
}
