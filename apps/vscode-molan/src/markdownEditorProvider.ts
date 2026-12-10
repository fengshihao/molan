import * as vscode from "vscode";
import type { HostToFrameMessage } from "@molan/protocol";
import {
  recordRecentViewColumn,
  resolveLinkTargetViewColumn,
} from "./link-target-column.mjs";
import { savePastedImageBeside } from "./savePastedImage.js";
import { usageEvent, usageNoteMarkdown } from "./usage.js";
import {
  asFrameMessage,
  buildMolanWebviewHtml,
  fileNameFromUri,
  getMolanLocalRoots,
  openRelativeLink,
  savePrintableHtml,
} from "./webviewHelpers.js";

export class MolanDocument implements vscode.CustomDocument {
  readonly uri: vscode.Uri;
  content: string;
  restoredFromBackup = false;
  private readonly _onDidDispose = new vscode.EventEmitter<void>();
  readonly onDidDispose = this._onDidDispose.event;

  constructor(uri: vscode.Uri, content: string) {
    this.uri = uri;
    this.content = content;
  }

  static async create(
    uri: vscode.Uri,
    backupId: string | undefined,
  ): Promise<MolanDocument> {
    const source = backupId ? vscode.Uri.parse(backupId) : uri;
    const data = await vscode.workspace.fs.readFile(source);
    const content = new TextDecoder("utf-8").decode(data);
    const document = new MolanDocument(uri, content);
    document.restoredFromBackup = Boolean(backupId);
    return document;
  }

  dispose(): void {
    this._onDidDispose.fire();
    this._onDidDispose.dispose();
  }
}

export class MolanEditorProvider implements vscode.CustomEditorProvider<MolanDocument> {
  static readonly viewType = "molan.markdownEditor";
  private static instance: MolanEditorProvider | undefined;

  private readonly _onDidChangeCustomDocument =
    new vscode.EventEmitter<vscode.CustomDocumentContentChangeEvent<MolanDocument>>();
  readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private readonly readPositionStore: ReadPositionStore;
  private recentViewColumns: number[] = [];

  static register(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new MolanEditorProvider(context);
    MolanEditorProvider.instance = provider;
    return vscode.window.registerCustomEditorProvider(
      MolanEditorProvider.viewType,
      provider,
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: false,
      },
    );
  }

  static postToActive(
    type:
      | "find"
      | "findNext"
      | "findPrev"
      | "openFeedback"
      | "formatBold"
      | "cut"
      | "undo"
      | "redo"
      | "formatItalic"
      | "formatLink"
      | "toggleMode"
      | "outlineToggle",
  ): boolean {
    const provider = MolanEditorProvider.instance;
    if (!provider) return false;
    for (const panel of provider.panels.values()) {
      if (panel.active) {
        void panel.webview.postMessage({ type });
        return true;
      }
    }
    return false;
  }

  constructor(private readonly context: vscode.ExtensionContext) {
    this.readPositionStore = new ReadPositionStore(context.workspaceState);
    this.noteViewColumn(vscode.window.tabGroups?.activeTabGroup?.viewColumn);
    this.noteViewColumn(vscode.window.activeTextEditor?.viewColumn);
    if (typeof vscode.window.tabGroups?.onDidChangeTabGroups === "function") {
      context.subscriptions.push(
        vscode.window.tabGroups.onDidChangeTabGroups(() => {
          this.noteViewColumn(vscode.window.tabGroups?.activeTabGroup?.viewColumn);
        }),
      );
    }
    if (typeof vscode.window.onDidChangeActiveTextEditor === "function") {
      context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor((editor) => {
          this.noteViewColumn(editor?.viewColumn);
        }),
      );
    }
  }

  private noteViewColumn(viewColumn: vscode.ViewColumn | undefined): void {
    this.recentViewColumns = recordRecentViewColumn(this.recentViewColumns, viewColumn);
  }

  async openCustomDocument(
    uri: vscode.Uri,
    openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken,
  ): Promise<MolanDocument> {
    const document = await MolanDocument.create(uri, openContext.backupId);
    if (document.restoredFromBackup) {
      queueMicrotask(() => this._onDidChangeCustomDocument.fire({ document }));
    }
    return document;
  }

  async resolveCustomEditor(
    document: MolanDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    const key = document.uri.toString();
    this.panels.set(key, webviewPanel);

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: getMolanLocalRoots(this.context.extensionUri, document.uri),
    };
    webviewPanel.webview.html = buildMolanWebviewHtml(this.context, webviewPanel.webview, {
      documentUri: document.uri,
    });

    const fileName = fileNameFromUri(document.uri);
    let ready = false;
    usageNoteMarkdown(key, document.content);

    const sendInit = () => {
      const msg: HostToFrameMessage = {
        type: "init",
        value: document.content,
        fileName,
        dirty: document.restoredFromBackup,
        readPosition: this.readPositionStore.get(document.uri),
      };
      void webviewPanel.webview.postMessage(msg);
    };

    const changeSub = webviewPanel.webview.onDidReceiveMessage(async (raw) => {
      const msg = asFrameMessage(raw);
      if (!msg) return;
      if (msg.type === "ready") {
        ready = true;
        sendInit();
        return;
      }
      if (msg.type === "change") {
        // Vditor setValue/getValue 往返可能规范化 Markdown；webview 已过滤，这里再挡一层。
        if (msg.value === document.content) return;
        document.content = msg.value;
        usageNoteMarkdown(key, document.content);
        this._onDidChangeCustomDocument.fire({ document });
        return;
      }
      if (msg.type === "usage") {
        usageEvent(msg.name);
        return;
      }
      if (msg.type === "previewChange") {
        if (msg.isPreview === false) usageEvent("edit");
        return;
      }
      if (msg.type === "wantEdit") {
        usageEvent("edit");
        return;
      }
      if (msg.type === "save") {
        await vscode.commands.executeCommand("workbench.action.files.save");
        return;
      }
      if (msg.type === "quickOpen") {
        await vscode.commands.executeCommand("workbench.action.quickOpen");
        return;
      }
      if (msg.type === "openRelative") {
        await openRelativeLink(document.uri, msg.value, MolanEditorProvider.viewType, {
          resolveViewColumn: (target) =>
            this.resolveLinkTargetColumn(document.uri, target, webviewPanel),
        });
        return;
      }
      if (msg.type === "openExternal") {
        await vscode.env.openExternal(vscode.Uri.parse(msg.value));
        return;
      }
      if (msg.type === "copyText") {
        await vscode.env.clipboard.writeText(msg.value);
        return;
      }
      if (msg.type === "saveReadPosition") {
        // 每份文档记一个阅读位置，关掉再打开时停在上次看到的地方
        void this.readPositionStore.set(document.uri, msg.value);
        return;
      }
      if (msg.type === "saveExport") {
        void savePrintableHtml(webviewPanel.webview, document.uri, msg);
        return;
      }
      if (msg.type === "savePastedImage") {
        const reply = async () => {
          const out: HostToFrameMessage = {
            type: "pastedImage",
            requestId: msg.requestId,
            markdown: "",
          };
          try {
            const bytes = Uint8Array.from(Buffer.from(msg.data, "base64"));
            out.markdown = await savePastedImageBeside(document.uri, msg.mime, bytes);
          } catch (err) {
            if (String(err).includes("need-saved-file")) {
              void vscode.window.showWarningMessage(
                "请先保存文档，才能把截图存到文件旁边。",
              );
            } else {
              void vscode.window.showWarningMessage("无法保存粘贴的截图。");
            }
          }
          void webviewPanel.webview.postMessage(out);
        };
        void reply();
        return;
      }
    });

    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.joinPath(document.uri, ".."), fileName),
    );
    const reloadIfClean = async () => {
      const panel = this.panels.get(key);
      if (!panel) return;
      const data = await vscode.workspace.fs.readFile(document.uri);
      const text = new TextDecoder("utf-8").decode(data);
      if (text === document.content) return;
      // 有未保存更改时不覆盖正在编辑的内容
      const dirty = vscode.window.tabGroups.all
        .flatMap((g) => g.tabs)
        .some((tab) => {
          const input = tab.input as { uri?: vscode.Uri } | undefined;
          return input?.uri?.toString() === key && tab.isDirty;
        });
      if (dirty) return;
      document.content = text;
      usageNoteMarkdown(key, text);
      if (ready) {
        const msg: HostToFrameMessage = {
          type: "setContent",
          value: text,
          fileName,
          dirty: false,
        };
        void panel.webview.postMessage(msg);
      }
    };
    watcher.onDidChange(() => { void reloadIfClean(); });

    webviewPanel.onDidDispose(() => {
      changeSub.dispose();
      watcher.dispose();
      this.panels.delete(key);
    });
  }

  async saveCustomDocument(
    document: MolanDocument,
    _cancellation: vscode.CancellationToken,
  ): Promise<void> {
    await this.writeFile(document.uri, document.content);
    const panel = this.panels.get(document.uri.toString());
    if (panel) {
      const msg: HostToFrameMessage = { type: "saved" };
      void panel.webview.postMessage(msg);
    }
  }

  async saveCustomDocumentAs(
    document: MolanDocument,
    destination: vscode.Uri,
    _cancellation: vscode.CancellationToken,
  ): Promise<void> {
    await this.writeFile(destination, document.content);
  }

  async revertCustomDocument(
    document: MolanDocument,
    _cancellation: vscode.CancellationToken,
  ): Promise<void> {
    const data = await vscode.workspace.fs.readFile(document.uri);
    document.content = new TextDecoder("utf-8").decode(data);
    const panel = this.panels.get(document.uri.toString());
    if (panel) {
      const msg: HostToFrameMessage = {
        type: "setContent",
        value: document.content,
        fileName: fileNameFromUri(document.uri),
        dirty: false,
      };
      void panel.webview.postMessage(msg);
    }
  }

  async backupCustomDocument(
    document: MolanDocument,
    context: vscode.CustomDocumentBackupContext,
    _cancellation: vscode.CancellationToken,
  ): Promise<vscode.CustomDocumentBackup> {
    await this.writeFile(context.destination, document.content);
    return {
      id: context.destination.toString(),
      delete: async () => {
        try {
          await vscode.workspace.fs.delete(context.destination);
        } catch {
          /* ignore */
        }
      },
    };
  }

  private async writeFile(uri: vscode.Uri, text: string): Promise<void> {
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));
  }
  private resolveLinkTargetColumn(
    from: vscode.Uri,
    target: vscode.Uri,
    webviewPanel: vscode.WebviewPanel,
  ): vscode.ViewColumn | undefined {
    const sourceColumn = this.findPanelViewColumn(webviewPanel, from);
    const tabGroups = vscode.window.tabGroups.all.map((group) => ({
      viewColumn: group.viewColumn,
      tabUris: group.tabs
        .map((tab) => {
          const input = tab.input as { uri?: vscode.Uri } | undefined;
          return input?.uri?.toString() ?? "";
        })
        .filter(Boolean),
    }));
    const column = resolveLinkTargetViewColumn({
      sourceColumn,
      sourceUri: from.toString(),
      targetUri: target.toString(),
      tabGroups,
      recentViewColumns: this.recentViewColumns,
    });
    return column as vscode.ViewColumn | undefined;
  }

  private findPanelViewColumn(
    webviewPanel: vscode.WebviewPanel,
    sourceUri: vscode.Uri,
  ): number | undefined {
    if (typeof webviewPanel.viewColumn === "number" && webviewPanel.viewColumn > 0) {
      return webviewPanel.viewColumn;
    }
    const key = sourceUri.toString();
    for (const group of vscode.window.tabGroups.all) {
      const matched = group.tabs.some((tab) => {
        const input = tab.input as { uri?: vscode.Uri; viewType?: string } | undefined;
        return input?.uri?.toString() === key && input?.viewType === MolanEditorProvider.viewType;
      });
      if (matched && group.viewColumn > 0) {
        return group.viewColumn;
      }
    }
    return undefined;
  }
}

/** 每份文档的阅读位置：存 workspaceState，关掉再打开时停在上次看到的地方 */
class ReadPositionStore {
  constructor(private readonly state: vscode.Memento) {}

  private key(uri: vscode.Uri): string {
    return `molan.readPosition:${uri.toString()}`;
  }

  get(uri: vscode.Uri): string | undefined {
    const value = this.state.get<string>(this.key(uri));
    return typeof value === "string" && value ? value : undefined;
  }

  set(uri: vscode.Uri, value: string): Thenable<void> {
    return this.state.update(this.key(uri), value);
  }
}
