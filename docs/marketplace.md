# Codex Split Chat

**代码留在中间，右侧同时看 1–4 个独立的 Codex 会话。** 把两种方案并排对照，或用 2×2 布局同时跟进实现、审查、测试和备选方案。

![Codex Split Chat 的 2×2 分屏示例。四段对话分别处理搜索框防抖、请求乱序、边界测试和实现方案对比。](https://raw.githubusercontent.com/zlzxxy/codex-split-chat/4dbe37975147cbb1ebc0bc11dde75053e55e3251/docs/images/codex-split-chat-2x2.png)

*图中是同一个搜索框需求的四段示例对话。想细看一段长回复？点面板右上角的「⤢」放大，再点「⤡」回到原来的布局。*

## 打开你的第一组分屏

1. 用 VS Code 打开已信任的本地项目。按 `Ctrl+Shift+P`，运行 **Codex Split Chat: 打开会话面板**。
2. 在右侧栏点「选择会话」接着聊，或点「＋」新建会话。点「添加面板」，再选另一段对话。
3. 选择「横排」或「竖排」，拖动分隔线调整大小。打开四个面板后就能切换到「2×2」。

## 试试用两个面板审查一段代码

在编辑器里选中一个函数，右键点击「发送选中代码到 Codex 面板」。选区会带着文件名和行号进入指定面板的草稿，补上问题后再发送。

- **面板 1 · 改进实现**　让 Codex 给出修改方案。展开「文件改动」，点击文件名即可在 VS Code 原生差异视图里查看改动。需要审批时也可以先预览。
- **面板 2 · 检查边界**　把同一段代码发给第二个会话，让它列出可能遗漏的输入和测试用例。两段回复可以同时查看。

每个面板都有自己的会话、草稿、模型和推理强度。回复和审批会回到发起任务的面板，你也可以单独停止其中一个任务。扩展会按工作区记住布局。

## 使用条件

需要 VS Code 1.106 或更新版本，以及已登录、支持 App Server 的 Codex CLI。仅安装了 Windows 版 Codex 桌面应用的用户，如果应用包内附带 CLI，无须再装官方 VS Code 扩展。

默认依次查找 OpenAI Codex 扩展、`PATH` 和 Windows 桌面版中的 CLI。可在「视图 → 输出 → Codex Split Chat」查看来源。手动指定时，请在用户设置 `codexDual.executable` 中填写 CLI 的绝对路径。清空此项即可恢复自动查找。

Codex Split Chat 是独立的第三方扩展，通过本机 Codex App Server 读取未归档的本地会话，沿用 CLI 的登录与权限配置。目前已在 Windows 本地环境验证。Windows 和 WSL 的会话分别存储。

[查看 GitHub 项目](https://github.com/zlzxxy/codex-split-chat) · [报告问题或提出建议](https://github.com/zlzxxy/codex-split-chat/issues/new/choose)
