import * as vscode from "vscode";
import type { HostToFrameMessage } from "@molan/protocol";
import { usageEvent } from "./usage.js";
import {
  asFrameMessage,
  buildMolanWebviewHtml,
  fileNameFromUri,
  getMolanLocalRoots,
  isMarkdownUri,
  openRelativeLink,
  savePrintableHtml,
} from "./webviewHelpers.js";

const EMPTY_PREVIEW_MARKDOWN = `# 墨览侧边栏预览

打开任意 Markdown 文件，即可在此实时预览。`;

function isMarkdownDocument(doc: vscode.TextDocument): boolean {
  return doc.languageId === "markdown" || doc.languageId === "mdx" || isMarkdownUri(doc.uri);
}

export function getActiveMarkdownUri(): vscode.Uri | undefined {
  const active = vscode.window.activeTextEditor?.document;
  if (active && isMarkdownDocument(active)) {
    return active.uri;
  }
  const tab = vscode.window.tabGroups.activeTabGroup.tabs.find((item) => item.isActive);
  const input = tab?.input as { uri?: vscode.Uri } | undefined;
  if (input?.uri && isMarkdownUri(input.uri)) {
    return input.uri;
  }
  return undefined;
}

function dirKey(uri?: vscode.Uri): string {
  return uri ? vscode.Uri.joinPath(uri, "..").toString() : "";
}

export class MolanSidePreviewProvider implements vscode.WebviewViewProvider {
  static readonly viewType = "molan.sidePreview";

  private view?: vscode.WebviewView;
  private ready = false;
  private currentUri?: vscode.Uri;
  private currentDirKey = "";
  private updateTimer?: ReturnType<typeof setTimeout>;
  private syncSeq = 0;

  static register(context: vscode.ExtensionContext): {
    provider: MolanSidePreviewProvider;
    disposable: vscode.Disposable;
  } {
    const provider = new MolanSidePreviewProvider(context);
    const disposables: vscode.Disposable[] = [
      vscode.window.registerWebviewViewProvider(MolanSidePreviewProvider.viewType, provider, {
        webviewOptions: { retainContextWhenHidden: true },
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (!editor || !isMarkdownDocument(editor.document)) return;
        provider.currentUri = editor.document.uri;
        if (provider.view?.visible) {
          void provider.sync(editor.document.uri);
        }
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (!provider.view?.visible || !isMarkdownDocument(event.document)) return;
        if (provider.currentUri && event.document.uri.toString() !== provider.currentUri.toString()) {
          return;
        }
        provider.scheduleLiveUpdate(event.document.uri);
      }),
    ];

    return {
      provider,
      disposable: vscode.Disposable.from(...disposables),
    };
  }

  constructor(private readonly context: vscode.ExtensionContext) {}

  async show(uri?: vscode.Uri): Promise<void> {
    const target = uri ?? getActiveMarkdownUri() ?? this.currentUri;
    if (target) {
      this.currentUri = target;
    }
    await vscode.commands.executeCommand(`${MolanSidePreviewProvider.viewType}.focus`);
    if (this.view) {
      await this.sync(target);
    }
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    this.ready = false;
    this.currentUri ??= getActiveMarkdownUri();
    this.mountHtml(webviewView.webview, this.currentUri);

    const msgSub = webviewView.webview.onDidReceiveMessage(async (raw) => {
      const msg = asFrameMessage(raw);
      if (!msg) return;
      if (msg.type === "ready") {
        this.ready = true;
        await this.pushContent("init");
        return;
      }
      if (msg.type === "usage") {
        usageEvent(msg.name);
        return;
      }
      if (msg.type === "quickOpen") {
        await vscode.commands.executeCommand("workbench.action.quickOpen");
        return;
      }
      if (msg.type === "openRelative" && this.currentUri) {
        await openRelativeLink(this.currentUri, msg.value);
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
      if (msg.type === "saveExport") {
        void savePrintableHtml(webviewView.webview, this.currentUri, msg);
      }
    });

    const visSub = webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        void this.sync(this.currentUri ?? getActiveMarkdownUri());
      }
    });

    webviewView.onDidDispose(() => {
      if (this.updateTimer) {
        clearTimeout(this.updateTimer);
        this.updateTimer = undefined;
      }
      msgSub.dispose();
      visSub.dispose();
      this.view = undefined;
      this.ready = false;
      this.currentDirKey = "";
    });
  }

  private scheduleLiveUpdate(uri: vscode.Uri): void {
    if (this.updateTimer) clearTimeout(this.updateTimer);
    this.updateTimer = setTimeout(() => {
      this.updateTimer = undefined;
      void this.sync(uri);
    }, 150);
  }

  private mountHtml(webview: vscode.Webview, uri?: vscode.Uri): void {
    this.currentDirKey = dirKey(uri);
    this.ready = false;
    webview.options = {
      enableScripts: true,
      localResourceRoots: getMolanLocalRoots(this.context.extensionUri, uri),
    };
    webview.html = buildMolanWebviewHtml(this.context, webview, {
      documentUri: uri,
      statusRight: "侧边栏预览",
      readOnlyPreview: true,
    });
  }

  private async sync(uri?: vscode.Uri): Promise<void> {
    if (uri) this.currentUri = uri;
    if (!this.view) return;
    if (dirKey(this.currentUri) !== this.currentDirKey) {
      this.mountHtml(this.view.webview, this.currentUri);
      return;
    }
    if (this.ready) {
      await this.pushContent("setContent");
    }
  }

  private async pushContent(kind: "init" | "setContent"): Promise<void> {
    const seq = ++this.syncSeq;
    const { value, fileName } = await this.readCurrentMarkdown();
    if (seq !== this.syncSeq || !this.view || !this.ready) return;
    const msg: HostToFrameMessage = {
      type: kind,
      value,
      fileName,
      dirty: false,
    };
    void this.view.webview.postMessage(msg);
  }

  private async readCurrentMarkdown(): Promise<{ value: string; fileName: string }> {
    const uri = this.currentUri;
    if (!uri) {
      return { value: EMPTY_PREVIEW_MARKDOWN, fileName: "墨览预览" };
    }
    const openDoc = vscode.workspace.textDocuments.find(
      (doc) => doc.uri.toString() === uri.toString(),
    );
    if (openDoc) {
      return { value: openDoc.getText(), fileName: fileNameFromUri(uri) };
    }
    try {
      const data = await vscode.workspace.fs.readFile(uri);
      return {
        value: new TextDecoder("utf-8").decode(data),
        fileName: fileNameFromUri(uri),
      };
    } catch {
      return { value: EMPTY_PREVIEW_MARKDOWN, fileName: "墨览预览" };
    }
  }
}
