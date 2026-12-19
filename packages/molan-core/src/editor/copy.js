  /* --- copy: 选中的文字按原样复制；全选、表格、公式才写成 Markdown。text/plain + text/html 并存：表格 HTML 给 Excel，其余 HTML 给在线文档 --- */
  let previewCopyLute = null;
  let copyGuardAt = 0;

  function getPreviewCopyLute() {
    if (previewCopyLute) return previewCopyLute;
    if (typeof global.Lute?.New === "function") {
      try {
        previewCopyLute = global.Lute.New();
        if (typeof previewCopyLute.SetMark === "function") previewCopyLute.SetMark(true);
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

  function groupCellsByRow(cells) {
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
    return rows;
  }

  function cellCopyMarkdown(cell) {
    const clone = cell.cloneNode(true);
    scrubPreviewCopyClone(clone);
    const md = markdownFromPreviewHtml(clone.innerHTML);
    const text = String(md || clone.textContent || "").replace(/\s+/g, " ").trim();
    return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
  }

  function markdownFromCellSelection(cells) {
    const rows = groupCellsByRow(cells);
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

  function cellPlainText(cell) {
    const clone = cell.cloneNode(true);
    scrubPreviewCopyClone(clone);
    clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    return String(clone.textContent || "").replace(/\u00a0/g, " ").trim();
  }

  function htmlTableFromCells(cells) {
    const rows = groupCellsByRow(cells);
    if (!rows.length) return "";
    const body = rows.map((row) => `<tr>${row.cells.map((cell) => {
      const tag = cell.tagName === "TH" ? "th" : "td";
      const col = Number(cell.getAttribute("colspan") || 0);
      const span = Number(cell.getAttribute("rowspan") || 0);
      const attrs = `${col > 1 ? ` colspan="${col}"` : ""}${span > 1 ? ` rowspan="${span}"` : ""}`;
      const text = String(cellPlainText(cell) || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
      return `<${tag}${attrs}>${text}</${tag}>`;
    }).join("")}</tr>`).join("");
    return `<html><head><meta charset="utf-8"></head><body><table>${body}</table></body></html>`;
  }

  function tableCellsForCopy(table, range) {
    const cells = elementsTouchingRange(table, range, "th, td");
    if (cells.length <= 1) return null;
    const all = table.querySelectorAll("th, td").length;
    const whole = cells.length === all || rangeCoversElement(range, table);
    return whole ? [...table.querySelectorAll("th, td")] : cells;
  }

  function previewTableSelection(root, range) {
    if (!root || !range) return null;
    const tables = elementsTouchingRange(root, range, "table");
    if (tables.length !== 1 || !rangeStaysInElement(range, tables[0])) return null;
    const cells = tableCellsForCopy(tables[0], range);
    return cells ? { table: tables[0], cells } : null;
  }

  function htmlFromPreviewTable(root, range) {
    const hit = previewTableSelection(root, range);
    return hit ? htmlTableFromCells(hit.cells) : "";
  }

  function wrapClipboardHtml(bodyHtml) {
    const inner = String(bodyHtml || "").trim();
    if (!inner) return "";
    return `<html><head><meta charset="utf-8"></head><body>${inner}</body></html>`;
  }

  function htmlFromPreviewSelection(root, range) {
    if (!root || !range) return "";
    const clipped = typeof clipRangeToRoot === "function" ? clipRangeToRoot(root, range) : range;
    if (previewCopySkipsMermaidHtml(root, clipped)) return "";
    const tableHtml = htmlFromPreviewTable(root, clipped);
    if (tableHtml) return tableHtml;

    if (rangeCoversElement(clipped, root)) {
      const clone = root.cloneNode(true);
      scrubPreviewCopyClone(clone);
      return wrapClipboardHtml(clone.innerHTML);
    }

    const box = document.createElement("div");
    try { box.appendChild(clipped.cloneContents()); } catch (_) { return ""; }
    scrubPreviewCopyClone(box);
    const inner = String(box.innerHTML || "").trim();
    if (!inner && !box.querySelector("img")) return "";
    return wrapClipboardHtml(inner);
  }

  function markdownFromPreviewTable(source, root, range) {
    const hit = previewTableSelection(root, range);
    if (!hit) return "";
    const { table, cells } = hit;
    const whole = cells.length === table.querySelectorAll("th, td").length || rangeCoversElement(range, table);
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

  function selectionHasImage(range) {
    try {
      const box = document.createElement("div");
      box.appendChild(range.cloneContents());
      return !!box.querySelector("img");
    } catch (_) {
      return false;
    }
  }

  function visibleSelectionText(range) {
    const raw = String(range?.toString() || "").replace(/\u200b/g, "");
    let frag;
    try { frag = range.cloneContents(); } catch (_) { return raw; }
    const box = document.createElement("div");
    box.appendChild(frag);
    const chrome = box.querySelector([
      ".molan-diagram-toolbar",
      ".molan-ask-section",
      ".molan-block-insert",
      ".molan-insert-menu",
      ".molan-feedback",
      ".vditor-copy",
      ".vditor-speech",
      ".hljs-ln-numbers",
      "button",
      "audio",
      "video",
    ].join(", "));
    if (!chrome) return raw;
    scrubPreviewCopyClone(box);
    box.querySelectorAll(".hljs-ln-numbers").forEach((el) => el.remove());
    return String(box.textContent || "").replace(/\u200b/g, "").replace(/^\n+|\n+$/g, "") || raw;
  }

  function markdownFromPreviewSelection(root, range, source) {
    if (!root || !range) return "";
    const clipped = typeof clipRangeToRoot === "function" ? clipRangeToRoot(root, range) : range;
    const mermaidPlain = plainFromPreviewMermaid(root, clipped, source);
    if (mermaidPlain) return mermaidPlain;
    const visible = visibleSelectionText(clipped);
    const hasText = !!visible.replace(/\s+/g, "");
    if (!hasText && !selectionHasImage(clipped)) return "";

    if (rangeCoversElement(clipped, root)) {
      const full = String(source || "").replace(/^\n+/, "").replace(/\n+$/, "");
      if (full) return full;
    }

    if (hasText) {
      const mathHosts = mathHostsInRange(root, clipped);
      if (mathHosts.length === 1 && selectionIsMostlyMath(clipped, mathHosts[0])) {
        const tex = markdownFromPreviewMath(source, root, clipped);
        if (tex) return tex;
      }
      const fromTable = markdownFromPreviewTable(source, root, clipped);
      if (fromTable) return fromTable;
      // 选中的是啥就是啥，不把可见文字改写成带反引号或 ** 的 Markdown
      return visible;
    }

    const temp = document.createElement("div");
    try { temp.appendChild(clipped.cloneContents()); } catch (_) { return ""; }
    scrubPreviewCopyClone(temp);
    return markdownFromPreviewHtml(temp.innerHTML) || "";
  }

  function writeRichClipboard(text, html) {
    const clipboard = global.navigator?.clipboard;
    const Item = global.ClipboardItem;
    if (typeof clipboard?.write !== "function" || typeof Item !== "function") return;
    const payload = {
      "text/plain": new Blob([text], { type: "text/plain" }),
      "text/html": new Blob([html], { type: "text/html" }),
    };
    let item = null;
    try { item = new Item(payload, { unsanitized: ["text/html"] }); }
    catch (_) {
      try { item = new Item(payload); } catch (__) { return; }
    }
    clipboard.write([item]).catch(() => {});
  }

  function writePreviewCopy(text, event, html) {
    const value = String(text ?? "");
    if (!value) return;
    const rich = String(html || "");
    let wroteHtml = false;
    try {
      if (event?.clipboardData) {
        event.clipboardData.setData("text/plain", value);
        if (rich) {
          event.clipboardData.setData("text/html", rich);
          wroteHtml = true;
        }
      }
    } catch (_) { /* ignore */ }
    // writeText 只会留下纯文本，Excel 就又只看到 Markdown。
    if (wroteHtml) {
      writeRichClipboard(value, rich);
      return;
    }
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
    // 拦住默认复制，只留下 text/plain。否则选区里的 <code> 在粘贴时会变成反引号。
    const clipped = typeof clipRangeToRoot === "function" ? clipRangeToRoot(root, range) : range;
    writePreviewCopy(md, event, htmlFromPreviewSelection(root, clipped));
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
