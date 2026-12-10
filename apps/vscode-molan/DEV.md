# 墨览扩展 · 开发说明

商店详情页用的是 `README.md`（面向普通用户）。本文件只给开发者。

## 本机调试

在仓库根目录：

```bash
pnpm install
pnpm vscode:molan
```

用 VS Code / Cursor 打开本仓库，按 `F5`（启动配置「运行墨览扩展」），在 Extension Development Host 里点任意 Markdown 文件。

## 打包

```bash
pnpm vscode:molan:package   # 生成 .vsix
pnpm vscode:molan:install   # 打包后装到本机 Cursor / VS Code
pnpm molan:publish          # 网站（若有 deploy/upload.sh）+ Open VSX + 打开 VS 商店页
pnpm molan:publish:extension # 仅 Open VSX + VS 商店页，不需要 upload.sh
```

`.vsix` 落在 `apps/vscode-molan/`。也可手动安装：

```bash
code --install-extension apps/vscode-molan/molan-markdown-0.1.26.vsix
# Cursor：
cursor --install-extension apps/vscode-molan/molan-markdown-0.1.26.vsix
```

## 实现要点

- 自定义编辑器 viewType：`molan.markdownEditor`，`priority: default`
- 与浏览器工作室共用 `molan.css` + `molan-editor.js`（编译时拷进 `media/`）；扩展入口 esbuild 打包，内含 `molan-host` / `molan-protocol`，`.vsix` 不依赖 workspace `node_modules`
- 内置裁剪后的 Vditor 3.10.9（Lute + Mermaid + KaTeX + highlight），不依赖外网 CDN
- 打开默认预览：先加载 `method.min.js` + 预载 Lute；点「编辑」再加载完整 `index.min.js`
- 撤销在编辑器里做。Ctrl/Cmd+Z 由扩展接住后送回 Vditor，避免工作台去撤销「新建文件」
- 编辑时 Ctrl/Cmd+B、I、K、G 只走扩展：加粗、斜体、链接、查找下一个各做一次
- 预览复制：选中的文字按原样复制；全选、表格和公式仍写成 Markdown
- 打开默认预览；点「编辑」再改。`setValue`/`getValue` 往返不标脏，只有真正编辑才询问保存

## 待做

- **行首「+」插入块**（预览 / 编辑都可用）。悬停块左侧出现按钮，点开菜单插入标题、列表、代码、表格、公式、流程图等。实现见 `packages/molan-core/src/editor/insert.js` 的 `bindBlockInsert`（构建进 `molan-editor.js`）。不要把按钮做进 IR DOM。
- **输入 `/` 弹出插入菜单**（后做）。Vditor 没有内置 slash，可用 `hint.extend`（`key: "/"`）。只在行首触发、避开 `https://`、`value` 不要以 `/` 开头。对照见 [doc/14-行首加号插入块调研.md](../../doc/14-行首加号插入块调研.md)。

填表与发布见 `MARKETPLACE.md`。

商店介绍动画用 `https://fengshihao.github.io/molan/try/intro.gif`。打包脚本 `--baseImagesUrl` 指向 GitHub Pages `try/`。更新 GIF 后同步 `site/try/intro.gif` 并推送，再发新版扩展。
