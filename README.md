# <img src="media/icon.png" width="48" height="48" align="middle" alt=""> Codex Split Chat

**在 VS Code 右侧栏同时打开 1–4 个 Codex 会话，边看代码，边对照回复。**

[在 VS Code 扩展市场安装](https://marketplace.visualstudio.com/items?itemName=zlzxxy.codex-split-chat) · [下载 VSIX](https://github.com/zlzxxy/codex-split-chat/releases/latest) · [反馈问题](https://github.com/zlzxxy/codex-split-chat/issues/new/choose)

![Codex Split Chat 的 2×2 布局，四个面板分别用于实现、审查、测试和备选方案](docs/images/codex-split-chat-2x2.png)

*2×2 布局演示。四个面板使用示例对话。*

## 使用条件

需要 **VS Code 1.106 或更高版本**。使用 WSL 的用户请看下方的 [WSL 安装说明](#在-wsl-中使用)。在 Windows 本地窗口，以下三种方式任选一种，官方扩展和桌面版无须同时安装。

- **用官方扩展**　在 VS Code 中安装 OpenAI 的 Codex 扩展并登录，即可使用它自带的命令行工具（CLI）。
- **用 Windows 桌面版**　如果通过 Windows 应用包安装的 Codex 自带 CLI，登录后即可使用。Codex Split Chat 从 0.3.9 起支持自动识别。
- **用独立 CLI**　安装支持 App Server 的 Codex CLI 并登录。将可执行文件加入 `PATH`，或在 VS Code 用户设置 `codexDual.executable` 中填写绝对路径。

**桌面版可以完全退出。** Codex Split Chat 会直接调用本机 CLI 启动服务，桌面应用无须在后台运行。如果使用桌面版自带的 CLI，请保留桌面应用并保持登录。

发送消息需要网络连接和可用的 Codex 额度。扩展沿用本机 CLI 的[登录方式](https://developers.openai.com/codex/auth/)。已通过 ChatGPT 登录的用户无须额外配置 API Key。

## 在 WSL 中使用

1. 在 Windows 的 VS Code 安装 [WSL 扩展](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-wsl)，运行 `WSL: Reopen Folder in WSL`，确认左下角显示目标发行版，如 `WSL: Ubuntu`。
2. 在这个窗口按 `Ctrl+Shift+X`，搜索 `@id:zlzxxy.codex-split-chat`。选择「安装」或「在 WSL 中安装」。从 0.4.0 起无须修改 `remote.extensionKind`。
3. 在同一发行版安装官方 Codex 扩展并登录，或安装支持 App Server 的 Linux 版 Codex CLI 并登录。若终端能运行 `codex` 而插件找不到，请把 `command -v codex` 返回的绝对路径填入 **WSL 远程设置** 的 `codexDual.executable`。
4. 打开已信任的项目，运行「Codex Split Chat: 打开会话面板」。可在「视图 → 输出 → Codex Split Chat」确认运行环境和 CLI 来源。

WSL 窗口使用当前发行版里的项目路径、登录和会话。「全部本地会话」只显示该环境里的记录。仅安装 Windows 桌面版无法提供 Linux CLI。若右侧仍是旧版，请先更新 Windows 端的扩展，再重载 WSL 窗口。

## 快速开始

1. 在 VS Code 按 `Ctrl+Shift+X`，搜索 **Codex Split Chat**，安装发布者 **`zlzxxy`** 的版本。
2. 打开已信任的本地项目，按 `Ctrl+Shift+P`，运行 **Codex Split Chat: 打开会话面板**。
3. 点击「添加面板」，在各面板选择已有会话，或点「＋」开始新会话。打开四个面板后，可选择「2×2」。横排和竖排也可以调整分隔线。

手动安装可在 [Releases](https://github.com/zlzxxy/codex-split-chat/releases) 下载 VSIX，再通过 VS Code「扩展 → … → 从 VSIX 安装」打开。市场版和早期 GitHub VSIX 的扩展 ID 不同。如果之前安装过 `local-tools.codex-dual-sidebar`，切换到市场版前先禁用旧版，以免两个版本同时注册会话面板。

## 用处

- **边开发边审查。** 一个会话负责实现，另一个会话梳理测试点或审查已经完成的改动。两段对话和代码可以同时查看。
- **对照不同方案。** 把同一个问题交给两个独立会话，分别探索不同做法，再对照它们给出的取舍和实现步骤。
- **接续之前的任务。** 在一个面板打开已有会话，查看当时的决策和上下文，同时在另一个面板处理新的问题。

## 创新点

- **把多会话分屏放进 VS Code 侧栏。** 代码和差异视图留在中间，聊天集中在同一个侧栏。可以按屏幕空间和任务数量选横排、竖排或 2×2，并按工作区恢复布局。
- **直接利用已有的 Codex 会话。** 通过本机 Codex App Server 读取和继续已有的本地会话，用户可以把几段已有的对话放到一起对照，沿用原来的聊天上下文。
- **在聊天和代码之间直接来回。** 选中的代码可以通过右键菜单送入指定会话草稿。点击聊天里的文件改动，可以在编辑区打开 VS Code 原生差异视图。

## 功能

- **保留阅读位置。** 添加、关闭面板时，其他会话会保留阅读位置。停在底部的面板继续显示最新消息。
- **单面板放大。** 点击右上角的「⤢」看长回复，再点「⤡」回到原布局。其他会话可以继续运行。
- **独立会话和草稿。** 分别选择已有会话、模型和推理强度。每个面板可独立发送或停止，回复和审批回到发起任务的面板。
- **在按钮旁选会话。** 按标题和路径筛选已加载的记录，在当前工作区和全部本地会话间切换。长会话可逐页加载更早的消息。
- **直接查看差异。** 展开「文件改动」并点击文件，左侧显示改动前，右侧显示改动后。修改已有文件时显示 Codex 记录的补丁片段，也可以在审批前预览。
- **从编辑器发送代码。** 选中代码并右键点「发送选中代码到 Codex 面板」。选区会带上文件名和行号加入指定面板的草稿。
- **阅读 Markdown 回复。** 表格按列渲染。本地文件链接可直接打开，带行号的链接会定位到对应位置。

## 会话和权限

Codex Split Chat 是独立的第三方扩展。会话由本机 Codex App Server 提供。消息交给 Codex 处理，沿用本机 CLI 的登录和权限配置。Codex 要求确认命令或文件改动时，请求会显示在对应的面板里。

支持 Windows 本地和 WSL 中未归档的会话。输入框接收文字，历史图片显示为占位符。Windows 和 WSL 的会话存储各自独立。不同的会话可以同时运行，继续同一段会话时建议在一个客户端中发送消息。

## 问题和建议

- **正在用哪个 CLI？** 手动设置的路径优先。留空时，扩展依次查找官方 Codex 扩展、`PATH` 和 Windows 桌面版。打开一次会话列表后，可在「视图 → 输出 → Codex Split Chat」查看实际来源。
- **找不到会话。** 在会话菜单切换到「全部本地会话」，并检查当前运行的是 Windows 还是 WSL 里的 Codex。
- **无法启动或发送。** 确认 Codex 已登录，在「视图 → 输出」选择 **Codex Split Chat** 查看提示。
- **提示未找到 Codex CLI。** 检查 `codexDual.executable`，清空失效的手动路径，再运行「开发人员: 重新加载窗口」。如果 Windows 桌面版没有附带可用的 CLI，可安装 OpenAI 的 Codex 扩展，或手动指定 `codex.exe`。不要选择桌面端图形程序 `Codex.exe`，随附的 CLI 位于应用包的 `app\resources` 目录中。
- **报告问题或提出建议。** 欢迎通过 [GitHub Issues](https://github.com/zlzxxy/codex-split-chat/issues/new/choose) 提交。附上版本、复现步骤和脱敏后的截图或日志，便于定位。

## 构建和测试

在仓库根目录运行下面的命令。打包需要 Python 3，测试需要 Node.js 22 或更新版本。

```text
node --test
python scripts/package.py
```

浏览器滚动回归测试需要额外安装 Playwright，并将环境变量 `CODEX_SPLIT_CHAT_BROWSER` 指向 Chrome 或 Chromium 的可执行文件。未配置时 `node --test` 会跳过该项。

安装包生成在 `dist/` 下。调试扩展时，可用 VS Code 启动扩展开发宿主。

```text
code --extensionDevelopmentPath=.
```

## 许可证

Codex Split Chat 采用 [MIT 许可证](LICENSE)。你可以使用、修改和分发本插件，也可以将它用于商业项目。复制或分发本插件的全部或实质性部分时，请保留版权声明和许可声明。
