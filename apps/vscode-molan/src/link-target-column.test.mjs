import assert from "node:assert/strict";
import test from "node:test";
import {
  recordRecentViewColumn,
  resolveLinkTargetViewColumn,
} from "./link-target-column.mjs";

test("只有一个编辑器分组时不强制切列", () => {
  const col = resolveLinkTargetViewColumn({
    sourceColumn: 1,
    sourceUri: "file:///repo/README.md",
    targetUri: "file:///repo/src/index.ts",
    tabGroups: [{ viewColumn: 1, tabUris: ["file:///repo/README.md"] }],
    recentViewColumns: [1],
  });
  assert.equal(col, undefined);
});

test("移动到新窗口后，点击超链接跳回原窗口（即使原窗口当前为空）", () => {
  const col = resolveLinkTargetViewColumn({
    sourceColumn: 2,
    sourceUri: "file:///repo/README.md",
    targetUri: "file:///repo/src/index.ts",
    tabGroups: [
      { viewColumn: 1, tabUris: [] },
      { viewColumn: 2, tabUris: ["file:///repo/README.md"] },
    ],
    recentViewColumns: [2],
  });
  assert.equal(col, 1);
});

test("原窗口有多个分栏时，优先跳到目标文件已打开的分组", () => {
  const col = resolveLinkTargetViewColumn({
    sourceColumn: 3,
    sourceUri: "file:///repo/docs/guide.md",
    targetUri: "file:///repo/src/app.ts",
    tabGroups: [
      { viewColumn: 1, tabUris: ["file:///repo/src/main.ts"] },
      { viewColumn: 2, tabUris: ["file:///repo/src/app.ts"] },
      { viewColumn: 3, tabUris: ["file:///repo/docs/guide.md"] },
    ],
    recentViewColumns: [3, 1, 2],
  });
  assert.equal(col, 2);
});

test("目标文件未打开时，优先跳到最近活跃的原窗口分组", () => {
  const col = resolveLinkTargetViewColumn({
    sourceColumn: 3,
    sourceUri: "file:///repo/docs/guide.md",
    targetUri: "file:///repo/src/new.ts",
    tabGroups: [
      { viewColumn: 1, tabUris: ["file:///repo/src/main.ts"] },
      { viewColumn: 2, tabUris: ["file:///repo/src/app.ts"] },
      { viewColumn: 3, tabUris: ["file:///repo/docs/guide.md"] },
    ],
    recentViewColumns: [3, 2, 1],
  });
  assert.equal(col, 2);
});

test("链接指向当前 Markdown 自身时不切走当前预览", () => {
  const col = resolveLinkTargetViewColumn({
    sourceColumn: 2,
    sourceUri: "file:///repo/README.md",
    targetUri: "file:///repo/README.md",
    tabGroups: [
      { viewColumn: 1, tabUris: ["file:///repo/src/index.ts"] },
      { viewColumn: 2, tabUris: ["file:///repo/README.md"] },
    ],
    recentViewColumns: [2, 1],
  });
  assert.equal(col, undefined);
});

test("recordRecentViewColumn 去重并忽略无效列号", () => {
  let recent = [];
  recent = recordRecentViewColumn(recent, 1);
  recent = recordRecentViewColumn(recent, 2);
  recent = recordRecentViewColumn(recent, undefined);
  recent = recordRecentViewColumn(recent, -1);
  recent = recordRecentViewColumn(recent, 1);
  assert.deepEqual(recent, [1, 2]);
});
