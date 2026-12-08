import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { EDITOR_MODULES, editorDir, readEditorBody, wrapEditorIife } from "../scripts/editor-modules.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const editorSrc = () => readEditorBody(root);

test("编辑器源码按职责拆模块，构建仍产出单文件 IIFE", () => {
  const dir = editorDir(root);
  const listed = new Set(EDITOR_MODULES);
  const onDisk = readdirSync(dir).filter((name) => name.endsWith(".js"));
  assert.deepEqual(onDisk.sort(), [...listed].sort(), "src/editor 与模块清单一致");
  for (const name of EDITOR_MODULES) {
    const lines = readFileSync(join(dir, name), "utf8").split("\n").length;
    assert.ok(lines < 700, `${name} 应保持可维护体量，当前 ${lines} 行`);
  }
  assert.equal(onDisk.length, EDITOR_MODULES.length);
  assert.equal(existsSync(join(root, "src", "molan-editor.js")), false, "不再把单文件 IIFE 当源码");
  const bundled = wrapEditorIife(editorSrc());
  assert.match(bundled, /^\(function \(global\) \{/m);
  assert.match(bundled, /\}\)\(window\);\s*$/);
  assert.match(bundled, /global\.MolanEditor\s*=/);
});

test("Vditor 菜单拆到 +、选区条和顶栏，并补齐常用项", () => {
  const src = editorSrc();
  assert.match(src, /"undo", "redo"/);
  assert.match(src, /data-format="strike"/);
  assert.match(src, /data-format="inline-code"/);
  assert.match(src, /id: "h1"/);
  assert.match(src, /id: "quote"/);
  assert.match(src, /id: "ul"/);
  assert.match(src, /id="undoBtn"/);
  assert.match(src, /function syncHistoryChrome/);
  assert.match(src, /const applyDocChange = /);
  assert.match(src, /const undoDoc = /);
  assert.match(src, /canUndoDoc:/);
  assert.match(src, /item\.sep/);
  assert.match(src, /vditor-ir__node\[data-type='code-block'\]/);
  assert.doesNotMatch(src, /el\.closest\("pre, \.vditor-ir__preview/);
});

test("大纲按钮在顶栏标题左侧，不浮在纸面上", () => {
  const src = editorSrc();
  assert.match(src, /跟标题同一行，不要浮在纸面上/);
  assert.match(src, /querySelector\("\.reader-header"\)/);
  assert.match(src, /molan-outline-prefs/);
  assert.match(src, /header\.insertBefore\(outlineWrap/);
  assert.doesNotMatch(src, /pinOutlineDock/);
  assert.doesNotMatch(src, /molan-outline-fab/);
  assert.doesNotMatch(src, /dock\.style\.position = "absolute"/);
});

test("预览滚动时大纲高亮当前节", () => {
  const src = editorSrc();
  assert.match(src, /function previewingForOutlineSpy/);
  assert.match(src, /function scheduleOutlineScrollSpy/);
  assert.match(src, /function activePreviewHeadingIndex/);
  assert.match(src, /is-reading/);
  const css = readFileSync(join(root, "src", "molan.css"), "utf8");
  assert.match(css, /li\.is-reading > span/);
});

test("大纲可用快捷键打开并用方向键跳转", () => {
  const src = editorSrc();
  assert.match(src, /function toggleOutlineHotkey/);
  assert.match(src, /function paintOutlinePick/);
  assert.match(src, /key === "o"/);
  assert.match(src, /ArrowDown" \|\| key === "ArrowUp"/);
  assert.match(src, /outline:\s*\{[\s\S]*toggle:\s*toggleOutlineHotkey/);
  assert.match(readFileSync(join(root, "src", "molan.css"), "utf8"), /li\.is-pick > span/);
});

test("墨览选区格式条预览也可改 Markdown，工作台默认不开", () => {
  const src = editorSrc();
  assert.match(src, /function findCollapsedHits/);
  assert.match(src, /function pickCollapsedSpan/);
  assert.match(src, /function wrapInlineMarkdown/);
  assert.match(src, /const applyPreviewFormat = /);
  assert.match(src, /const applyFormatAction = /);
  assert.match(src, /formatHotkeys = \{/);
  assert.match(src, /format: \{[\s\S]*bold\(\)/);
  assert.match(src, /previewFormat: options\.previewFormatBar === true/);
  assert.match(src, /sectionAsk: options\.sectionAsk === true/);
  assert.match(src, /opts\.sectionAsk !== true/);
  const studio = readFileSync(join(root, "..", "..", "apps", "studio", "molan-app.js"), "utf8");
  assert.match(studio, /previewFormatBar:\s*true/);
  assert.doesNotMatch(studio, /sectionAsk:\s*true/);
  const workbench = readFileSync(join(root, "..", "molan-host", "src", "inline-host.ts"), "utf8");
  assert.doesNotMatch(workbench, /previewFormatBar:\s*true/);
  assert.match(workbench, /sectionAsk:\s*true/);

  const take = (name) => {
    const start = src.indexOf(`function ${name}`);
    assert.ok(start >= 0, name);
    let depth = 0;
    let i = src.indexOf("{", start);
    for (; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    throw new Error(name);
  };
  const api = new Function(`${take("collapseWs")}\n${take("findCollapsedHits")}\n${take("spanInFence")}\n${take("pickCollapsedSpan")}\n${take("wrapInlineMarkdown")}\nreturn { pickCollapsedSpan, wrapInlineMarkdown };`)();
  const md = "hello **world** and world";
  const hit = api.pickCollapsedSpan(md, "world", "and ", "");
  assert.equal(md.slice(hit.start, hit.end), "world");
  assert.ok(hit.start > md.indexOf("and"));
  assert.equal(api.wrapInlineMarkdown(md, hit.start, hit.end, "**", "**"), "hello **world** and **world**");
  const inner = api.pickCollapsedSpan(md, "world", "hello ", " and");
  assert.equal(api.wrapInlineMarkdown(md, inner.start, inner.end, "**", "**"), "hello world and world");
});

test("预览选区会上报前后文，且点输入框折叠选区不会清焦点", () => {
  const src = editorSrc();
  assert.match(src, /function bindPreviewSelection/);
  assert.match(src, /function surroundingFromRange/);
  assert.match(src, /function clipRangeToRoot/);
  assert.match(src, /按下过程中不上报/);
  assert.match(src, /function decorateSectionAsks/);
  assert.match(src, /function headingBeforeNode/);
  assert.match(src, /function headingFromPath/);
  assert.match(src, /function nodeInsideRoot/);
  assert.match(src, /不能再用 getSelection 猜标题/);
  assert.match(src, /FOCUS_CONTEXT = 240/);
  assert.match(src, /key !== "a"/);
});

test("顶栏按钮 tooltip 标上常用快捷键", () => {
  const src = editorSrc();
  assert.match(src, /function toolbarShortcut\(/);
  assert.match(src, /toolbarShortcut\(t\("findAria"\), "F"\)/);
  assert.match(src, /toolbarShortcut\(base, "Shift\+O"\)/);
  assert.match(src, /toolbarShortcut\(label, "P"\)/);
  const host = readFileSync(join(root, "..", "molan-host", "src", "core.ts"), "utf8");
  assert.match(host, /toolbarShortcut\(base, "E"\)/);
});

test("Cmd/Ctrl+E 点顶栏切换阅读和编辑", () => {
  const src = editorSrc();
  assert.match(src, /对应顶栏阅读\/编辑按钮/);
  assert.match(src, /modeBtn\.click\(\)/);
  assert.match(src, /toggleMode\(\)/);
  assert.match(src, /String\(e\.key \|\| ""\)\.toLowerCase\(\) !== "e"/);
  assert.match(src, /molan-host-vscode/);
});

test("预览双击选中段落，Alt+双击进入编辑", () => {
  const src = editorSrc();
  assert.match(src, /function bindPreviewDblclickEdit/);
  assert.match(src, /function selectPreviewBlock/);
  assert.match(src, /function captureReadingSpotFromBlock/);
  assert.match(src, /e\.altKey/);
  assert.match(src, /dblclick/);
  assert.match(src, /function ensureGestureHint/);
  assert.match(src, /molan-gesture-hint/);
  assert.match(src, /molan-gesture-hint === "off"|GESTURE_HINT_KEY/);
});

test("预览复制：片段是可见文本，整段和表格保留 Markdown", () => {
  const src = editorSrc();
  assert.match(src, /function bindPreviewCopy/);
  assert.match(src, /function markdownFromPreviewSelection/);
  assert.match(src, /function expandMarkdownSpan/);
  assert.match(src, /function markdownFromPreviewHtml/);
  assert.match(src, /function markdownFromPreviewTable/);
  assert.match(src, /function markdownFromPreviewCode/);
  assert.match(src, /function markdownFromPreviewMath/);
  assert.match(src, /function findMathSpansInSource/);
  assert.match(src, /function pickMathRawFromSource/);
  assert.match(src, /function fencedMarkdownForCodeSelection/);
  assert.match(src, /lute\.HTML2Md/);
  assert.match(src, /copySelection\(\)/);
  assert.match(src, /copy\(\) \{\s*return lastEditorApi\?\.copySelection/);

  const take = (name: string) => {
    const start = src.indexOf(`function ${name}`);
    assert.ok(start >= 0, name);
    let depth = 0;
    let i = src.indexOf("{", start);
    for (; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    throw new Error(name);
  };
  const api = new Function(
    `${take("expandMarkdownSpan")}\nreturn { expandMarkdownSpan };`,
  )() as { expandMarkdownSpan: (s: string, a: number, b: number) => { start: number; end: number } | null };
  const bold = "say **hello** now";
  const boldHit = api.expandMarkdownSpan(bold, bold.indexOf("hello"), bold.indexOf("hello") + 5);
  assert.equal(bold.slice(boldHit!.start, boldHit!.end), "**hello**");
  const link = "see [docs](https://a.test) please";
  const linkHit = api.expandMarkdownSpan(link, link.indexOf("docs"), link.indexOf("docs") + 4);
  assert.equal(link.slice(linkHit!.start, linkHit!.end), "[docs](https://a.test)");
  const list = "- item one\n- item two";
  const listHit = api.expandMarkdownSpan(list, list.indexOf("item one"), list.indexOf("item one") + 8);
  assert.equal(list.slice(listHit!.start, listHit!.end), "- item one");

  const fenceApi = new Function(
    `${["normalizeCodeText", "codeTextKey", "parseFenceBlock", "canonicalCodeLang", "fenceMarkdown", "findSourceFence", "fencedMarkdownForCodeSelection", "isFenceLine", "fenceClose", "splitMdBlocks"].map((name) => take(name)).join("\n")}\nreturn { fencedMarkdownForCodeSelection };`,
  )() as {
    fencedMarkdownForCodeSelection: (source: string, selected: string, codeText: string, lang: string) => string;
  };
  const fenced = "intro\n\n```js\nconst molan = 1;\nconsole.log(molan);\n```\n\n尾声";
  const whole = "const molan = 1;\nconsole.log(molan);";
  assert.equal(
    fenceApi.fencedMarkdownForCodeSelection(fenced, `${whole}\n`, whole, "javascript"),
    "```js\nconst molan = 1;\nconsole.log(molan);\n```",
  );
  assert.equal(
    fenceApi.fencedMarkdownForCodeSelection(fenced, "console.log", whole, "javascript"),
    "```js\nconsole.log\n```",
  );
  assert.equal(
    fenceApi.fencedMarkdownForCodeSelection("```\nplain\n```", "plain", "plain", "plaintext"),
    "```\nplain\n```",
  );
  assert.equal(
    fenceApi.fencedMarkdownForCodeSelection("nope", "a```b", "a```b", ""),
    "````\na```b\n````",
  );

  const mathApi = new Function(
    `${["normalizeTex", "findMathSpansInSource", "pickMathRawFromSource"].map((name) => take(name)).join("\n")}\nreturn { pickMathRawFromSource, findMathSpansInSource };`,
  )() as {
    pickMathRawFromSource: (source: string, texHint: string, displayHint: boolean | null, blockRaw?: string) => string;
    findMathSpansInSource: (source: string) => { raw: string; display: boolean; tex: string }[];
  };
  const mathSrc = [
    "行内 $E = mc^2$ 和 `$not math$`。",
    "",
    "```js",
    "const price = '$12';",
    "```",
    "",
    "$$",
    "\\sum_{i=1}^{n} i",
    "$$",
    "",
    "重复 $E = mc^2$ 再来一次。",
  ].join("\n");
  const spans = mathApi.findMathSpansInSource(mathSrc);
  assert.equal(spans.filter((hit) => !hit.display).map((hit) => hit.raw).join("|"), "$E = mc^2$|$E = mc^2$");
  assert.equal(spans.filter((hit) => hit.display).map((hit) => hit.raw).join("\n"), "$$\n\\sum_{i=1}^{n} i\n$$");
  assert.equal(
    mathApi.pickMathRawFromSource(mathSrc, "\\sum_{i=1}^{n} i", true),
    "$$\n\\sum_{i=1}^{n} i\n$$",
  );
  assert.equal(
    mathApi.pickMathRawFromSource(mathSrc, "E=mc^2", false, "重复 $E = mc^2$ 再来一次。"),
    "$E = mc^2$",
  );
  assert.equal(mathApi.pickMathRawFromSource("no math here", "E=mc^2", false), "");
});

test("表格里 Tab 跳到下一格，最后一格再 Tab 加一行", () => {
  const src = editorSrc();
  assert.match(src, /function stepTableCell\(cell, direction\)/);
  assert.match(src, /e\.key !== "Tab"/);
  assert.match(src, /insertTableRow\(cells\[cells\.length - 1\], "after"\)/);
  assert.match(src, /created\?\.parentElement\?\.cells\?\.\[0\]/);
});

test("表格单元格编辑期间冻结列宽，避免每次输入重排", () => {
  const src = editorSrc();
  assert.match(src, /molan-table--editing/);
  assert.match(src, /function captureTableEditLayout\(root, table\)/);
  assert.match(src, /function restoreTableEditLayout\(root\)/);
  assert.match(src, /function releaseTableEditLayout\(root, refit = true\)/);
});

test("molan-editor.js 导出 MolanEditor.create", () => {
  const src = editorSrc();
  assert.match(src, /MolanEditor\.create|global\.MolanEditor\s*=/);
  assert.match(src, /function create\(/);
  assert.match(src, /function exportPdf\(/);
  assert.match(src, /function exportPng\(/);
  assert.match(src, /function rasterizePreviewPng\(/);
  assert.match(src, /function isUnsafePrintHost\(/);
  assert.match(src, /function isApplePlatform\(/);
  assert.match(src, /function isPrimaryModKey\(/);
  assert.match(src, /VS Code\/Cursor：⌘\/Ctrl\+P 是 Quick Open/);
  assert.match(src, /function downloadPrintableHtml\(/);
  assert.match(src, /setExportSaver/);
  assert.match(src, /exportPdfSaved/);
  assert.match(src, /molan-print-doc/);
  assert.match(src, /function isolatePreviewForPrint\(/);
  assert.match(src, /M9 7\.5 4\.5 12 9 16\.5/);
  assert.doesNotMatch(src, /rect x="5\.5" y="3\.5" width="13" height="17"/);
  assert.match(src, /exportPdfUseBrowser/);
  assert.match(src, /molan-print-paper/);
  assert.match(src, /is-print-white/);
  assert.match(src, /is-print-clear/);
  assert.match(src, /exportWhitePaper/);
  assert.match(src, /exportPaperNone/);
  assert.match(src, /if \(unsafePrint\) \{[\s\S]*?downloadPrintableHtml[\s\S]*?return;[\s\S]*?window\.print\(\)/);
  assert.match(src, /sourceViewBtn/);
  assert.match(src, /function openSourceView/);
  assert.match(src, /TYPE_FONTS/);
  assert.match(src, /notoSerif/);
  assert.match(src, /--reader-font/);
  assert.match(src, /typeFontToggle/);
  assert.match(src, /fontsOpen/);
  assert.match(src, /function setTypeFontsOpen/);
  assert.match(src, /data-type-font/);
  assert.match(src, /type-row-fonts/);
  assert.match(src, /function scheduleTypeFontPreviews/);
  assert.doesNotMatch(src, /function afterTypeMenuOpened/);
  assert.doesNotMatch(src, /TYPE_FONT_ORDER\.forEach\(loadReaderFont\)/);
  assert.doesNotMatch(src, /editModeBtn/);
});

test("molan.css 含七主题变量", () => {
  const css = readFileSync(join(root, "src", "molan.css"), "utf8");
  for (const theme of ["night", "hack", "rose", "xuan", "slate", "mist", "cinnabar"]) {
    assert.match(css, new RegExp(`data-theme="${theme}"|\\[data-theme=${theme}\\]`));
  }
  assert.match(css, /\.theme-tweak/);
  assert.match(css, /@media print/);
  assert.match(css, /html\.is-print-white/);
  assert.match(css, /html\.is-print-clear/);
  assert.match(css, /\.export-paper/);
  assert.match(css, /\.export-paper__choices/);
  assert.match(css, /\.flow-curve__switch/);
  assert.match(css, /\.molan-diagram-toolbar \.flow-curve__switch button \{[\s\S]*white-space:\s*nowrap/);
  assert.match(css, /break-inside:\s*auto/);
  assert.match(css, /max-height:\s*220mm/);
  assert.match(css, /\.export-menu/);
  assert.match(css, /molan-source-view/);
  assert.match(css, /\.molan-outline-prefs/);
  assert.doesNotMatch(css, /molan-outline-fab|molan-outline-dock/);
  {
    const header = css.match(/    \.reader-header \{[\s\S]*?\n    \}/);
    assert.ok(header, "extract .reader-header");
    assert.match(header[0], /align-items:\s*center/);
  }
  assert.match(css, /molan-mermaid-editor-zoom/);
  assert.match(css, /--reader-font/);
  assert.match(css, /--reader-heading/);
  assert.match(css, /\.type-fonts/);
  assert.match(css, /\.type-row-fonts/);
  assert.match(css, /\.type-font-toggle/);
  assert.match(css, /\.type-fonts\[hidden\]/);
  {
    const prefsIn = css.match(/@keyframes molan-prefs-in \{[\s\S]*?\n    \}/);
    assert.ok(prefsIn, "extract molan-prefs-in");
    assert.match(prefsIn[0], /filter: blur/);
    const typeMenu = css.match(/    \.type-menu \{[\s\S]*?\n    \}/);
    assert.ok(typeMenu, "extract .type-menu");
    assert.match(typeMenu[0], /backdrop-filter: blur\(10px\)/);
  }
  assert.match(css, /\.molan-mermaid-editor \{[\s\S]*width:\s*min\(96vw,\s*1400px\)/);
  assert.match(css, /\.molan-mermaid-editor \{[\s\S]*height:\s*min\(90vh,\s*900px\)/);
  assert.doesNotMatch(css, /#editModeBtn/);
});

test("纸面色调微调有持久化与防抖", () => {
  const src = editorSrc();
  assert.match(src, /THEME_TWEAK_KEY/);
  assert.match(src, /function applyThemeTweaks/);
  assert.match(src, /function buildThemeTweakVars/);
  assert.match(src, /scheduleThemeTweakMermaid/);
  assert.match(src, /data-theme-tweak-key/);
  assert.match(src, /slate.*mist.*cinnabar|cinnabar.*mist.*slate/);
});

test("预览勾选待办会改对应的 Markdown 行", () => {
  const src = editorSrc();
  assert.match(src, /function listTaskMarks/);
  assert.match(src, /function toggleTaskMarkdown/);
  assert.match(src, /function bindPreviewTasks/);
  assert.match(src, /armPreviewTasks\(previewBody\)/);
  const take = (name) => {
    const start = src.indexOf(`function ${name}`);
    assert.ok(start >= 0, name);
    let depth = 0;
    let i = src.indexOf("{", start);
    for (; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    throw new Error(name);
  };
  const api = new Function(`${take("lineIsFence")}\n${take("listTaskMarks")}\n${take("toggleTaskMarkdown")}\nreturn { listTaskMarks, toggleTaskMarkdown };`)();
  const md = "- [ ] 买菜\n- [x] 写信\n";
  assert.equal(api.toggleTaskMarkdown(md, 0), "- [x] 买菜\n- [x] 写信\n");
  assert.equal(api.toggleTaskMarkdown(md, 1), "- [ ] 买菜\n- [ ] 写信\n");
  const nested = "- [ ] 父\n  - [ ] 子\n> - [ ] 引用\n\n```\n- [ ] 代码里的\n```\n\n    - [ ] 缩进代码\n- [X] 大写\n";
  assert.deepEqual(api.listTaskMarks(nested).length, 4);
  assert.equal(api.toggleTaskMarkdown(nested, 2), nested.replace("> - [ ]", "> - [x]"));
  assert.equal(api.toggleTaskMarkdown(nested, 3), nested.replace("- [X]", "- [ ]"));
  assert.equal(api.toggleTaskMarkdown(md, 9), md);
});

test("编辑态能修好并删除空任务列表", () => {
  const src = editorSrc();
  assert.match(src, /function withMutedIrInput/);
  assert.match(src, /function normalizeInsertedTaskList/);
  assert.match(src, /function taskListIrHtml/);
  assert.match(src, /function bindIrListGuards/);
  assert.match(src, /ir\.preventInput = true/);
  assert.match(src, /listIsHusk/);
  assert.match(src, /vditor-task/);
  assert.match(src, /\\\[\[ xX\]\?\\\]/);
  assert.match(src, /function sweepOrphanIrNodes/);
  assert.match(src, /irNodeIsOrphanPreview/);
  assert.match(src, /blockIsHusk/);
  assert.match(src, /event\.key === "Enter"/);
});

test("流程图编辑器预览只缩放不打开灯箱", () => {
  const src = editorSrc();
  assert.match(src, /molan-mermaid-editor-zoom-in/);
  assert.match(src, /molan-mermaid-editor-zoom-out/);
  assert.match(src, /setPreviewScale/);
  assert.match(src, /const holdPreviewCamera = \(svg, snap\) =>/);
  assert.match(src, /holdPreviewCamera\(liveSvg, camera\)/);
  assert.match(src, /mermaidEditIsLocal/);
  assert.match(src, /tryPatchPreviewLabels\(text\)/);
  assert.match(src, /lightboxEdit/);
  assert.match(src, /setOnEdit/);
  assert.doesNotMatch(src, /molan-mermaid-editor-copy/);
  assert.doesNotMatch(src, /lightbox\?\.openFromSvg/);
});

test("灯箱大图按 SVG 尺寸缩放，不用 CSS scale，并去掉 foreignObject", () => {
  const src = editorSrc();
  const css = readFileSync(join(root, "src", "molan.css"), "utf8");
  assert.match(src, /function uniquifySvgIds/);
  assert.match(src, /function vectorizeSvgForeignObjects/);
  assert.match(src, /function placeSvgCanvas/);
  assert.match(src, /function applyLightboxView/);
  assert.match(src, /uniquifySvgIds\(clone\)/);
  assert.match(src, /vectorizeSvgForeignObjects\(clone\)/);
  assert.match(src, /canvas.style.transform = "none"/);
  assert.doesNotMatch(src, /scale\(\$\{lightboxUserScale\}\)/);
  assert.doesNotMatch(src, /scale\(\$\{previewScale\}\)/);
  assert.match(src, /Math.min\(maxW \/ nw, maxH \/ nh\) \* insetFactor/);
  const lightbox = css.match(/    \.lightbox \{[\s\S]*?\n    \}/);
  assert.ok(lightbox, "extract .lightbox");
  assert.doesNotMatch(lightbox[0], /backdrop-filter/);
  assert.match(css, /\.lightbox::before \{[\s\S]*backdrop-filter: blur\(6px\)/);
  assert.match(css, /\.molan-mermaid-editor-mask::before \{[\s\S]*backdrop-filter: blur\(6px\)/);
  const lightboxCanvas = css.match(/\.lightbox-canvas \{[\s\S]*?\n    \}/);
  assert.ok(lightboxCanvas, "extract .lightbox-canvas");
  assert.doesNotMatch(lightboxCanvas[0], /will-change/);
  const editorCanvas = css.match(/\.molan-mermaid-editor-preview-canvas \{[\s\S]*?\n    \}/);
  assert.ok(editorCanvas, "extract .molan-mermaid-editor-preview-canvas");
  assert.doesNotMatch(editorCanvas[0], /will-change/);
});

test("内联流程图预览渲染后也会去掉 foreignObject", () => {
  const src = editorSrc();
  assert.match(src, /applyMermaidSvg\(host, next\)[\s\S]*vectorizeSvgForeignObjects\(next\)/);
  assert.match(src, /function orthogonalizeFlowEdges/);
  assert.match(src, /orthogonalizeFlowEdges\(next\)/);
});

test("复制流程图前会去掉会污染 canvas 的 foreignObject", () => {
  const src = editorSrc();
  assert.match(src, /function sanitizeSvgForCanvas/);
  assert.match(src, /function replaceForeignObjectWithText/);
  assert.match(src, /function svgToPngBlob/);
  assert.match(src, /async function copySvgAsPng/);
  assert.match(src, /svgToPngBlob,/);
  assert.match(src, /clone\.querySelectorAll\("foreignObject, script"\)/);
  assert.match(src, /function bakeCssCustomProperties/);
  assert.match(src, /function inlineComputedSvgStyles/);
  assert.match(src, /function insertDiagramBackground/);
  assert.match(src, /actorLineColor/);
  assert.match(src, /\.labelBkg/);
  assert.match(src, /\.edgeLabel rect \{[\s\S]*opacity: 1 !important/);
  assert.match(src, /function edgeLabelPlate/);
  assert.match(src, /molan-flow-curve/);
  assert.match(src, /curve: flowCurve\(\)/);
  assert.match(src, /data-flow-curve="step"/);
  assert.match(src, /ctx\.fillStyle = diagramBackgroundColor\(\)/);
});

test("Mermaid 语法错误不会把错误卡堆到页面底部", () => {
  const src = editorSrc();
  const css = readFileSync(join(root, "src", "molan.css"), "utf8");
  assert.match(src, /function mermaidSandbox/);
  assert.match(src, /function sweepMermaidRenderOrphans/);
  assert.match(src, /api\.render\(id, source, sandbox\)/);
  assert.match(src, /queueMicrotask\(\(\) => cleanupMermaidTemp\(id\)\)/);
  assert.match(css, /#molanMermaidSandbox/);
  assert.match(css, /left:\s*-100000px/);
  assert.doesNotMatch(css, /\[id\^="dmolan-mmd-"\]/);
});

test("流程图插入后立刻刷预览，并清掉节点末尾残留源码", () => {
  const src = editorSrc();
  assert.match(src, /function applyMermaidSvg/);
  assert.match(src, /function stripMermaidHostSource/);
  assert.match(src, /function mermaidHostNeedsPaint/);
  assert.match(src, /const paintInsertedMermaid = \(el\) => \{/);
  assert.match(src, /host\.replaceChildren\(svgEl/);
  assert.match(src, /n\.matches\?\.\("svg, \.molan-diagram-toolbar"\)/);
  assert.match(src, /paintInsertedMermaid\(node\)/);
  assert.match(src, /captureMermaidSources\(el && el\.isConnected \? el : vditorRoot\)/);
  assert.doesNotMatch(src, /host\.insertBefore\(next, host\.firstChild\)/);
});

test("粘贴截图会交给宿主落盘并插入 Markdown", () => {
  const src = editorSrc();
  assert.match(src, /function bindClipboardImagePaste/);
  assert.match(src, /function imageFileFromClipboard/);
  assert.match(src, /function clearExpandedEditorSelection/);
  assert.match(src, /range\.deleteContents\(\)/);
  assert.match(src, /saveClipboardImage: options\.saveClipboardImage/);
});

test("VS Code 里撤销不交给工作台新建文件栈", () => {
  const src = editorSrc();
  assert.match(src, /hotkey: ""/);
  assert.match(src, /"bold", "italic", "strike", "inline-code", "link", "table", "undo", "redo"/);
  assert.match(src, /e\.stopPropagation\(\)/);
  assert.match(src, /新建文件还留在那条栈顶/);
  assert.match(src, /history: \{/);
  assert.match(src, /undo\(\) \{ runHistory\("undo"\); \}/);
});

test("文本复制有 clipboard API 降级和流程图源码回退", () => {
  const src = editorSrc();
  assert.match(src, /function copyTextToClipboard/);
  assert.match(src, /document\.execCommand\("copy"\)/);
  assert.match(src, /__molanHostCopyText/);
  assert.match(src, /function mermaidCopySource/);
  assert.match(src, /mermaidCopySource\(shell, getVditor\)/);
  assert.match(src, /function bindPreviewCodeCopy/);
  assert.match(src, /vditor-copy/);
  assert.match(src, /copyText: copyTextToClipboard/);
  assert.match(src, /mermaidCopySource,/);
  assert.match(src, /e\.key === "Escape" && exportMenuIsOpen/);
});

test("查找栏可以替换当前匹配和全部匹配", () => {
  const src = editorSrc();
  assert.match(src, /function markdownHits/);
  assert.match(src, /function replaceMarkdownNth/);
  assert.match(src, /function replaceMarkdownAll/);
  assert.match(src, /function replaceFindCurrent/);
  assert.match(src, /function replaceFindAll/);
  assert.match(src, /function bindFindDoc/);
  assert.match(src, /id="molanFindReplace"/);
  assert.match(src, /id="molanFindReplaceOne"/);
  assert.match(src, /molan-find-replace-row/);
  assert.match(src, /id="molanFindReplaceAll"/);
  assert.match(src, /replaceCurrent: replaceFindCurrent/);
  assert.match(src, /applyMarkdown: applyDocChange/);
  const css = readFileSync(join(root, "src", "molan.css"), "utf8");
  assert.match(css, /\.molan-find-row/);
  assert.match(css, /\.molan-find-action/);
});

test("长表编辑：外层纵向滚动并转发表格内滚轮（#21）", () => {
  const src = editorSrc();
  const css = readFileSync(join(root, "src", "molan.css"), "utf8");
  assert.match(src, /function irVerticalScroller/);
  assert.match(src, /\.closest\?\.\("\.vditor-ir table"\)/);
  assert.match(css, /overflow-y: visible !important/);
  assert.match(css, /height: auto !important/);
});
