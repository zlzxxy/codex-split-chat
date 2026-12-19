# Codex Split Chat

Codex Split Chat（Codex 双会话）是在 VS Code 右侧栏同时查看和继续两段 Codex 会话的扩展。上下两个面板各自打开一段聊天，中间编辑区可以继续用来看代码和改动。

## 功能

- 上下两个面板可独立选中已有会话或发起新聊天，拖动分隔线即可调整高度。
- 会话选择器支持按当前工作区筛选，也能浏览全部本地会话。长会话可逐页加载更早的消息。
- 两段聊天可以同时接收实时回复，各自保留草稿和所选会话。每个面板都能单独停止当前生成。
- 模型和推理强度列表在各自的按钮旁展开，支持方向键、Enter 和 Esc。

## 安装

需要 VS Code 1.106 或更新版本，以及支持 App Server 会话接口的 Codex CLI。本项目在 Windows 上验证。

1. 准备好 VSIX 安装包。可以按下方的[构建步骤](#构建和测试)从源码生成。
2. 在 VS Code 的「扩展」视图打开右上角「…」菜单，选择「从 VSIX 安装」并选中安装包。
3. 按 `Ctrl+Shift+P`，运行 `Codex Split Chat: 打开双会话`。

扩展优先使用 OpenAI Codex 扩展随附的 CLI，也支持 PATH 中的独立 Codex CLI。如果需要指定可执行文件，可以在 VS Code 设置中填写 `codexDual.executable` 的绝对路径。CLI 尚未登录时，可在终端运行 `codex login`。

## 使用

1. 在上方和下方分别点击「选择会话」。如果目标会话在其他项目，切换到「显示全部本地会话」。
2. 点击「＋」开始新聊天。对话创建前可以确认工作目录，并选择模型与推理强度。
3. 按 Enter 发送，Shift+Enter 换行。点击「↻」刷新该会话的历史记录。

## 会话和权限

扩展通过本机 Codex App Server 读取聊天记录。发送消息时沿用该 CLI 的登录、模型和权限配置。Codex 要求确认命令或文件改动时，请求会显示在对应的聊天面板里。

当前适用范围为 Windows 本地、未归档的会话。输入框接收文字，历史图片显示为占位符。Windows 和 WSL 的会话存储各自独立。两段不同的聊天可以同时运行，继续同一段聊天时建议只在一个客户端中发送消息。

如果无法启动服务，可以在「视图 → 输出」里选择 **Codex Split Chat** 查阅日志。

## 构建和测试

在仓库根目录运行下面的命令。打包需要 Python 3，测试需要 Node.js 22 或更新版本。

```text
node --test
python scripts/package.py
```

安装包生成在 `dist/` 下。调试扩展时，可用 VS Code 启动扩展开发宿主。

```text
code --extensionDevelopmentPath=.
```
