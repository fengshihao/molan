import * as vscode from "vscode";
import {
  filesystemPathFromWebviewHref,
  isMarkdownHref,
  renderHostHtml,
  splitLocalLink,
} from "@molan/host";
import type { FrameToHostMessage, HostToFrameMessage } from "@molan/protocol";

const MARKDOWN_EXT_RE = /\.(md|markdown|mdown|mdx)$/i;

export function isMarkdownUri(uri: vscode.Uri): boolean {
  return MARKDOWN_EXT_RE.test(uri.path);
}

export function asFrameMessage(raw: unknown): FrameToHostMessage | null {
  if (!raw || typeof raw !== "object" || !("type" in raw)) return null;
  const type = (raw as { type?: unknown }).type;
  if (typeof type !== "string") return null;
  return raw as FrameToHostMessage;
}

export function fileNameFromUri(uri: vscode.Uri): string {
  const parts = uri.path.split("/");
  return parts[parts.length - 1] || uri.path;
}

export function getMolanLocalRoots(
  extensionUri: vscode.Uri,
  documentUri?: vscode.Uri,
): vscode.Uri[] {
  const roots = [vscode.Uri.joinPath(extensionUri, "media")];
  if (vscode.workspace.workspaceFolders?.length) {
    roots.push(...vscode.workspace.workspaceFolders.map((folder) => folder.uri));
  }
  if (documentUri) {
    roots.push(vscode.Uri.joinPath(documentUri, ".."));
  }
  return roots;
}

export function buildMolanWebviewHtml(
  context: vscode.ExtensionContext,
  webview: vscode.Webview,
  options: {
    documentUri?: vscode.Uri;
    statusRight?: string;
    readOnlyPreview?: boolean;
  } = {},
): string {
  const nonce = getNonce();
  const media = vscode.Uri.joinPath(context.extensionUri, "media");
  const vditorRoot = vscode.Uri.joinPath(media, "vditor");
  const molanCss = webview.asWebviewUri(vscode.Uri.joinPath(media, "molan.css"));
  const vditorCss = webview.asWebviewUri(vscode.Uri.joinPath(vditorRoot, "dist", "index.css"));
  const vditorMethodJs = webview.asWebviewUri(vscode.Uri.joinPath(vditorRoot, "dist", "method.min.js"));
  const vditorLuteJs = webview.asWebviewUri(vscode.Uri.joinPath(vditorRoot, "dist", "js", "lute", "lute.min.js"));
  const vditorIconsJs = webview.asWebviewUri(vscode.Uri.joinPath(vditorRoot, "dist", "js", "icons", "ant.js"));
  const editorJs = webview.asWebviewUri(vscode.Uri.joinPath(media, "molan-editor.js").with({
    query: "v=20261111c",
  }));
  const bridgeJs = webview.asWebviewUri(vscode.Uri.joinPath(media, "vscode-bridge.js"));
  const vditorCdn = webview.asWebviewUri(vditorRoot).toString();
  const linkBase = options.documentUri
    ? `${webview.asWebviewUri(vscode.Uri.joinPath(options.documentUri, "..")).toString()}/`
    : "";
  const csp = [
    `default-src 'none'`,
    `img-src ${webview.cspSource} data: blob: https: http:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource} data:`,
    `script-src ${webview.cspSource} 'nonce-${nonce}' 'unsafe-eval'`,
    `connect-src ${webview.cspSource}`,
    `worker-src ${webview.cspSource} blob:`,
    `child-src blob:`,
  ].join("; ");

  const html = renderHostHtml({
    variant: "vscode",
    nonce,
    csp,
    defaultTheme: "night",
    statusRight: options.statusRight ?? "VS Code · 写回原文件",
    feedback: {
      extensionVersion: String(context.extension.packageJSON.version ?? ""),
      editorVersion: vscode.version,
    },
    assets: {
      molanCss: molanCss.toString(),
      vditorCss: vditorCss.toString(),
      vditorMethodJs: vditorMethodJs.toString(),
      vditorLuteJs: vditorLuteJs.toString(),
      vditorIconsJs: vditorIconsJs.toString(),
      editorJs: editorJs.toString(),
      bridgeJs: bridgeJs.toString(),
      vditorCdn,
      linkBase,
    },
  });

  if (!options.readOnlyPreview) return html;

  const sidePreviewStyle = `<style>
    #modeBtn,
    #sourceViewPrefs,
    .molan-block-insert,
    .molan-insert-menu,
    .molan-format-bar {
      display: none !important;
    }
  </style>`;

  return html
    .replace("</head>", `${sidePreviewStyle}\n</head>`)
    .replace('<body class="molan-host-vscode">', '<body class="molan-host-vscode is-readonly">');
}

export async function openRelativeLink(
  from: vscode.Uri,
  href: string,
  markdownViewType?: string,
  openOptions?: {
    viewColumn?: vscode.ViewColumn;
    resolveViewColumn?: (target: vscode.Uri) => vscode.ViewColumn | undefined;
  },
): Promise<void> {
  const { path, location } = splitLocalLink(href);
  const target = resolveLocalTarget(from, path);
  if (!target) return;
  try {
    await vscode.workspace.fs.stat(target);
  } catch {
    void vscode.window.showWarningMessage(`找不到「${fileNameFromUri(target)}」`);
    return;
  }
  const viewColumn = openOptions?.resolveViewColumn?.(target) ?? openOptions?.viewColumn;
  if (markdownViewType && isMarkdownHref(target.path)) {
    if (target.toString() === from.toString()) return;
    if (typeof viewColumn === "number") {
      await vscode.commands.executeCommand("vscode.openWith", target, markdownViewType, viewColumn);
    } else {
      await vscode.commands.executeCommand("vscode.openWith", target, markdownViewType);
    }
    return;
  }
  const options: vscode.TextDocumentShowOptions = {};
  if (typeof viewColumn === "number") {
    options.viewColumn = viewColumn;
  }
  if (location) {
    options.selection = new vscode.Range(
      location.line - 1,
      location.column - 1,
      location.endLine - 1,
      location.endColumn - 1,
    );
  }
  await vscode.commands.executeCommand("vscode.open", target, options);
}

function resolveLocalTarget(from: vscode.Uri, pathPart: string): vscode.Uri | null {
  const path = pathPart.trim();
  if (!path || path === "." || path === "./") return null;
  if (/^file:/i.test(path)) {
    try {
      return vscode.Uri.parse(path);
    } catch {
      return null;
    }
  }
  if (/^https?:/i.test(path)) {
    const fsPath = filesystemPathFromWebviewHref(path);
    return fsPath ? vscode.Uri.file(fsPath) : null;
  }
  if (/^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("/")) {
    const fsPath = /^\/[a-zA-Z]:[\\/]/.test(path) ? path.slice(1) : path;
    return vscode.Uri.file(fsPath);
  }
  const segments = path
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment && segment !== ".")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  if (!segments.length) return null;
  return vscode.Uri.joinPath(from, "..", ...segments);
}

function safeExportFileName(name: string): string {
  const base = String(name || "document.html").split(/[/\\]/).pop() || "document.html";
  const cleaned = base.replace(/[\\/:*?"<>|]+/g, "_").replace(/^\.+/, "").trim() || "document.html";
  return cleaned.toLowerCase().endsWith(".html") ? cleaned : `${cleaned}.html`;
}

function defaultExportUri(documentUri: vscode.Uri | undefined, filename: string): vscode.Uri {
  const beside =
    documentUri && (documentUri.scheme === "file" || documentUri.scheme === "vscode-remote")
      ? vscode.Uri.joinPath(documentUri, "..")
      : vscode.workspace.workspaceFolders?.[0]?.uri;
  if (beside) return vscode.Uri.joinPath(beside, filename);
  return vscode.Uri.file(filename);
}

export async function savePrintableHtml(
  webview: vscode.Webview,
  documentUri: vscode.Uri | undefined,
  msg: Extract<FrameToHostMessage, { type: "saveExport" }>,
): Promise<void> {
  const reply = (status: "saved" | "cancelled" | "failed", path = "") => {
    const out: HostToFrameMessage = {
      type: "savedExport",
      requestId: msg.requestId,
      status,
      path,
    };
    void webview.postMessage(out);
  };
  try {
    const filename = safeExportFileName(msg.filename);
    const target = await vscode.window.showSaveDialog({
      defaultUri: defaultExportUri(documentUri, filename),
      filters: { HTML: ["html"] },
      saveLabel: "保存网页",
      title: "保存可打印网页",
    });
    if (!target) {
      reply("cancelled");
      return;
    }
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(msg.text));
    const label = target.fsPath || target.path;
    reply("saved", label);
    const reveal = "在文件管理器中显示";
    const actions = target.scheme === "file" ? [reveal] : [];
    const choice = await vscode.window.showInformationMessage(`已保存网页：${label}`, ...actions);
    if (choice === reveal) {
      await vscode.commands.executeCommand("revealFileInOS", target);
    }
  } catch {
    reply("failed");
    void vscode.window.showWarningMessage("无法保存网页。");
  }
}

function getNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let nonce = "";
  for (let i = 0; i < 32; i += 1) {
    nonce += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return nonce;
}
