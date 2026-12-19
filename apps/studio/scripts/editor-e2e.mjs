#!/usr/bin/env node
/**
 * 编辑器核心路径回归：预览/编辑切换、查找、主题。
 * 用法（仓库根目录）：
 *   ./molan e2e
 *   node apps/studio/scripts/editor-e2e.mjs
 */
import { spawn } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { ensureBrowser } from "./e2e-chrome.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(root, "..", "..");
const port = Number(process.env.MOLAN_E2E_PORT || 5512);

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

const harness = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="night">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>editor e2e</title>
  <link rel="stylesheet" href="./vendor/vditor/dist/index.css" />
  <link rel="stylesheet" href="./molan.css" />
  <style>
    html, body { height: 100%; margin: 0; }
    .editor-wrap { height: 100%; display: flex; flex-direction: column; }
    #vditor { flex: 1; min-height: 0; }
  </style>
</head>
<body>
  <header class="reader-header">
    <div class="reader-actions">
      <button class="icon-btn molan-find-btn" id="molanFindBtn" type="button" title="查找" aria-label="查找"></button>
      <button class="icon-btn is-preview" id="modeBtn" type="button" title="编辑" aria-label="编辑"></button>
      <div class="header-prefs" id="headerPrefs">
        <button class="icon-btn" id="headerPrefsBtn" type="button" title="界面配置" aria-label="界面配置"></button>
        <div class="theme-menu" id="headerPrefsMenu" hidden role="dialog" aria-label="界面配置">
          <div class="theme-switch" id="themeSwitch" role="radiogroup" aria-label="界面样式">
            <button type="button" role="radio" data-theme="xuan" aria-label="宣纸"></button>
            <button type="button" role="radio" data-theme="night" aria-label="墨夜" aria-checked="true"></button>
            <button type="button" role="radio" data-theme="hack" aria-label="终端"></button>
            <button type="button" role="radio" data-theme="rose" aria-label="胭脂"></button>
          </div>
        </div>
      </div>
    </div>
  </header>
  <div class="editor-wrap visible" id="editorWrap">
    <div id="vditor"></div>
  </div>
  <div class="toast" id="toast"></div>
  <script src="./vendor/vditor/dist/method.min.js"></script>
  <script src="./molan-i18n.js"></script>
  <script src="./molan-editor.js"></script>
  <script>
    window.MolanEditor.create({
      elementId: "vditor",
      defaultPreview: true,
      lang: "zh_CN",
      placeholder: "editor e2e",
    }).then((api) => {
      window.__molan = api;
      return api.setValue("# 墨览回归\\n\\n查找目标：alpha beta gamma\\n\\n第二段文字。", true);
    }).then(() => {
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

  const harnessPath = join(root, ".editor-e2e.html");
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

  await waitForServer(`http://127.0.0.1:${port}/.editor-e2e.html`);

  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: "new",
    defaultViewport: { width: 1280, height: 800 },
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage();
  const failures = [];

  function assert(cond, message) {
    if (!cond) failures.push(message);
    console.log(cond ? `ok  ${message}` : `FAIL ${message}`);
  }

  try {
    await page.goto(`http://127.0.0.1:${port}/.editor-e2e.html`, {
      waitUntil: "networkidle2",
      timeout: 60000,
    });
    await page.waitForFunction(() => document.documentElement.dataset.ready === "1", { timeout: 30000 });
    await sleep(400);

    const previewFirst = await page.evaluate(() => window.__molan.isPreview());
    assert(previewFirst === true, "默认处于预览模式");

    await page.evaluate(async () => {
      await window.__molan.setValue("这是 ==高亮文字== 和普通句子。", true);
    });
    await page.waitForSelector("#molanPreviewBody mark", { timeout: 15000 });
    const highlightPreview = await page.evaluate(() => {
      const mark = document.querySelector("#molanPreviewBody mark");
      return {
        text: mark?.textContent || "",
        html: document.getElementById("molanPreviewBody")?.innerHTML || "",
      };
    });
    assert(highlightPreview.text === "高亮文字", `预览应把 ==高亮文字== 渲染成 mark，实际「${highlightPreview.text}」`);
    assert(!highlightPreview.html.includes("==高亮文字=="), "预览不应再露出高亮等号");

    await page.evaluate(async () => {
      await window.__molan.setValue([
        "[项目](https://github.com/example/pdf-to-mp3)",
        "",
        "[旁白](./voice.mp3)",
        "",
        "[短片](./clip-to-webm)",
      ].join("\n"), true);
    });
    await page.waitForSelector("#molanPreviewBody a[href*='pdf-to-mp3']", { timeout: 15000 });
    await page.waitForSelector("#molanPreviewBody audio[src='./voice.mp3']", { timeout: 15000 });
    const media = await page.evaluate(() => {
      const root = document.getElementById("molanPreviewBody");
      const project = root?.querySelector("a[href*='pdf-to-mp3']");
      const clip = root?.querySelector("a[href*='clip-to-webm']");
      return {
        projectText: project?.textContent || "",
        audioFalse: !!root?.querySelector("audio[src*='pdf-to-mp3']"),
        videoFalse: !!root?.querySelector("video[src*='clip-to-webm']"),
        clipText: clip?.textContent || "",
      };
    });
    assert(media.projectText.includes("项目"), "pdf-to-mp3 仍是链接文字");
    assert(media.clipText.includes("短片"), "clip-to-webm 仍是链接文字");
    assert(!media.audioFalse, "pdf-to-mp3 不会变成音频播放器");
    assert(!media.videoFalse, "clip-to-webm 不会变成视频播放器");

    await page.evaluate(async () => {
      await window.__molan.setValue([
        "用 `molan` 打开。",
        "",
        "```js",
        "const molan = 1;",
        "console.log(molan);",
        "```",
        "",
        "段落后面。",
      ].join("\n"), true);
    });
    await page.waitForFunction(() => {
      const code = document.querySelector("#molanPreviewBody pre code");
      return (code?.textContent || "").includes("console.log(molan)");
    }, { timeout: 15000 });
    const codeCopy = await page.evaluate(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      window.__fenceCopies = [];
      window.__molanHostCopyText = (text) => { window.__fenceCopies.push(String(text ?? "")); };
      const copyNow = () => {
        const before = window.__fenceCopies.length;
        document.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true }));
        return window.__fenceCopies.length > before ? window.__fenceCopies[window.__fenceCopies.length - 1] : "";
      };
      const selectRange = (range) => {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      };
      const rangeForNeedle = (rootNode, needle) => {
        const full = rootNode.textContent || "";
        const at = full.indexOf(needle);
        if (at < 0) return null;
        const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
        let seen = 0;
        let startNode = null;
        let startOffset = 0;
        let endNode = null;
        let endOffset = 0;
        const endAt = at + needle.length;
        let node = walker.nextNode();
        while (node) {
          const text = node.textContent || "";
          const next = seen + text.length;
          if (!startNode && at >= seen && at <= next) {
            startNode = node;
            startOffset = at - seen;
          }
          if (startNode && endAt >= seen && endAt <= next) {
            endNode = node;
            endOffset = endAt - seen;
            break;
          }
          seen = next;
          node = walker.nextNode();
        }
        if (!startNode || !endNode) return null;
        const range = document.createRange();
        range.setStart(startNode, startOffset);
        range.setEnd(endNode, endOffset);
        return range;
      };
      const root = document.getElementById("molanPreviewBody");
      const seenNow = () => (window.getSelection().getRangeAt(0).toString() || "").replace(/\u200b/g, "");
      const code = root.querySelector("pre code");
      const whole = document.createRange();
      whole.selectNodeContents(code);
      selectRange(whole);
      const fullSeen = seenNow();
      const full = copyNow();
      await wait(120);
      selectRange(rangeForNeedle(code, "console.log"));
      const partialSeen = seenNow();
      const partial = copyNow();
      await wait(120);
      const inlineCode = [...root.querySelectorAll("code")].find((el) => !el.closest("pre") && (el.textContent || "").includes("molan"));
      const inlineRange = document.createRange();
      inlineRange.selectNodeContents(inlineCode);
      selectRange(inlineRange);
      const inlineSeen = seenNow();
      const inline = copyNow();
      await wait(120);
      const para = inlineCode?.closest("p, li, blockquote, h1, h2, h3, h4, h5, h6") || inlineCode?.parentElement;
      const paraRange = document.createRange();
      paraRange.selectNodeContents(para);
      selectRange(paraRange);
      const paragraphSeen = seenNow();
      const paragraph = copyNow();
      await wait(120);
      selectRange(rangeForNeedle(root, "段落后面"));
      const proseSeen = seenNow();
      const prose = copyNow();
      return { full, fullSeen, partial, partialSeen, inline, inlineSeen, paragraph, paragraphSeen, prose, proseSeen, lang: code.className };
    });
    assert(
      codeCopy.full === codeCopy.fullSeen && !codeCopy.full.includes("```"),
      `拖选整段代码应是选中的代码本身，实际「${codeCopy.full}」选区「${codeCopy.fullSeen}」 class=${codeCopy.lang}`,
    );
    assert(
      codeCopy.partial === codeCopy.partialSeen && codeCopy.partial.includes("console.log") && !codeCopy.partial.includes("`"),
      `拖选代码片段应是选中的文字，实际「${codeCopy.partial}」选区「${codeCopy.partialSeen}」`,
    );
    assert(
      codeCopy.inline === codeCopy.inlineSeen && codeCopy.inline.includes("molan") && !codeCopy.inline.includes("`"),
      `单独复制行内代码应是选中的文字，实际「${codeCopy.inline}」选区「${codeCopy.inlineSeen}」`,
    );
    assert(
      codeCopy.paragraph === codeCopy.paragraphSeen && codeCopy.paragraph.includes("molan") && !codeCopy.paragraph.includes("`"),
      `整段复制应是选中的文字，不带反引号，实际「${codeCopy.paragraph}」选区「${codeCopy.paragraphSeen}」`,
    );
    assert(
      codeCopy.prose === codeCopy.proseSeen && codeCopy.prose.includes("段落后面") && !codeCopy.prose.includes("`"),
      `普通段落复制应是选中的文字，实际「${codeCopy.prose}」选区「${codeCopy.proseSeen}」`,
    );

    await page.evaluate(async () => {
      await window.__molan.setValue([
        "普通的**加粗**句子。",
        "",
        "- 一项说明",
        "- 二项",
        "",
        "| 名 | 值 |",
        "| --- | --- |",
        "| 甲 | 1 |",
        "| 乙 | 2 |",
      ].join("\n"), true);
    });
    await page.waitForSelector("#molanPreviewBody table td", { timeout: 15000 });
    const richCopy = await page.evaluate(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      window.__richCopies = [];
      window.__molanHostCopyText = (text) => { window.__richCopies.push(String(text ?? "")); };
      const copyNow = () => {
        const before = window.__richCopies.length;
        document.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true }));
        return window.__richCopies.length > before ? window.__richCopies[window.__richCopies.length - 1] : "";
      };
      const selectRange = (range) => {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      };
      const rangeForNeedle = (rootNode, needle) => {
        const full = rootNode.textContent || "";
        const at = full.indexOf(needle);
        if (at < 0) return null;
        const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
        let seen = 0;
        let startNode = null;
        let startOffset = 0;
        let endNode = null;
        let endOffset = 0;
        const endAt = at + needle.length;
        let node = walker.nextNode();
        while (node) {
          const text = node.textContent || "";
          const next = seen + text.length;
          if (!startNode && at >= seen && at <= next) {
            startNode = node;
            startOffset = at - seen;
          }
          if (startNode && endAt >= seen && endAt <= next) {
            endNode = node;
            endOffset = endAt - seen;
            break;
          }
          seen = next;
          node = walker.nextNode();
        }
        if (!startNode || !endNode) return null;
        const range = document.createRange();
        range.setStart(startNode, startOffset);
        range.setEnd(endNode, endOffset);
        return range;
      };
      const root = document.getElementById("molanPreviewBody");
      const seenNow = () => (window.getSelection().getRangeAt(0).toString() || "").replace(/\u200b/g, "");
      const word = rangeForNeedle(root, "加粗");
      selectRange(word);
      await wait(120);
      const boldSeen = seenNow();
      const boldWord = copyNow();
      await wait(120);
      const para = [...root.querySelectorAll("p")].find((el) => (el.textContent || "").includes("加粗"));
      const paraRange = document.createRange();
      paraRange.selectNodeContents(para);
      selectRange(paraRange);
      const boldParaSeen = seenNow();
      const boldPara = copyNow();
      await wait(120);
      const mixed = rangeForNeedle(root, "的加粗句");
      selectRange(mixed);
      const mixedSeen = seenNow();
      const mixedInline = copyNow();
      await wait(120);
      const list = root.querySelector("ul, ol");
      const listRange = document.createRange();
      listRange.selectNodeContents(list);
      selectRange(listRange);
      const listSeen = seenNow();
      const listMd = copyNow();
      await wait(120);
      const itemWord = rangeForNeedle(list, "说明");
      selectRange(itemWord);
      const listWordSeen = seenNow();
      const listWord = copyNow();
      await wait(120);
      const item = list.querySelectorAll("li")[1];
      const itemRange = document.createRange();
      itemRange.selectNodeContents(item);
      selectRange(itemRange);
      const itemSeen = seenNow();
      const itemMd = copyNow();
      await wait(120);
      const table = root.querySelector("table");
      const tableRange = document.createRange();
      tableRange.selectNodeContents(table);
      selectRange(tableRange);
      const tableMd = copyNow();
      await wait(120);
      const tableClip = (() => {
        const data = new DataTransfer();
        const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: data });
        document.dispatchEvent(event);
        return { plain: data.getData("text/plain"), html: data.getData("text/html") };
      })();
      await wait(120);
      const cell = [...table.querySelectorAll("td")].find((el) => (el.textContent || "").trim() === "甲");
      const cellRange = document.createRange();
      cellRange.selectNodeContents(cell);
      selectRange(cellRange);
      const cellText = copyNow();
      await wait(120);
      const allRange = document.createRange();
      allRange.selectNodeContents(root);
      selectRange(allRange);
      const allMd = copyNow();
      return {
        boldWord,
        boldSeen,
        boldPara,
        boldParaSeen,
        mixedInline,
        mixedSeen,
        listMd,
        listSeen,
        listWord,
        listWordSeen,
        itemMd,
        itemSeen,
        tableMd,
        tableClip,
        cellText,
        allMd,
        tableTag: table?.tagName || "",
      };
    });
    assert(
      richCopy.boldWord === richCopy.boldSeen && richCopy.boldWord.includes("加粗") && !richCopy.boldWord.includes("**"),
      `只复制加粗里的文字应是选中的文字，实际「${richCopy.boldWord}」选区「${richCopy.boldSeen}」`,
    );
    assert(
      richCopy.boldPara === richCopy.boldParaSeen && richCopy.boldPara.includes("加粗") && !richCopy.boldPara.includes("**"),
      `整段复制应是选中的文字，实际「${richCopy.boldPara}」选区「${richCopy.boldParaSeen}」`,
    );
    assert(
      richCopy.mixedInline === richCopy.mixedSeen && richCopy.mixedInline.includes("加粗") && !richCopy.mixedInline.includes("**"),
      `跨文字和加粗应是选中的文字，实际「${richCopy.mixedInline}」选区「${richCopy.mixedSeen}」`,
    );
    assert(
      richCopy.listMd === richCopy.listSeen && richCopy.listMd.includes("一项说明") && richCopy.listMd.includes("二项") && !richCopy.listMd.includes("- "),
      `整份列表应是选中的文字，实际「${richCopy.listMd}」选区「${richCopy.listSeen}」`,
    );
    assert(
      richCopy.listWord === richCopy.listWordSeen && richCopy.listWord.includes("说明") && !richCopy.listWord.includes("-"),
      `列表里只复制文字应是选中的文字，实际「${richCopy.listWord}」选区「${richCopy.listWordSeen}」`,
    );
    assert(
      richCopy.itemMd === richCopy.itemSeen && richCopy.itemMd.includes("二项") && !/^[-*]/.test(richCopy.itemMd.trim()),
      `选中整条列表项应是选中的文字，实际「${richCopy.itemMd}」选区「${richCopy.itemSeen}」`,
    );
    assert(
      richCopy.tableMd.includes("|") && richCopy.tableMd.includes("甲") && richCopy.tableMd.includes("---"),
      `选中表格应复制为 Markdown 表，实际「${richCopy.tableMd}」 tag=${richCopy.tableTag}`,
    );
    assert(
      richCopy.tableClip.plain.includes("|") && richCopy.tableClip.plain.includes("甲") && richCopy.tableClip.html.includes("<table") && richCopy.tableClip.html.includes("甲") && richCopy.tableClip.html.includes("<td"),
      `选中表格应同时带 HTML 表，纯文本「${richCopy.tableClip.plain}」 html「${richCopy.tableClip.html}」`,
    );
    assert(
      richCopy.cellText.includes("甲") && !richCopy.cellText.includes("|"),
      `表格里只复制一格应是格子里的文字，实际「${richCopy.cellText}」`,
    );
    assert(
      richCopy.allMd.includes("**加粗**") && richCopy.allMd.includes("| 甲 |") && richCopy.allMd.includes("- 一项"),
      `全选应复制整篇 Markdown，实际「${richCopy.allMd}」`,
    );

    await page.evaluate(async () => {
      await window.__molan.setValue([
        "行内 $E = mc^2$ 结束。",
        "",
        "$$",
        "\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}",
        "$$",
      ].join("\n"), true);
    });
    await page.waitForSelector("#molanPreviewBody .katex", { timeout: 15000 });
    const mathCopy = await page.evaluate(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      await wait(160);
      window.__mathCopies = [];
      window.__molanHostCopyText = (text) => { window.__mathCopies.push(String(text ?? "")); };
      const copyNow = () => {
        const before = window.__mathCopies.length;
        document.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true }));
        return window.__mathCopies.length > before ? window.__mathCopies[window.__mathCopies.length - 1] : "";
      };
      const selectNode = (el) => {
        if (!el) return;
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      };
      const root = document.getElementById("molanPreviewBody") || document.querySelector(".vditor-preview, .vditor-reset");
      const display = root.querySelector(".katex-display")
        || root.querySelector("[data-type='math-block']")
        || [...root.querySelectorAll(".language-math")].find((el) => el.tagName !== "SPAN");
      const inline = [...root.querySelectorAll("span.language-math")].find((el) => !el.closest(".katex-display"))
        || [...root.querySelectorAll(".katex")].find((el) => !el.closest(".katex-display"));
      selectNode(inline);
      const inlineMd = copyNow();
      await wait(120);
      selectNode(display);
      const displayMd = copyNow();
      return {
        inlineMd,
        displayMd,
        hasInline: !!inline,
        hasDisplay: !!display,
        annotation: display?.querySelector('annotation[encoding="application/x-tex"]')?.textContent || "",
      };
    });
    assert(mathCopy.hasInline, "预览应渲染行内公式");
    assert(mathCopy.hasDisplay, "预览应渲染块级公式");
    assert(
      mathCopy.inlineMd === "$E = mc^2$",
      `行内公式复制应贴回源文 $…$，实际「${mathCopy.inlineMd}」`,
    );
    assert(
      mathCopy.displayMd.includes("$$")
        && mathCopy.displayMd.includes("\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}")
        && !mathCopy.displayMd.includes("<"),
      `块级公式复制应贴回源文 $$…$$，实际「${mathCopy.displayMd}」 annotation=「${mathCopy.annotation}」`,
    );

    await page.evaluate(async () => {
      await window.__molan.setValue(
        "# 流程图\n\n```mermaid\nflowchart TD\n  A[开始] --> B{是否继续?}\n  B -->|是| C[完成]\n  B -->|否| D[结束]\n```\n",
        true,
      );
    });
    await page.waitForSelector(".language-mermaid svg", { timeout: 25000 });
    await sleep(400);
    const copyResult = await page.evaluate(async () => {
      const svg = document.querySelector(".language-mermaid svg");
      if (!svg) return { ok: false, error: "no svg" };
      const foCount = svg.querySelectorAll("foreignObject").length;
      try {
        const blob = await window.MolanEditor.svgToPngBlob(svg);
        return {
          ok: true,
          foCount,
          type: blob.type,
          size: blob.size,
          stillFo: svg.querySelectorAll("foreignObject").length,
        };
      } catch (err) {
        return {
          ok: false,
          foCount,
          error: String(err && err.message || err),
          name: err && err.name,
        };
      }
    });
    assert(copyResult.foCount > 0, `预览流程图应使用 HTML 标签（foreignObject），实际 ${copyResult.foCount}`);
    assert(copyResult.ok, `复制流程图不应污染 canvas，实际 ${copyResult.name || ""} ${copyResult.error || ""}`);
    assert(copyResult.type === "image/png", `导出应为 PNG，实际 ${copyResult.type}`);
    assert(copyResult.size > 100, `PNG 不应为空，实际 ${copyResult.size} bytes`);
    assert(copyResult.stillFo === copyResult.foCount, "导出不得改动页面上的流程图 SVG");

    // 本 harness 不加载 molan-app.js，预览/编辑切换走编辑器 API。
    await page.evaluate(async () => {
      await window.__molan.setValue("# 墨览回归\n\n查找目标：alpha beta gamma\n\n第二段文字。", true);
      await window.__molan.setPreview(false);
    });
    await page.waitForFunction(() => window.__molan && !window.__molan.isPreview(), { timeout: 20000 });
    await sleep(500);
    assert(await page.evaluate(() => !window.__molan.isPreview()), "setPreview(false) 进入编辑模式");

    const cut = await page.evaluate(() => {
      window.__cutText = "";
      window.__molanHostCopyText = async (text) => { window.__cutText = text; };
      const root = document.querySelector(".vditor-ir");
      if (!root) return { ok: false, reason: "no-ir" };
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = node.textContent || "";
        const at = text.indexOf("beta");
        if (at >= 0) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 4);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          const did = window.MolanEditor.cut() === true;
          return {
            ok: did,
            clip: window.__cutText,
            value: window.__molan.getValue() || "",
          };
        }
        node = walker.nextNode();
      }
      return { ok: false, reason: "no-beta" };
    });
    assert(cut.ok === true, "编辑模式剪切选区");
    assert(cut.clip === "beta", `剪切应写入 beta，实际「${cut.clip}」`);
    assert(typeof cut.value === "string" && !cut.value.includes("beta"), `剪切后正文不应再含 beta，实际「${cut.value}」`);
    assert(cut.value.includes("alpha"), "剪切不应带走未选中的文字");

    await page.evaluate(() => {
      const api = window.__molan;
      const cur = api.getValue();
      api.setValue(cur + "\\n\\n追加一行。", false);
    });
    await sleep(300);
    const hasAppended = await page.evaluate(() => (window.__molan.getValue() || "").includes("追加一行"));
    assert(hasAppended, "编辑模式下 setValue 生效");

    await page.evaluate(async () => {
      await window.__molan.setPreview(true);
    });
    await page.waitForFunction(() => window.__molan && window.__molan.isPreview(), { timeout: 15000 });
    assert(await page.evaluate(() => window.__molan.isPreview()), "setPreview(true) 回到预览模式");

    await page.keyboard.down("Meta");
    await page.keyboard.press("f");
    await page.keyboard.up("Meta");
    await page.waitForSelector("#molanFindBar:not([hidden])", { timeout: 5000 });
    await page.type("#molanFindInput", "alpha");
    await sleep(350);
    const findCount = await page.evaluate(() => document.getElementById("molanFindCount")?.textContent || "");
    assert(/1\/1/.test(findCount), `查找 alpha 应命中 1 处，实际「${findCount}」`);

    await page.evaluate(async () => {
      await window.__molan.setValue("alpha one\nalpha two\nalpha three", true);
    });
    await sleep(250);
    await page.click("#molanFindInput", { clickCount: 3 });
    await page.keyboard.press("Backspace");
    await page.type("#molanFindInput", "alpha");
    await page.click("#molanFindReplace", { clickCount: 3 });
    await page.type("#molanFindReplace", "beta");
    await sleep(250);
    const beforeReplace = await page.evaluate(() => document.getElementById("molanFindCount")?.textContent || "");
    assert(/1\/3/.test(beforeReplace), `三处 alpha 应显示 1/3，实际「${beforeReplace}」`);
    await page.click("#molanFindReplaceOne");
    await sleep(400);
    const afterOne = await page.evaluate(() => window.__molan.getValue() || "");
    const alphaAfterOne = afterOne.split("alpha").length - 1;
    const betaAfterOne = afterOne.split("beta").length - 1;
    assert(alphaAfterOne === 2 && betaAfterOne === 1, `替换当前后应变 2 个 alpha / 1 个 beta，实际 ${alphaAfterOne}/${betaAfterOne}「${afterOne}」`);
    await page.click("#molanFindReplaceAll");
    await sleep(400);
    const afterAll = await page.evaluate(() => window.__molan.getValue() || "");
    assert(
      !afterAll.includes("alpha") && (afterAll.split("beta").length - 1) === 3,
      `全部替换后应无 alpha、3 个 beta，实际「${afterAll}」`,
    );

    await page.click("#molanFindClose");
    await page.waitForFunction(() => {
      const bar = document.getElementById("molanFindBar");
      return !bar || bar.hidden;
    }, { timeout: 3000 });
    const findHidden = await page.evaluate(() => {
      const bar = document.getElementById("molanFindBar");
      return !bar || bar.hidden;
    });
    assert(findHidden, "关闭查找栏");

    await page.click("#headerPrefsBtn");
    await page.waitForSelector("#headerPrefsMenu:not([hidden])", { timeout: 3000 });
    await page.click('#themeSwitch [data-theme="hack"]');
    await sleep(250);
    const theme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    assert(theme === "hack", `切换终端主题，实际 data-theme=${theme}`);

    await page.evaluate(async () => {
      await window.__molan.setValue(
        "# 时序\n\n```mermaid\nsequenceDiagram\n  participant U as 用户\n  participant S as 服务\n  U->>S: 请求\n  alt 失败\n    S-->>U: 错误\n  else 成功\n    S-->>U: 完成\n  end\n```\n",
        true,
      );
    });
    await page.waitForSelector(".language-mermaid svg", { timeout: 25000 });
    await sleep(700);
    const themeCopy = await page.evaluate(async () => {
      const svg = document.querySelector(".language-mermaid svg");
      if (!svg) return { ok: false, error: "no svg" };
      const sample = svg.querySelector("rect.actor, .actor-line, line, rect");
      let liveStroke = "";
      let liveFill = "";
      try {
        if (sample) {
          const cs = getComputedStyle(sample);
          liveStroke = cs.stroke || "";
          liveFill = cs.fill || "";
        }
      } catch (_) { /* ignore */ }
      const blob = await window.MolanEditor.svgToPngBlob(svg);
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const parseRgb = (value) => {
        const m = String(value).match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
      };
      const near = (pixel, target, tol) => (
        Math.abs(pixel[0] - target[0]) <= tol
        && Math.abs(pixel[1] - target[1]) <= tol
        && Math.abs(pixel[2] - target[2]) <= tol
      );
      let greenish = 0;
      let mermaidBlue = 0;
      let white = 0;
      let matchedLive = 0;
      const liveColors = [parseRgb(liveStroke), parseRgb(liveFill)].filter(Boolean);
      const mermaidDarkBlue = [129, 177, 219];
      for (let i = 0; i < data.length; i += 16) {
        const px = [data[i], data[i + 1], data[i + 2]];
        const a = data[i + 3];
        if (a < 128) continue;
        if (px[1] > px[0] + 18 && px[1] > px[2] + 8 && px[1] > 70) greenish += 1;
        if (near(px, mermaidDarkBlue, 22) && px[2] > px[0] + 30) mermaidBlue += 1;
        if (px[0] > 240 && px[1] > 240 && px[2] > 240) white += 1;
        if (liveColors.some((c) => near(px, c, 28))) matchedLive += 1;
      }
      return {
        ok: true,
        size: blob.size,
        liveStroke,
        liveFill,
        greenish,
        mermaidBlue,
        white,
        matchedLive,
        samples: data.length / 16,
      };
    });
    assert(themeCopy.ok, `终端主题时序图应能导出 PNG，实际 ${themeCopy.error || ""}`);
    assert(themeCopy.size > 100, `终端主题 PNG 不应为空，实际 ${themeCopy.size} bytes`);
    assert(
      themeCopy.greenish > themeCopy.mermaidBlue,
      `复制图应保留终端绿而不是 Mermaid 默认蓝，greenish=${themeCopy.greenish} mermaidBlue=${themeCopy.mermaidBlue} stroke=${themeCopy.liveStroke}`,
    );
    assert(
      themeCopy.matchedLive > 8 || themeCopy.greenish > 8,
      `复制图应出现页面上的主题色，matchedLive=${themeCopy.matchedLive} greenish=${themeCopy.greenish} white=${themeCopy.white}`,
    );

    // #3 回归：编辑模式 → 原文面板修改 → 关闭面板，IR 与 getValue 不得回退旧内容
    await page.evaluate(async () => {
      await window.__molan.setValue("# 原文回归\n\n修改前的内容。", true);
      await window.__molan.setPreview(false);
    });
    await page.waitForFunction(() => window.__molan && !window.__molan.isPreview(), { timeout: 20000 });
    await sleep(400);
    await page.evaluate(() => window.MolanEditor.source.open());
    await page.waitForSelector("#molanSourceView:not([hidden])", { timeout: 5000 });
    await page.evaluate(() => {
      const text = document.getElementById("molanSourceText");
      text.value = "# 原文回归\n\n原文面板修改 A。";
      text.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await sleep(500);
    await page.click("#molanSourceClose");
    await sleep(300);
    const afterSourceClose = await page.evaluate(() => ({
      value: window.__molan.getValue(),
      irText: document.querySelector(".vditor-ir")?.textContent || "",
    }));
    assert(
      afterSourceClose.value.includes("原文面板修改 A"),
      "编辑模式关闭原文面板后 getValue 保留原文修改",
    );
    assert(
      afterSourceClose.irText.includes("原文面板修改 A"),
      "关闭原文面板后 IR 编辑器同步显示新内容",
    );

    // #3 回归：原文面板再修改 → 直接切预览，预览应显示新内容而非修改前结果
    await page.evaluate(() => window.MolanEditor.source.open());
    await page.waitForSelector("#molanSourceView:not([hidden])", { timeout: 5000 });
    await page.evaluate(() => {
      const text = document.getElementById("molanSourceText");
      text.value = "# 原文回归\n\n原文面板修改 B。";
      text.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await sleep(500);
    await page.evaluate(async () => {
      await window.__molan.setPreview(true);
    });
    await page.waitForFunction(() => window.__molan && window.__molan.isPreview(), { timeout: 15000 });
    await page.waitForFunction(
      () => (document.querySelector(".molan-preview")?.textContent || "").includes("原文面板修改 B"),
      { timeout: 10000 },
    );
    const previewText = await page.evaluate(() => document.querySelector(".molan-preview")?.textContent || "");
    assert(previewText.includes("原文面板修改 B"), "原文修改后切回预览应显示新内容");
    assert(!previewText.includes("修改前的内容"), "预览不应再显示修改前的内容");
  } catch (err) {
    failures.push(err.stack || String(err));
  } finally {
    await browser.close();
    stop();
  }

  if (failures.length) {
    console.error("\n编辑器回归失败:\n" + failures.map((f) => `- ${f}`).join("\n"));
    process.exit(1);
  }
  console.log("\n编辑器回归通过");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
