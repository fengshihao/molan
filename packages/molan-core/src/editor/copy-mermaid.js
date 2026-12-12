  /* --- copy-mermaid: 预览里复制流程图时贴回 Mermaid 源码（飞书文本绘图等可编辑） --- */
  function mermaidHostsInRange(root, range) {
    if (!root || !range) return [];
    const all = typeof mermaidDisplayHosts === "function" ? mermaidDisplayHosts(root) : [];
    const hit = all.filter((host) => {
      try { return range.intersectsNode(host); } catch (_) { return false; }
    });
    return hit.filter((el) => !hit.some((other) => other !== el && other.contains(el)));
  }

  function rangeWithinMermaidHost(range, host) {
    if (!range || !host) return false;
    const contains = (node) => node && (node === host || host.contains(node));
    return contains(range.startContainer) && contains(range.endContainer);
  }

  function selectionIsMostlyMermaid(range, host) {
    if (!range || !host) return false;
    if (rangeCoversElement(range, host) || rangeWithinMermaidHost(range, host)) return true;
    try {
      const box = document.createElement("div");
      box.appendChild(range.cloneContents());
      box.querySelectorAll("svg, .molan-diagram-toolbar, button, .vditor-copy").forEach((el) => el.remove());
      return String(box.textContent || "").replace(/\s+/g, "").length <= 2;
    } catch (_) {
      return false;
    }
  }

  function mermaidSourceForHost(host, source) {
    if (typeof getMermaidSourceNear === "function") {
      const near = getMermaidSourceNear(host);
      if (near) return near;
    }
    if (typeof getMermaidShellIndex === "function" && typeof extractMermaidSources === "function") {
      const idx = getMermaidShellIndex(host);
      const sources = extractMermaidSources(source);
      if (idx >= 0 && sources[idx]) return sources[idx];
      if (sources.length === 1) return sources[0];
    }
    return "";
  }

  function plainFromPreviewMermaid(root, range, source) {
    if (!root || !range || range.collapsed) return "";
    const clipped = typeof clipRangeToRoot === "function" ? clipRangeToRoot(root, range) : range;
    const hosts = mermaidHostsInRange(root, clipped);
    if (hosts.length !== 1) return "";
    const host = hosts[0];
    if (!selectionIsMostlyMermaid(clipped, host)) return "";
    return mermaidSourceForHost(host, source);
  }

  function previewCopySkipsMermaidHtml(root, range) {
    if (!root || !range) return false;
    const clipped = typeof clipRangeToRoot === "function" ? clipRangeToRoot(root, range) : range;
    const hosts = mermaidHostsInRange(root, clipped);
    return hosts.length === 1 && selectionIsMostlyMermaid(clipped, hosts[0]);
  }