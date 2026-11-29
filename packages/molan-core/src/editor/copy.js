  /* --- copy: 整段、多块、全选、表格写成 Markdown；一段里的纯文字不改写成 Markdown --- */
  let previewCopyLute = null;
  let copyGuardAt = 0;

  function getPreviewCopyLute() {
    if (previewCopyLute) return previewCopyLute;
    if (typeof global.Lute?.New === "function") {
      try {
        previewCopyLute = global.Lute.New();
      } catch (_) {
        previewCopyLute = null;
      }
    }
    return previewCopyLute;
  }

  function scrubPreviewCopyClone(host) {
    if (!host) return;
    host.querySelectorAll([
      ".molan-diagram-toolbar",
      ".molan-ask-section",
      ".molan-block-insert",
      ".molan-insert-menu",
      ".molan-feedback",
      ".vditor-copy",
      ".vditor-speech",
      "button",
      "audio",
      "video",
    ].join(", ")).forEach((el) => el.remove());
  }

  function markdownFromPreviewHtml(html) {
    const raw = String(html || "").trim();
    if (!raw) return "";
    const lute = getPreviewCopyLute();
    if (!lute || typeof lute.HTML2Md !== "function") return "";
    try {
      return String(lute.HTML2Md(raw) || "").replace(/^\n+/, "").replace(/\n+$/, "");
    } catch (_) {
      return "";
    }
  }

  function expandMarkdownSpan(source, start, end) {
    const src = String(source || "");
    let s = Math.max(0, start);
    let e = Math.min(src.length, end);
    if (s >= e) return null;

    let changed = true;
    while (changed) {
      changed = false;
      const link = src.slice(e).match(/^\]\([^)]*\)/);
      if (link && src.slice(s - 1, s) === "[") {
        s -= 1;
        e += link[0].length;
        if (src.slice(s - 1, s) === "!") s -= 1;
        changed = true;
        continue;
      }
      for (const mark of ["**", "~~", "__"]) {
        if (src.slice(s - mark.length, s) === mark && src.slice(e, e + mark.length) === mark) {
          s -= mark.length;
          e += mark.length;
          changed = true;
        }
      }
      if (changed) continue;
      for (const mark of ["*", "_", "`"]) {
        if (src.slice(s - 1, s) !== mark || src.slice(e, e + 1) !== mark) continue;
        if (mark === "*" && (src.slice(s - 2, s) === "**" || src.slice(e, e + 2) === "**")) continue;
        if (mark === "_" && (src.slice(s - 2, s) === "__" || src.slice(e, e + 2) === "__")) continue;
        s -= 1;
        e += 1;
        changed = true;
      }
    }

    const lineStart = src.lastIndexOf("\n", s - 1) + 1;
    const prefix = src.slice(lineStart, s);
    const lineEndIdx = src.indexOf("\n", e);
    const lineEnd = lineEndIdx < 0 ? src.length : lineEndIdx;
    const tail = src.slice(e, lineEnd);
    if (tail.trim() === "") {
      if (/^ {0,3}([-*+]|\d+[.)])(?: \[[ xX]\])? $/.test(prefix) || /^#{1,6} $/.test(prefix) || /^ {0,3}> ?/.test(prefix)) {
        s = lineStart;
        e = lineEnd;
      }
    }
    return { start: s, end: e };
  }

  // 片段复制不再走源码扩张，避免把选中的「hello」扩成「**hello**」。
  function markdownFromPreviewSource(source, root, range) {
    const quote = range.toString();
    if (!String(quote || "").replace(/\s+/g, "")) return "";
    if (typeof pickCollapsedSpan !== "function") return "";
    const around = typeof surroundingFromRange === "function"
      ? surroundingFromRange(root, range)
      : { before: "", after: "" };
    const hit = pickCollapsedSpan(source, quote, around.before, around.after);
    if (!hit) return "";
    const span = expandMarkdownSpan(source, hit.start, hit.end) || hit;
    return String(source).slice(span.start, span.end);
  }

  function isPipeTableMarkdown(text) {
    const lines = String(text || "").split("\n");
    if (lines.length < 2) return false;
    return /\|/.test(lines[0]) && /^\s*\|?[\s:|-]*-{3,}/.test(lines[1]);
  }

  function elementsTouchingRange(root, range, selector) {
    if (!root || !range || !selector) return [];
    return [...root.querySelectorAll(selector)].filter((el) => {
      try { return range.intersectsNode(el); } catch (_) { return false; }
    });
  }

  function rangeCoversElement(range, el) {
    if (!range || !el) return false;
    const bound = document.createRange();
    try { bound.selectNodeContents(el); } catch (_) { return false; }
    let start = 0;
    let end = 0;
    try {
      start = range.compareBoundaryPoints(Range.START_TO_START, bound);
      end = range.compareBoundaryPoints(Range.END_TO_END, bound);
    } catch (_) {
      return false;
    }
    if (start <= 0 && end >= 0) return true;
    const host = range.commonAncestorContainer;
    const hostEl = host?.nodeType === 1 ? host : host?.parentElement;
    if (!hostEl || (hostEl !== el && !el.contains(hostEl))) return false;
    if (start < 0 || end > 0) return false;
    const selected = String(range.toString() || "").replace(/\s+/g, "");
    const clone = el.cloneNode(true);
    scrubPreviewCopyClone(clone);
    const all = String(clone.textContent || "").replace(/\s+/g, "");
    return selected.length > 0 && selected === all;
  }

  function rangeStaysInElement(range, el) {
    if (!range || !el) return false;
    const contains = (node) => node === el || el.contains(node);
    if (contains(range.startContainer) && contains(range.endContainer)) return true;
    if (range.startContainer !== el.parentElement || range.endContainer !== el.parentElement) return false;
    try {
      const bound = document.createRange();
      bound.selectNode(el);
      return range.compareBoundaryPoints(Range.START_TO_START, bound) >= 0
        && range.compareBoundaryPoints(Range.END_TO_END, bound) <= 0;
    } catch (_) {
      return false;
    }
  }

  function sourceMarkdownForTable(source, root, table) {
    if (!table || typeof splitMdBlocks !== "function") return "";
    const mdBlocks = splitMdBlocks(source);
    const blocks = typeof topLevelBlocks === "function" ? topLevelBlocks(root) : [];
    const host = typeof closestTopBlock === "function" ? closestTopBlock(table, root) : null;
    if (host && blocks.length && mdBlocks.length === blocks.length) {
      const idx = blocks.indexOf(host);
      if (idx >= 0 && isPipeTableMarkdown(mdBlocks[idx]?.text)) return mdBlocks[idx].text;
    }
    const anchor = flattenTableCopyAnchor(table);
    if (!anchor) return "";
    const hit = mdBlocks.find((b) => isPipeTableMarkdown(b.text) && tableMarkdownMatchesAnchor(b.text, anchor));
    return hit?.text || "";
  }

  function cellCopyMarkdown(cell) {
    const clone = cell.cloneNode(true);
    scrubPreviewCopyClone(clone);
    const md = markdownFromPreviewHtml(clone.innerHTML);
    const text = String(md || clone.textContent || "").replace(/\s+/g, " ").trim();
    return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
  }

  function markdownFromCellSelection(cells) {
    const rows = [];
    for (const cell of cells) {
      const tr = cell.closest("tr");
      if (!tr) continue;
      let row = rows.find((item) => item.tr === tr);
      if (!row) {
        row = { tr, cells: [] };
        rows.push(row);
      }
      if (!row.cells.includes(cell)) row.cells.push(cell);
    }
    if (!rows.length) return "";
    const width = Math.max(...rows.map((row) => row.cells.length));
    if (width < 1) return "";
    const lines = rows.map((row) => {
      const vals = row.cells.map(cellCopyMarkdown);
      while (vals.length < width) vals.push("");
      return `| ${vals.join(" | ")} |`;
    });
    const sep = `| ${Array.from({ length: width }, () => "---").join(" | ")} |`;
    return [lines[0], sep, ...lines.slice(1)].join("\n");
  }

  function markdownFromPreviewTable(source, root, range) {
    if (!root || !range) return "";
    const tables = elementsTouchingRange(root, range, "table");
    if (tables.length !== 1) return "";
    const table = tables[0];
    if (!rangeStaysInElement(range, table)) return "";
    const cells = elementsTouchingRange(table, range, "th, td");
    if (cells.length <= 1) return "";
    const all = table.querySelectorAll("th, td").length;
    const whole = cells.length === all || rangeCoversElement(range, table);
    if (whole) {
      const fromSource = sourceMarkdownForTable(source, root, table);
      if (fromSource) return fromSource;
      const fromHtml = markdownFromPreviewHtml(table.outerHTML);
      if (isPipeTableMarkdown(fromHtml)) return fromHtml;
    }
    return markdownFromCellSelection(cells);
  }

  function flattenTableCopyAnchor(table) {
    if (!table) return "";
    return [...table.querySelectorAll("th, td")]
      .map((cell) => String(cell.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\t");
  }

  function tableMarkdownMatchesAnchor(md, anchor) {
    const cells = String(anchor || "").split("\t").filter(Boolean);
    if (!cells.length) return false;
    const compact = String(md || "").replace(/\s+/g, " ");
    return cells.every((cell) => compact.includes(cell.replace(/\s+/g, " ")));
  }

  function previewBlockTouched(range, block) {
    let clipped = null;
    try { clipped = clipRangeToElement(block, range); } catch (_) { clipped = null; }
    const overlap = String(clipped?.toString() || "").replace(/\s+/g, "");
    if (overlap) return true;
    const structural = block.querySelector?.("table, img, pre, .katex, .katex-display");
    if (!structural) return false;
    try {
      return range.intersectsNode(block)
        && (rangeCoversElement(range, block) || rangeCoversElement(range, structural) || range.intersectsNode(structural));
    } catch (_) {
      return false;
    }
  }

  function markdownFromPreviewBlocks(source, root, range) {
    if (typeof topLevelBlocks !== "function" || typeof splitMdBlocks !== "function") return "";
    const blocks = topLevelBlocks(root);
    const mdBlocks = splitMdBlocks(source);
    if (!blocks.length || mdBlocks.length !== blocks.length) return "";
    const hit = [];
    for (let i = 0; i < blocks.length; i += 1) {
      if (!previewBlockTouched(range, blocks[i])) continue;
      if (!rangeCoversElement(range, blocks[i])) return "";
      hit.push(i);
    }
    if (!hit.length) return "";
    for (let i = 1; i < hit.length; i += 1) {
      if (hit[i] !== hit[i - 1] + 1) return "";
    }
    return mdBlocks.slice(hit[0], hit[hit.length - 1] + 1).map((b) => b.text).join("\n\n");
  }

  const COPY_FORMAT_SELECTOR = [
    "strong", "b", "em", "i", "del", "s", "strike", "code", "a", "img",
    "sub", "sup", "mark", "kbd", "table", "pre", "ul", "ol", "li",
    "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
    ".katex", ".katex-display", ".language-math", "[data-math]",
  ].join(", ");

  function visibleCopyNodes(box) {
    return [...box.childNodes].filter((node) => {
      if (node.nodeType === 3) return /\S/.test(node.textContent || "");
      if (node.nodeType !== 1) return false;
      return !node.matches?.("br");
    });
  }

  function isPlainTextSelection(range) {
    let frag;
    try { frag = range.cloneContents(); } catch (_) { return true; }
    const box = document.createElement("div");
    box.appendChild(frag);
    scrubPreviewCopyClone(box);
    const nodes = visibleCopyNodes(box);
    if (nodes.length === 0) return true;
    if (nodes.length === 1 && nodes[0].nodeType === 3) return true;
    // 单独一个加粗、链接或行内代码，复制的是可见文字，不是它的 Markdown
    if (nodes.length === 1 && nodes[0].nodeType === 1) {
      const el = nodes[0];
      if (el.matches?.("img, table, pre, ul, ol, li, blockquote, h1, h2, h3, h4, h5, h6, hr, .katex, .katex-display")) {
        return false;
      }
      if (el.querySelector?.(COPY_FORMAT_SELECTOR)) return false;
      return true;
    }
    return false;
  }

  function markdownFromListItems(block, items) {
    const list = block.matches?.("ul, ol") ? block : block.querySelector?.(":scope > ul, :scope > ol");
    const tag = list?.tagName === "OL" ? "ol" : "ul";
    const wrap = document.createElement(tag);
    if (tag === "ol" && list) {
      const all = [...list.querySelectorAll(":scope > li")];
      const start = all.indexOf(items[0]);
      if (start > 0) wrap.setAttribute("start", String(start + 1));
    }
    items.forEach((li) => wrap.appendChild(li.cloneNode(true)));
    scrubPreviewCopyClone(wrap);
    return markdownFromPreviewHtml(wrap.outerHTML);
  }

  function markdownFromPartialStructure(root, range) {
    if (typeof topLevelBlocks !== "function") return "";
    const hit = topLevelBlocks(root).filter((block) => previewBlockTouched(range, block));
    if (hit.length !== 1 || rangeCoversElement(range, hit[0])) return "";
    const block = hit[0];
    const list = block.matches?.("ul, ol") ? block : block.querySelector?.(":scope > ul, :scope > ol");
    const items = list
      ? [...list.querySelectorAll(":scope > li")].filter((li) => {
        try { return range.intersectsNode(li); } catch (_) { return false; }
      })
      : [];
    if (items.length && items.every((li) => rangeCoversElement(range, li))) {
      return markdownFromListItems(list || block, items);
    }
    return "";
  }

  function plainCodeFragment(root, range) {
    const startPre = preFromBoundary(range.startContainer, range.startOffset, true);
    const endPre = preFromBoundary(range.endContainer, range.endOffset, false);
    if (!startPre || startPre !== endPre || !root.contains(startPre)) return false;
    if (rangeCoversElement(range, startPre)) return false;
    const code = startPre.querySelector("code");
    if (code && rangeCoversElement(range, code)) return false;
    return true;
  }

  function normalizeCodeText(text) {
    return String(text || "").replace(/\u200b/g, "").replace(/\r\n/g, "\n").replace(/\n+$/, "");
  }

  function codeTextKey(text) {
    return normalizeCodeText(text).replace(/^\n/, "");
  }

  function parseFenceBlock(text) {
    const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
    if (lines.length < 2) return null;
    const open = lines[0].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!open) return null;
    const mark = open[1][0];
    const len = open[1].length;
    let closeAt = lines.length;
    for (let i = 1; i < lines.length; i += 1) {
      const found = lines[i].match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (found && found[1][0] === mark && found[1].length >= len) {
        closeAt = i;
        break;
      }
    }
    if (closeAt >= lines.length) return null;
    const info = String(open[2] || "").trim();
    const token = info.split(/\s+/)[0] || "";
    const lang = token.split(String.fromCharCode(123))[0].replace(/,$/, "");
    return {
      lang,
      body: lines.slice(1, closeAt).join("\n"),
      raw: lines.slice(0, closeAt + 1).join("\n"),
    };
  }

  function canonicalCodeLang(lang) {
    const key = String(lang || "").trim().toLowerCase();
    const alias = {
      js: "javascript",
      javascript: "javascript",
      jsx: "javascript",
      ts: "typescript",
      typescript: "typescript",
      tsx: "typescript",
      py: "python",
      python: "python",
      sh: "bash",
      shell: "bash",
      bash: "bash",
      zsh: "bash",
      yml: "yaml",
      yaml: "yaml",
      md: "markdown",
      markdown: "markdown",
      html: "xml",
      svg: "xml",
      xml: "xml",
    };
    return alias[key] || key;
  }

  function fenceMarkdown(lang, body) {
    const info = String(lang || "").trim().split(/\s+/)[0] || "";
    const safe = /^[A-Za-z0-9_+#.-]*$/.test(info) ? info : "";
    const text = codeTextKey(body);
    let fence = "```";
    while (text.includes(fence) || safe.includes(fence)) fence += "`";
    return `${fence}${safe}\n${text}\n${fence}`;
  }

  function findSourceFence(source, codeNorm, langHint) {
    if (!codeNorm || typeof splitMdBlocks !== "function") return null;
    const hits = [];
    for (const block of splitMdBlocks(source)) {
      const fence = parseFenceBlock(block.text);
      if (!fence || codeTextKey(fence.body) !== codeNorm) continue;
      hits.push(fence);
    }
    if (!hits.length) return null;
    if (hits.length === 1) return hits[0];
    const hint = canonicalCodeLang(langHint);
    return hits.find((fence) => canonicalCodeLang(fence.lang) === hint) || hits[0];
  }

  function fencedMarkdownForCodeSelection(source, selected, codeText, langHint) {
    const selectedKey = codeTextKey(selected);
    if (!selectedKey) return "";
    const fence = findSourceFence(source, codeTextKey(codeText), langHint);
    if (fence && selectedKey === codeTextKey(fence.body)) return fence.raw;
    const domLang = String(langHint || "").trim().toLowerCase();
    const lang = fence
      ? fence.lang
      : (domLang === "plaintext" || domLang === "undefined" ? "" : langHint);
    return fenceMarkdown(lang, selectedKey);
  }

  function closestPre(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el) return null;
    if (el.tagName === "PRE") return el;
    return el.closest?.("pre") || null;
  }

  function preFromBoundary(container, offset, isStart) {
    if (!container) return null;
    if (container.nodeType === 3) return closestPre(container);
    if (container.nodeType !== 1) return null;
    const index = isStart ? offset : offset - 1;
    const child = index >= 0 ? container.childNodes[index] : null;
    if (child) {
      const fromChild = closestPre(child);
      if (fromChild) return fromChild;
    }
    return closestPre(container);
  }

  function clipRangeToElement(el, range) {
    if (!el || !range) return null;
    const clipped = range.cloneRange();
    const bound = document.createRange();
    bound.selectNodeContents(el);
    try {
      if (clipped.compareBoundaryPoints(Range.START_TO_START, bound) < 0) {
        clipped.setStart(bound.startContainer, bound.startOffset);
      }
      if (clipped.compareBoundaryPoints(Range.END_TO_END, bound) > 0) {
        clipped.setEnd(bound.endContainer, bound.endOffset);
      }
    } catch (_) {
      return null;
    }
    if (clipped.collapsed) return null;
    return clipped;
  }

  function codeLanguage(pre, code) {
    const names = `${code?.className || ""} ${pre?.className || ""}`.split(/\s+/);
    for (const name of names) {
      const found = /^(?:language|lang)-([A-Za-z0-9_+-]+)$/.exec(name);
      if (!found) continue;
      const lang = found[1].toLowerCase();
      if (!lang || lang === "undefined" || lang === "plaintext" || lang === "hljs") continue;
      return found[1];
    }
    return "";
  }

  function skipPreviewCodePre(pre) {
    if (!pre || !pre.querySelector?.("code")) return true;
    if (pre.classList?.contains("vditor-ir__marker--pre")) return true;
    if (pre.closest?.(".vditor-ir__marker--pre, .language-mermaid, .molan-mermaid-shell")) return true;
    const lang = codeLanguage(pre, pre.querySelector("code")).toLowerCase();
    if (lang === "mermaid" || lang === "math" || lang === "katex") return true;
    return !!pre.querySelector(".language-mermaid, .language-math, .katex, .katex-display");
  }

  function codeBodyText(code) {
    if (!code) return "";
    const clone = code.cloneNode(true);
    clone.querySelectorAll(".vditor-copy, button, .hljs-ln-numbers").forEach((el) => el.remove());
    return clone.textContent || "";
  }

  function markdownFromPreviewCode(source, root, range) {
    if (!root || !range || range.collapsed) return "";
    const startPre = preFromBoundary(range.startContainer, range.startOffset, true);
    const endPre = preFromBoundary(range.endContainer, range.endOffset, false);
    if (!startPre || startPre !== endPre || !root.contains(startPre) || skipPreviewCodePre(startPre)) return "";
    const code = startPre.querySelector(":scope > code") || startPre.querySelector("code");
    if (!code) return "";
    const clipped = clipRangeToElement(code, range);
    if (!clipped) return "";
    if (!rangeCoversElement(range, code) && !rangeCoversElement(range, startPre)) return "";
    return fencedMarkdownForCodeSelection(
      source,
      clipped.toString(),
      codeBodyText(code),
      codeLanguage(startPre, code),
    );
  }

  function selectionHasImage(range) {
    try {
      const box = document.createElement("div");
      box.appendChild(range.cloneContents());
      return !!box.querySelector("img");
    } catch (_) {
      return false;
    }
  }

  function markdownFromPreviewSelection(root, range, source) {
    if (!root || !range) return "";
    const clipped = typeof clipRangeToRoot === "function" ? clipRangeToRoot(root, range) : range;
    const visible = String(clipped.toString() || "");
    if (!visible.replace(/\s+/g, "") && !selectionHasImage(clipped)) return "";

    if (rangeCoversElement(clipped, root)) {
      const full = String(source || "").replace(/^\n+/, "").replace(/\n+$/, "");
      if (full) return full;
    }

    // 代码块里拖一段，复制可见文本；整块才带围栏
    if (plainCodeFragment(root, clipped)) return "";

    const mathHosts = mathHostsInRange(root, clipped);
    if (mathHosts.length === 1 && selectionIsMostlyMath(clipped, mathHosts[0])) {
      return markdownFromPreviewMath(source, root, clipped) || "";
    }

    const fromTable = markdownFromPreviewTable(source, root, clipped);
    if (fromTable) return fromTable;

    const fromCode = markdownFromPreviewCode(source, root, clipped);
    if (fromCode) return fromCode;

    const fromBlocks = markdownFromPreviewBlocks(source, root, clipped);
    if (fromBlocks) return fromBlocks;

    const fromPartial = markdownFromPartialStructure(root, clipped);
    if (fromPartial) return fromPartial;

    // 一段里的纯文字不改写成 Markdown。跨元素、多种格式仍保留标记
    if (isPlainTextSelection(clipped)) return "";

    const temp = document.createElement("div");
    try {
      temp.appendChild(clipped.cloneContents());
    } catch (_) {
      return "";
    }
    scrubPreviewCopyClone(temp);
    return markdownFromPreviewHtml(temp.innerHTML) || "";
  }

  function writePreviewCopy(text, event) {
    const value = String(text ?? "");
    if (!value) return;
    try {
      event?.clipboardData?.setData("text/plain", value);
    } catch (_) { /* ignore */ }
    writeCutClipboard(value);
  }

  function performPreviewCopy(getRoot, isPreviewing, getMarkdown, event) {
    const now = Date.now();
    if (now - copyGuardAt < 80) return "repeat";
    if (!isPreviewing?.()) return "skip";
    const field = document.activeElement;
    if (field) {
      const tag = field.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || field.isContentEditable) return "skip";
    }
    const root = getRoot?.();
    const sel = window.getSelection();
    if (!root || !sel || !sel.rangeCount || sel.isCollapsed) return "skip";
    const range = sel.getRangeAt(0);
    if (typeof rangeTouchesRoot === "function" && !rangeTouchesRoot(root, range)) return "skip";
    const md = markdownFromPreviewSelection(root, range, getMarkdown?.() || "");
    if (!md) return "skip";
    // 与浏览器默认纯文本相同则不必拦截（避免多余 host 写剪贴板）
    if (md === range.toString()) return "skip";
    writePreviewCopy(md, event);
    copyGuardAt = now;
    return "copy";
  }

  function bindPreviewCopy(getRoot, isPreviewing, getMarkdown) {
    if (bindPreviewCopy.bound) return;
    bindPreviewCopy.bound = true;
    document.addEventListener("copy", (event) => {
      const result = performPreviewCopy(getRoot, isPreviewing, getMarkdown, event);
      if (result === "skip") return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
