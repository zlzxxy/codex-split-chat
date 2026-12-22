# Codex Split Chat

**代码留在中间，右侧同时看 1–4 个独立的 Codex 会话。** 把两种方案并排对照，或用 2×2 布局同时跟进实现、审查、测试和备选方案。

![Codex Split Chat 的 2×2 分屏示例。四段对话分别处理搜索框防抖、请求乱序、边界测试和实现方案对比。](https://raw.githubusercontent.com/zlzxxy/codex-split-chat/4dbe37975147cbb1ebc0bc11dde75053e55e3251/docs/images/codex-split-chat-2x2.png)

*图中是同一个搜索框需求的四段示例对话。想细看一段长回复？点面板右上角的「⤢」放大，再点「⤡」回到原来的布局。*

## 使用条件

需要 **VS Code 1.106 或更高版本**。支持 Windows 本地窗口和 WSL 窗口。在 Windows 本地，以下三种方式任选一种，官方扩展和桌面版无须同时安装。

- **用官方扩展**　在 VS Code 中安装 OpenAI 的 Codex 扩展并登录，即可使用它自带的命令行工具（CLI）。
- **用 Windows 桌面版**　如果通过 Windows 应用包安装的 Codex 自带 CLI，登录后即可使用。Codex Split Chat 从 0.3.9 起支持自动识别。
- **用独立 CLI**　安装支持 App Server 的 Codex CLI 并登录。将可执行文件加入 `PATH`，或在 VS Code 用户设置 `codexDual.executable` 中填写绝对路径。

**桌面版可以完全退出。** Codex Split Chat 会直接调用本机 CLI 启动服务，桌面应用无须在后台运行。如果使用桌面版自带的 CLI，请保留桌面应用并保持登录。

发送消息需要网络连接和可用的 Codex 额度。扩展沿用本机 CLI 的[登录方式](https://developers.openai.com/codex/auth/)。已通过 ChatGPT 登录的用户无须额外配置 API Key。

## 在 WSL 中安装

1. 使用 [WSL 扩展](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-wsl) 打开项目，确认左下角显示目标发行版，如 `WSL: Ubuntu`。
2. 在这个窗口的扩展市场搜索 `@id:zlzxxy.codex-split-chat`，选择「安装」或「在 WSL 中安装」。已有旧版的用户请同时更新 Windows 端。0.4.0 起无须修改 `remote.extensionKind`。
3. 在同一发行版安装官方 Codex 扩展并登录，或安装支持 App Server 的 Linux 版 Codex CLI 并登录。仅安装 Windows 桌面版无法提供 Linux CLI。

若终端能运行 `codex` 而插件找不到，请在 **WSL 远程设置** 中将 `codexDual.executable` 设为 `command -v codex` 返回的绝对路径。WSL 窗口使用当前发行版的登录和会话。

## 打开你的第一组分屏

1. 用 VS Code 打开已信任的 Windows 或 WSL 项目。按 `Ctrl+Shift+P`，运行 **Codex Split Chat: 打开会话面板**。
2. 在右侧栏点「选择会话」接着聊，或点「＋」新建会话。点「添加面板」，再选另一段对话。
3. 选择「横排」或「竖排」，拖动分隔线调整大小。打开四个面板后就能切换到「2×2」。

## 试试用两个面板审查一段代码

在编辑器里选中一个函数，右键点击「发送选中代码到 Codex 面板」。选区会带着文件名和行号进入指定面板的草稿，补上问题后再发送。

- **面板 1 · 改进实现**　让 Codex 给出修改方案。展开「文件改动」，点击文件名即可在 VS Code 原生差异视图里查看改动。需要审批时也可以先预览。
- **面板 2 · 检查边界**　把同一段代码发给第二个会话，让它列出可能遗漏的输入和测试用例。两段回复可以同时查看。

每个面板都有自己的会话、草稿、模型和推理强度。添加或关闭面板时，其他面板保留阅读位置，停在底部的会话继续显示最新消息。回复和审批会回到发起任务的面板，你也可以单独停止其中一个任务。扩展会按工作区记住布局。

## CLI 来源与会话范围

默认依次查找 OpenAI Codex 扩展、`PATH` 和 Windows 桌面版中的 CLI。可在「视图 → 输出 → Codex Split Chat」查看来源。手动指定时，请在用户设置 `codexDual.executable` 中填写 CLI 的绝对路径。清空此项即可恢复自动查找。

Codex Split Chat 是独立的第三方扩展，通过当前环境的 Codex App Server 读取未归档的会话，沿用 CLI 的登录与权限配置。Windows 和 WSL 的会话分别存储。

[查看 GitHub 项目](https://github.com/zlzxxy/codex-split-chat) · [报告问题或提出建议](https://github.com/zlzxxy/codex-split-chat/issues/new/choose)
