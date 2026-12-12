# JSON Lens Extension

<p align="center">
  <a href="#english">English</a>
  |
  <a href="#中文">中文</a>
</p>

<p align="center">
  <a href="https://github.com/ZhangNoName/json-lens-extension/releases/latest">Latest Release</a>
  ·
  <a href="./LICENSE">MIT License</a>
</p>

<details open>
<summary id="english"><strong>English</strong></summary>

## Overview

Inspect, format and compare JSON locally in Chrome or Edge. Windows and macOS use the same ZIP. A Safari package is not available yet.

### Install and update

1. Download the extension ZIP from [GitHub Releases](https://github.com/ZhangNoName/json-lens-extension/releases/latest) and extract it to a permanent folder.
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode** and click **Load unpacked**.
3. Select the folder containing `manifest.json`. Click the JSON Lens toolbar icon to open the workspace.

On launch, JSON Lens checks GitHub's public API for release metadata and offers to open the download page when an update is available. To update, extract the new ZIP into the same folder and click **Reload** on the extensions page.

### Working with JSON

Paste text or click **Read Clipboard**. For local `.json` and `.txt` files, use **Open File** or drag them into the workspace. Use separate tabs for different documents. Double-click a tab to rename it.

| Action | Windows | macOS |
| --- | --- | --- |
| Format | `Ctrl+Enter` | `Cmd+Enter` |
| Search keys and values | `Ctrl+F` | `Cmd+F` |
| Save locally | `Ctrl+S` | `Cmd+S` |

- **Search** highlights matches, including those inside folded branches. In the search box, press `Enter` for the next match or `Shift+Enter` for the previous one.
- Click a tree row to **fold or expand** it. Hover over a 10- or 13-digit Unix timestamp to preview the date.
- Hover over a row to **copy its value or JSONPath**, such as `$.items[0]["unit.price"]`. Right-click a row to copy its value. Use **Copy All** or **Download** for the formatted document.
- **Minify**, **Escape** and **Unescape** replace the source text. Click **Copy source** to copy the result as shown. **Undo** restores the previous version until the next edit.
- Open two documents and click **Compare** to see added, removed and changed values by path. The combined limit is 5 MB. The first 200 differences are shown. Object key order is ignored, array order matters, and numeric literals such as `1` and `1.0` count as different.
- In **Settings**, choose English or Simplified Chinese, a light, dark or system theme, a code font size, and two or four spaces of indentation. The tab bar lets you hide the source pane or sync scrolling between panes.

### Validation and large files

Formatting preserves number literals, string escapes and key order. Duplicate keys and nesting beyond 512 levels produce an error with a line, column and excerpt. An earlier valid tree may remain visible during edits or after an error. Copy and download are disabled until the result matches the current source.

A Web Worker parses JSON and builds the tree. Virtual scrolling renders only rows in and near the viewport. Auto-format runs after a short typing pause. For UTF-8 input over 1 MiB, auto-format pauses. Click **Format** to load the tree with all branches folded.

### Local storage and website access

**Save** writes a copy to the browser's IndexedDB. Saved tabs reopen on launch and are parsed as you select them. Closing a tab with unsaved changes prompts for confirmation. **Settings → Delete saved copy** removes just the current document's saved copy and keeps the tab open. **Clear Cache** permanently deletes all saved documents and discards open tabs after confirmation.

**Settings → Detect JSON pages** is off by default. Enabling it requires extra permission to access HTTP and HTTPS websites. Open or reload a JSON page served as `application/json` or a `+json` type. Only clicking **Open in JSON Lens** imports its content into the local workspace. The update check sends no document content to GitHub.

### Development

Run `npm test`. The extension uses Manifest V3 and browser ES modules with no build step.

### Release pipeline

Pushes to `main` run `.github/workflows/release.yml`. The workflow runs tests, packages the unpacked extension files into `json-lens-extension-<version>.zip`, generates release notes in English and Chinese from git commits, and creates a GitHub Release with the zip attached.

### License

This project is released under the [MIT License](./LICENSE).

</details>

<details>
<summary id="中文"><strong>中文</strong></summary>

## 概览

在 Chrome 或 Edge 中本地查看、格式化和对比 JSON。Windows 和 macOS 使用同一个 ZIP 安装包，暂未提供 Safari 安装包。

### 安装和更新

1. 从 [GitHub Releases](https://github.com/ZhangNoName/json-lens-extension/releases/latest) 下载扩展 ZIP 包，解压到一个固定文件夹。
2. 打开 `chrome://extensions` 或 `edge://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」。
3. 选择包含 `manifest.json` 的文件夹。点击浏览器工具栏里的 JSON Lens 图标即可打开工作台。

打开插件时会通过 GitHub 公开 API 检查版本信息。有更新时，插件会询问是否打开下载页。将新 ZIP 包解压到原文件夹，再到扩展管理页点击「重新加载」即可更新。

### 使用方法

可以直接粘贴文本或点击「读取剪贴板」。本地的 `.json` 和 `.txt` 文件可以通过「打开文件」选择，也可以直接拖入工作台。用多个标签处理不同文档时，双击标签名即可重命名。

| 操作 | Windows | macOS |
| --- | --- | --- |
| 格式化 | `Ctrl+Enter` | `Cmd+Enter` |
| 搜索键名和值 | `Ctrl+F` | `Cmd+F` |
| 保存到本地 | `Ctrl+S` | `Cmd+S` |

- **浏览和搜索**　点击树节点所在行可展开或折叠。搜索会高亮匹配项，也能找到折叠分支里的内容。在搜索框按 `Enter` 跳到下一项，按 `Shift+Enter` 返回上一项。将鼠标悬停在 10 位或 13 位 Unix 时间戳上可预览日期。
- **复制和下载**　悬停在节点行上可复制节点值或 JSONPath，例如 `$.items[0]["unit.price"]`。右键点击该行也能复制节点值。用「复制全部」或「下载」导出整份格式化结果。
- **转换源内容**　「压缩」「转义」「反转义」会直接替换源内容，可点击「复制源内容」拿到转换后的文本。下次编辑前，点击「撤销转换」可退回上一步。
- **对比文档**　打开两个文档，点击「对比」即可按路径查看新增、删除和修改。两份文档合计上限为 5 MB，最多显示前 200 处差异。对比时忽略对象键的顺序，区分数组顺序。数字按字面量比较，`1` 和 `1.0` 视为不同。
- **个性化设置**　可切换中英文、浅色或深色主题，也可跟随系统。支持调整代码字号，选择 2 或 4 个空格缩进，隐藏源内容区或同步左右滚动。

### 校验和大文件

格式化会保留数字原文、字符串转义和键的顺序。遇到重复键或嵌套超过 512 层时，插件会提示错误所在的行、列和附近内容。编辑期间或校验失败时，右侧可能保留上一次有效结果。当前源内容成功格式化后，才能复制或下载结果。

插件在 Web Worker 中解析 JSON 和构建树，通过虚拟滚动仅渲染屏幕内及附近的行。停止输入片刻后会自动格式化。源内容按 UTF-8 编码超过 1 MiB 时会暂停自动格式化，请手动点击「格式化」。大文件的树默认折叠。

### 本地保存和网站权限

「保存」会将文档副本写入浏览器的 IndexedDB。再次打开时会恢复已保存的标签，选中时才解析相应文档。关闭有未保存修改的标签时会提示确认。在「设置」里可单独删除当前文档的本地副本，保留已打开的标签。「清空缓存」经确认后会永久删除全部已保存文档，关闭所有标签并放弃未保存的修改。

「设置」里的「识别 JSON 网页」默认关闭。启用时需额外授权访问 HTTP 和 HTTPS 网站。打开或刷新内容类型为 `application/json` 或以 `+json` 结尾的网页，点击「在 JSON Lens 中打开」后才会将内容导入本地工作台。检查更新时不会向 GitHub 发送文档内容。

### 开发

运行 `npm test` 执行测试。项目采用 Manifest V3 和浏览器 ES 模块，无需构建。

### 发布流水线

每次推送到 `main` 都会运行 `.github/workflows/release.yml`。流水线会运行测试、把扩展文件打包成 `json-lens-extension-<version>.zip`、根据 git 提交生成中英双语发布说明，并创建带 zip 附件的 GitHub Release。

### 许可证

本项目使用 [MIT License](./LICENSE) 发布。

</details>
