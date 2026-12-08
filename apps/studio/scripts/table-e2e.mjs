#!/usr/bin/env node
/**
 * 表格插入尺寸与增删行列的真实编辑器自测。
 * 用法：在仓库根目录
 *   ./molan e2e
 *   node apps/studio/scripts/table-e2e.mjs
 */
import { spawn } from "node:child_process";
import { writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { ensureBrowser } from "./e2e-chrome.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(root, "..", "..");
const port = Number(process.env.MOLAN_E2E_PORT || 5511);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const ping = () => {
      http.get(url, (res) => {
        res.resume();
        resolve();
      }).on("error", () => {
        if (Date.now() - start > timeoutMs) reject(new Error(`服务未就绪: ${url}`));
        else setTimeout(ping, 150);
      });
    };
    ping();
  });
}

function tableShape(md) {
  const lines = String(md || "").split(/\r?\n/).filter((line) => line.includes("|"));
  if (!lines.length) return { rows: 0, cols: 0 };
  const isSep = (line) => /^\s*\|?(?:\s*:?-{1,}:?\s*\|)+\s*$/.test(line);
  const body = lines.filter((line) => !isSep(line));
  const parts = lines[0].trim().split("|");
  if (parts[0] === "") parts.shift();
  if (parts[parts.length - 1] === "") parts.pop();
  return { rows: body.length, cols: parts.length };
}

const harness = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>table e2e</title>
  <link rel="stylesheet" href="./vendor/vditor/dist/index.css" />
  <link rel="stylesheet" href="./molan.css" />
  <style>
    html, body { height: 100%; margin: 0; }
    .editor-wrap { height: 100%; display: flex; flex-direction: column; }
    #vditor { flex: 1; min-height: 0; }
  </style>
</head>
<body>
  <div class="editor-wrap visible">
    <div id="vditor"></div>
  </div>
  <div class="toast" id="toast"></div>
  <script src="./vendor/vditor/dist/method.min.js"></script>
  <script src="./molan-i18n.js"></script>
  <script src="./molan-editor.js"></script>
  <script>
    window.MolanEditor.create({
      elementId: "vditor",
      defaultPreview: false,
      lang: "zh_CN",
      placeholder: "table e2e",
    }).then((api) => {
      window.__molan = api;
      return api.setValue(["# 表格自测", "", "点这里插入表格。", ""].join("\\n"), true);
    }).then(async () => {
      for (let i = 0; i < 120; i++) {
        if (document.querySelector(".vditor-toolbar [data-type='table']")) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      document.documentElement.dataset.ready = "1";
    }).catch((err) => {
      document.documentElement.dataset.ready = "error";
      document.documentElement.dataset.error = String(err && err.message || err);
    });
  </script>
</body>
</html>
`;

async function main() {
  const { puppeteer, executablePath: chrome } = ensureBrowser(repoRoot);

  const harnessPath = join(root, ".table-e2e.html");
  writeFileSync(harnessPath, harness);

  const server = spawn(process.execPath, [join(root, "serve.mjs")], {
    env: { ...process.env, MOLAN_ROOT: root, MOLAN_SERVE_PORT: String(port) },
    stdio: "inherit",
  });
  const stop = () => {
    try { server.kill("SIGTERM"); } catch { /* ignore */ }
    try { unlinkSync(harnessPath); } catch { /* ignore */ }
  };
  process.on("exit", stop);
  process.on("SIGINT", () => { stop(); process.exit(1); });

  await waitForServer(`http://127.0.0.1:${port}/.table-e2e.html`);

  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: "new",
    defaultViewport: { width: 1280, height: 800 },
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage();
  const failures = [];
  const shotDir = join(root, ".table-e2e-shots");
  mkdirSync(shotDir, { recursive: true });

  async function shot(name) {
    await page.screenshot({ path: join(shotDir, `${name}.png`), type: "png" });
  }

  function assert(cond, message) {
    if (!cond) failures.push(message);
    console.log(cond ? `ok  ${message}` : `FAIL ${message}`);
  }

  try {
    await page.goto(`http://127.0.0.1:${port}/.table-e2e.html`, {
      waitUntil: "networkidle2",
      timeout: 60000,
    });
    await page.waitForFunction(() => document.documentElement.dataset.ready === "1", { timeout: 30000 });
    await page.waitForSelector(".vditor-toolbar [data-type='table']", { timeout: 20000 });
    await sleep(400);

    // #21 长表：单元格持焦时滚轮应能滚到末行（放在其它表格用例之前，避免状态干扰）
    {
      const tallMd = [
        "| H | H |",
        "| --- | --- |",
        ...Array.from({ length: 55 }, (_, i) => `| R${i} | x |`),
      ].join("\n");
      await page.evaluate((md) => window.__molan.setValue(md, true), tallMd);
      await sleep(400);
      await page.click(".vditor-ir table td, .vditor-ir table th");
      await sleep(120);
      const scrollCheck = await page.evaluate(() => {
        const table = document.querySelector(".vditor-ir table");
        const scroller = document.querySelector(".vditor-ir");
        if (!table || !scroller) return { bound: false, max: 0, scrollTop: 0, lastVisible: false };
        for (let i = 0; i < 28; i += 1) {
          table.dispatchEvent(new WheelEvent("wheel", { deltaY: 500, bubbles: true, cancelable: true }));
        }
        const last = document.querySelector(".vditor-ir table tr:last-child td");
        const box = scroller.getBoundingClientRect();
        const cell = last?.getBoundingClientRect();
        return {
          bound: document.getElementById("vditor")?.dataset?.molanTableControls === "1",
          max: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
          scrollTop: scroller.scrollTop,
          lastVisible: cell ? cell.top < box.bottom - 4 && cell.bottom > box.top + 4 : false,
        };
      });
      assert(scrollCheck.bound, "表格控件已绑定");
      assert(scrollCheck.max > 100, `长表应超出视口（maxScroll=${scrollCheck.max}）`);
      assert(scrollCheck.scrollTop > 80, `长表滚轮应产生纵向滚动（scrollTop=${scrollCheck.scrollTop}）`);
      assert(scrollCheck.lastVisible, "长表滚轮应能把最后一行滚进视口");
      await page.evaluate(() => window.__molan.setValue(["# 表格自测", "", "点这里插入表格。", ""].join("\n"), true));
      await sleep(300);
    }

    const tablesBefore = await page.evaluate(() => document.querySelectorAll(".vditor-ir table").length);
    assert(tablesBefore === 0, "打开编辑器时还没有表格");

    await page.evaluate(() => {
      const btn = document.querySelector(".vditor-toolbar [data-type='table']");
      if (!btn) throw new Error("table toolbar button missing");
      btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await page.waitForSelector("#molanTablePicker:not([hidden])", { timeout: 5000 });
    await shot("01-picker");
    const tablesAfterClick = await page.evaluate(() => document.querySelectorAll(".vditor-ir table").length);
    assert(tablesAfterClick === 0, "点表格按钮只弹出尺寸网格，不立刻插入 3×3");
    const hasCol1 = await page.evaluate(() => (window.__molan.getValue() || "").includes("col1"));
    assert(!hasCol1, "未插入 Vditor 默认 col1 表头");

    await page.click('#molanTablePicker [data-col="4"][data-row="2"]');
    await page.waitForFunction(() => document.querySelectorAll(".vditor-ir table").length === 1, { timeout: 8000 });
    await sleep(300);
    await shot("02-inserted-2x4");

    const inserted = await page.evaluate(() => {
      const table = document.querySelector(".vditor-ir table");
      return {
        rows: table?.rows.length || 0,
        cols: table?.rows[0]?.cells.length || 0,
        md: window.__molan.getValue(),
      };
    });
    assert(inserted.rows === 2 && inserted.cols === 4, `插入 4 列 × 2 行，实际 ${inserted.cols}×${inserted.rows}`);
    const shape = tableShape(inserted.md);
    assert(shape.rows === 2 && shape.cols === 4, `Markdown 为 4 列 × 2 行，实际 ${shape.cols}×${shape.rows}`);

    await page.click(".vditor-ir table td, .vditor-ir table th");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    await shot("03-toolbar");

    await page.click('#molanTableToolbar [data-molan-table="insertRowBelow"]');
    await sleep(250);
    const afterRow = await page.evaluate(() => {
      const table = document.querySelector(".vditor-ir table");
      return { rows: table?.rows.length || 0, cols: table?.rows[0]?.cells.length || 0, md: window.__molan.getValue() };
    });
    assert(afterRow.rows === 3 && afterRow.cols === 4, `下方插行后应为 4×3，实际 ${afterRow.cols}×${afterRow.rows}`);
    assert(tableShape(afterRow.md).rows === 3, "getValue 含新增行");

    await page.click(".vditor-ir table td");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    await page.click('#molanTableToolbar [data-molan-table="insertColRight"]');
    await sleep(250);
    const afterCol = await page.evaluate(() => {
      const table = document.querySelector(".vditor-ir table");
      return { rows: table?.rows.length || 0, cols: table?.rows[0]?.cells.length || 0, md: window.__molan.getValue() };
    });
    assert(afterCol.rows === 3 && afterCol.cols === 5, `右侧插列后应为 5×3，实际 ${afterCol.cols}×${afterCol.rows}`);
    assert(tableShape(afterCol.md).cols === 5, "getValue 含新增列");

    await page.click(".vditor-ir table tbody td, .vditor-ir table td");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    await page.click('#molanTableToolbar [data-molan-table="deleteRow"]');
    await sleep(250);
    const afterDelRow = await page.evaluate(() => {
      const table = document.querySelector(".vditor-ir table");
      return { rows: table?.rows.length || 0, cols: table?.rows[0]?.cells.length || 0, md: window.__molan.getValue() };
    });
    assert(afterDelRow.rows === 2 && afterDelRow.cols === 5, `删行后应为 5×2，实际 ${afterDelRow.cols}×${afterDelRow.rows}`);
    assert(tableShape(afterDelRow.md).rows === 2, "getValue 已去掉一行");

    await page.click(".vditor-ir table td, .vditor-ir table th");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    await page.click('#molanTableToolbar [data-molan-table="deleteColumn"]');
    await sleep(250);
    const afterDelCol = await page.evaluate(() => {
      const table = document.querySelector(".vditor-ir table");
      return { rows: table?.rows.length || 0, cols: table?.rows[0]?.cells.length || 0, md: window.__molan.getValue() };
    });
    assert(afterDelCol.rows === 2 && afterDelCol.cols === 4, `删列后应为 4×2，实际 ${afterDelCol.cols}×${afterDelCol.rows}`);
    assert(tableShape(afterDelCol.md).cols === 4, "getValue 已去掉一列");
    await shot("04-after-edits");

    await page.click(".vditor-ir table tbody td, .vditor-ir table td");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    await page.click('#molanTableToolbar [data-molan-table="insertRowAbove"]');
    await sleep(250);
    const afterRowAbove = await page.evaluate(() => {
      const table = document.querySelector(".vditor-ir table");
      return { rows: table?.rows.length || 0, cols: table?.rows[0]?.cells.length || 0, md: window.__molan.getValue() };
    });
    assert(afterRowAbove.rows === 3 && afterRowAbove.cols === 4, `上方插行后应为 4×3，实际 ${afterRowAbove.cols}×${afterRowAbove.rows}`);
    assert(tableShape(afterRowAbove.md).rows === 3, "getValue 含上方新增行");

    await page.click(".vditor-ir table td, .vditor-ir table th");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    await page.click('#molanTableToolbar [data-molan-table="insertColLeft"]');
    await sleep(250);
    const afterColLeft = await page.evaluate(() => {
      const table = document.querySelector(".vditor-ir table");
      return { rows: table?.rows.length || 0, cols: table?.rows[0]?.cells.length || 0, md: window.__molan.getValue() };
    });
    assert(afterColLeft.rows === 3 && afterColLeft.cols === 5, `左侧插列后应为 5×3，实际 ${afterColLeft.cols}×${afterColLeft.rows}`);
    assert(tableShape(afterColLeft.md).cols === 5, "getValue 含左侧新增列");

    await page.click(".vditor-ir table th");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    const headerDeleteDisabled = await page.evaluate(() => {
      const btn = document.querySelector('#molanTableToolbar [data-molan-table="deleteRow"]');
      return !!(btn && (btn.disabled || btn.classList.contains("is-disabled")));
    });
    assert(headerDeleteDisabled, "表头行禁用删除");

    // #1 回归：表格贴顶时工具栏应浮在表格上方，而不是盖住第一行
    await page.evaluate(() => {
      window.__molan.setValue(
        "| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n" + "下方内容段落。\n\n".repeat(30),
        true,
      );
    });
    await sleep(300);
    await page.evaluate(() => {
      const scroller = document.querySelector(".vditor-ir");
      if (scroller) scroller.scrollTop = 0;
    });
    await sleep(150);
    await page.click(".vditor-ir table th");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    await sleep(200);
    await shot("05-pinned-toolbar");
    const pinnedToolbar = await page.evaluate(() => {
      const bar = document.getElementById("molanTableToolbar");
      const table = document.querySelector(".vditor-ir table");
      if (!bar || !table) return { ok: false };
      const barRect = bar.getBoundingClientRect();
      const tableRect = table.getBoundingClientRect();
      return { ok: true, barBottom: barRect.bottom, tableTop: tableRect.top };
    });
    assert(pinnedToolbar.ok, "贴顶表格的工具栏与表格存在");
    assert(
      pinnedToolbar.barBottom <= pinnedToolbar.tableTop + 4,
      `表格贴顶时工具栏不盖住第一行（重叠 ${Math.round(pinnedToolbar.barBottom - pinnedToolbar.tableTop)}px）`,
    );

    // #1 回归：表格顶出视口上方时，选中单元格应向上滚动露出空间，工具栏整体位于表格上方
    await page.evaluate(() => {
      window.__molan.setValue(
        "# 标题在上\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n" + "下方内容段落。\n\n".repeat(30),
        true,
      );
    });
    await sleep(300);
    await page.evaluate(() => {
      const scroller = document.querySelector(".vditor-ir pre.vditor-reset")
        || document.querySelector(".vditor-ir");
      const table = document.querySelector(".vditor-ir table");
      if (!scroller || !table) return;
      scroller.scrollTop = 0;
      const delta = table.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 10;
      if (delta > 0) scroller.scrollTop += delta;
    });
    await sleep(150);
    await page.click(".vditor-ir table th");
    await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
    await sleep(200);
    await shot("06-scrolled-toolbar");
    const scrolledToolbar = await page.evaluate(() => {
      const bar = document.getElementById("molanTableToolbar");
      const table = document.querySelector(".vditor-ir table");
      if (!bar || !table) return { ok: false };
      const barRect = bar.getBoundingClientRect();
      const tableRect = table.getBoundingClientRect();
      return { ok: true, barBottom: barRect.bottom, tableTop: tableRect.top };
    });
    assert(scrolledToolbar.ok, "顶出视口的表格与工具栏存在");
    assert(
      scrolledToolbar.barBottom <= scrolledToolbar.tableTop,
      `滚动后工具栏整体在表格上方（barBottom=${Math.round(scrolledToolbar.barBottom)} tableTop=${Math.round(scrolledToolbar.tableTop)}）`,
    );

    // #26 长表里编辑靠下的格子：浮条跟着这一行，不把视口拽走，滚轮仍可上下滚
    {
      const tallMd = [
        "| H | H |",
        "| --- | --- |",
        ...Array.from({ length: 40 }, (_, i) => `| R${i} | x |`),
        "",
        ...Array.from({ length: 6 }, () => "表后段落。"),
      ].join("\n");
      await page.evaluate((md) => window.__molan.setValue(md, true), tallMd);
      await sleep(400);
      const before = await page.evaluate(() => {
        const scroller = document.querySelector(".vditor-ir");
        const cell = document.querySelectorAll(".vditor-ir table td")[18];
        if (!scroller || !cell) return null;
        const box = scroller.getBoundingClientRect();
        const rect = cell.getBoundingClientRect();
        scroller.scrollTop += rect.top - box.top - box.height * 0.45;
        return scroller.scrollTop;
      });
      await sleep(80);
      await page.evaluate(() => {
        const cell = document.querySelectorAll(".vditor-ir table td")[18];
        const range = document.createRange();
        range.selectNodeContents(cell);
        range.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });
      await page.waitForSelector("#molanTableToolbar:not([hidden])", { timeout: 5000 });
      await sleep(80);
      const placed = await page.evaluate(() => {
        const scroller = document.querySelector(".vditor-ir");
        const bar = document.getElementById("molanTableToolbar");
        const cell = document.querySelectorAll(".vditor-ir table td")[18];
        const box = scroller.getBoundingClientRect();
        const cellRect = cell.getBoundingClientRect();
        const barRect = bar.getBoundingClientRect();
        return {
          scrollTop: scroller.scrollTop,
          max: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
          barHidden: bar.hidden,
          barBottom: barRect.bottom,
          cellTop: cellRect.top,
          cellVisible: cellRect.bottom > box.top + 4 && cellRect.top < box.bottom - 4,
        };
      });
      assert(before > 80, `靠下单元格已滚进视口中部（scrollTop=${before}）`);
      assert(!placed.barHidden, "编辑靠下单元格时工具条出现");
      assert(
        Math.abs(placed.scrollTop - before) < 80,
        `工具条不应把视口拽走（before=${Math.round(before)} after=${Math.round(placed.scrollTop)}）`,
      );
      assert(placed.cellVisible, "正在编辑的单元格仍在视口内");
      assert(
        placed.cellTop > 80,
        `正在编辑的格子不应被挤到贴顶或屏幕外（cellTop=${Math.round(placed.cellTop)}）`,
      );
      const wheeled = await page.evaluate(async () => {
        const scroller = document.querySelector(".vditor-ir");
        const bar = document.getElementById("molanTableToolbar");
        const table = document.querySelector(".vditor-ir table");
        const start = scroller.scrollTop;
        bar.dispatchEvent(new WheelEvent("wheel", { deltaY: 280, bubbles: true, cancelable: true }));
        const afterBar = scroller.scrollTop;
        table.dispatchEvent(new WheelEvent("wheel", { deltaY: 280, bubbles: true, cancelable: true }));
        const afterTable = scroller.scrollTop;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        table.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true, cancelable: true }));
        return {
          start,
          afterBar,
          afterTable,
          afterUp: scroller.scrollTop,
          settled: scroller.scrollTop,
        };
      });
      assert(
        wheeled.afterBar > wheeled.start + 40,
        `滚轮在工具条上应能向下滚（${Math.round(wheeled.start)} → ${Math.round(wheeled.afterBar)}）`,
      );
      assert(
        wheeled.afterTable > wheeled.afterBar + 40,
        `滚轮在表格上应能继续向下滚（${Math.round(wheeled.afterBar)} → ${Math.round(wheeled.afterTable)}）`,
      );
      assert(
        wheeled.afterUp < wheeled.afterTable - 40,
        `滚轮应能向上滚回（${Math.round(wheeled.afterTable)} → ${Math.round(wheeled.afterUp)}）`,
      );
    }

    // #27 回归：编辑单元格时冻结列宽，文字增减不再让整张表跟着重排
    {
      const wideMd = [
        "编辑表格时列宽保持稳定。",
        "",
        "| 编号 | 名称 | 说明文档 | 备注信息 | 负责人 | 状态 | 更新时间 | 链接地址 |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
        "| P-001 | 墨览 Markdown 阅读器 | 打开即阅读，要点再编辑，支持表格、公式、图表和导出。 | 首屏优先 | fengshihao | 进行中 | 2026-12-08 | https://github.com/fengshihao/molan |",
        "| P-002 | 表格自适应列宽 | 根据每一列最长的英文单词、代码片段和中文字数分配宽度。 | 宽表使用固定布局 | contributor | 待验证 | 2026-12-08 | https://github.com/fengshihao/molan |",
      ].join("\n");
      const layout = () => page.evaluate(() => {
        const table = document.querySelector(".vditor-ir table");
        return {
          editing: table.classList.contains("molan-table--editing"),
          wide: table.classList.contains("molan-table--wide"),
          width: table.getBoundingClientRect().width,
          columns: Array.from(table.rows[0]?.cells || []).map((cell) => Math.round(cell.getBoundingClientRect().width)),
        };
      });

      await page.evaluate((md) => window.__molan.setValue(md, true), wideMd);
      await sleep(500);
      const wideBefore = await layout();
      assert(wideBefore.wide, "宽表已启用自适应列宽");

      await page.click(".vditor-ir table td");
      await sleep(80);
      const frozen = await layout();
      assert(frozen.editing, "进入单元格后冻结表格列宽");
      assert(
        Math.abs(frozen.width - wideBefore.width) < 2,
        `冻结时表格宽度不变（${Math.round(wideBefore.width)} → ${Math.round(frozen.width)}）`,
      );

      await page.keyboard.type("连续输入内容");
      const typed = await layout();
      assert(typed.editing, "输入后立即恢复冻结布局，不出现无样式中间态");
      assert(
        Math.abs(typed.width - frozen.width) < 2,
        `输入过程中表格宽度不变（${Math.round(frozen.width)} → ${Math.round(typed.width)}）`,
      );
      assert(
        typed.columns.every((width, index) => Math.abs(width - frozen.columns[index]) < 2),
        `输入过程中列宽不变（${frozen.columns.join("/")} → ${typed.columns.join("/")}）`,
      );

      await page.keyboard.press("Backspace");
      const deleted = await layout();
      assert(deleted.editing, "删除字符后仍保持冻结布局");
      assert(
        Math.abs(deleted.width - frozen.width) < 2
          && deleted.columns.every((width, index) => Math.abs(width - frozen.columns[index]) < 2),
        "删除字符时表格宽度与列宽不变",
      );

      const valueWhileEditing = await page.evaluate(() => window.__molan.getValue());
      assert(valueWhileEditing.includes("连续输入内"), "编辑中 getValue 仍能读到新内容");
      const afterValue = await layout();
      assert(
        afterValue.editing && Math.abs(afterValue.width - frozen.width) < 2,
        "getValue 不再清掉表格布局",
      );

      await page.click(".vditor-ir p");
      await sleep(350);
      const released = await layout();
      assert(!released.editing, "离开单元格后解除列宽冻结");

      const narrowMd = [
        "表格编辑稳定性。",
        "",
        "| A | B |",
        "| --- | --- |",
        "| 1 | 2 |",
      ].join("\n");
      await page.evaluate((md) => window.__molan.setValue(md, true), narrowMd);
      await sleep(500);
      await page.click(".vditor-ir table td");
      await sleep(80);
      const narrowFrozen = await layout();
      await page.keyboard.type("这一格输入比较长的内容让表格需要重新计算列宽");
      const narrowTyped = await layout();
      assert(narrowTyped.editing, "窄表编辑时同样冻结列宽");
      assert(
        Math.abs(narrowTyped.width - narrowFrozen.width) < 2,
        `窄表输入过程中宽度不变（${Math.round(narrowFrozen.width)} → ${Math.round(narrowTyped.width)}）`,
      );
      await page.click(".vditor-ir p");
      await sleep(350);
      const narrowReleased = await layout();
      assert(!narrowReleased.editing, "窄表离开单元格后解除冻结");
      assert(
        narrowReleased.width > narrowFrozen.width + 20,
        `离开后重新按内容自适应列宽（${Math.round(narrowFrozen.width)} → ${Math.round(narrowReleased.width)}）`,
      );
    }
  } catch (err) {
    await shot("error").catch(() => {});
    failures.push(err.stack || String(err));
  } finally {
    await browser.close();
    stop();
  }

  if (failures.length) {
    console.error("\n表格自测失败:\n" + failures.map((f) => `- ${f}`).join("\n"));
    process.exit(1);
  }
  console.log("\n表格自测通过");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
