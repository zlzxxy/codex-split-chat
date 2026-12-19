const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, randomUUID } = require('node:crypto');
const { AppServer } = require('./app-server');
const { displayItem, loadHistory, threadTitle } = require('./history');

const ALL_SOURCES = ['vscode', 'cli', 'appServer'];
const CURRENT_SCOPE = '切换到当前工作区';
const ALL_SCOPE = '显示全部本地会话';
const APPROVAL_COMMAND = 'item/commandExecution/requestApproval';
const APPROVAL_FILE = 'item/fileChange/requestApproval';
const APPROVAL_PERMISSIONS = 'item/permissions/requestApproval';
const USER_INPUT = 'item/tool/requestUserInput';
const EFFORT_NAMES = {
  none: '无', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高'
};

async function findCodex() {
  const configured = vscode.workspace.getConfiguration('codexDual').get('executable', '').trim();
  if (configured) {
    if (!path.isAbsolute(configured)) throw new Error('请在 Codex 双会话设置中填写 Codex 可执行文件的绝对路径。');
    await fs.access(configured);
    return { executable: configured };
  }
  const official = vscode.extensions.getExtension('openai.chatgpt');
  const platform = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform];
  const architecture = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  if (official && platform && architecture) {
    const filename = process.platform === 'win32' ? 'codex.exe' : 'codex';
    const executable = path.join(official.extensionPath, 'bin', `${platform}-${architecture}`, filename);
    try {
      await fs.access(executable);
      return { executable };
    } catch {
      // The standalone CLI on PATH is also supported.
    }
  }
  return { executable: process.platform === 'win32' ? 'codex.exe' : 'codex' };
}

function workspaces() {
  const folders = vscode.workspace.workspaceFolders || [];
  return folders.filter((folder) => folder.uri.scheme === 'file').map((folder) => folder.uri.fsPath);
}

function workspaceForNewThread() {
  const resource = vscode.window.activeTextEditor?.document.uri;
  const folder = resource && vscode.workspace.getWorkspaceFolder(resource);
  if (folder?.uri.scheme === 'file') return folder.uri.fsPath;
  return workspaces()[0] || os.homedir();
}

class ChatPane {
  constructor(controller, id) {
    this.controller = controller;
    this.id = id;
    this.view = null;
    const saved = controller.context.workspaceState.get(id);
    const savedId = typeof saved === 'string' ? saved : saved?.threadId;
    this.thread = savedId ? { id: savedId, name: '上次打开的会话' } : null;
    this.composer = saved?.composer || (savedId ? null : {});
    this.draftCwd = saved?.cwd || workspaceForNewThread();
    this.items = [];
    this.rawItems = new Map();
    this.requests = new Map();
    this.cursor = null;
    this.loaded = false;
    this.loading = false;
    this.picking = false;
    this.resumed = false;
    this.run = null;
    this.error = '';
    this.composerOptions = null;
    this.frame = null;
    this.ready = false;
  }

  resolveWebviewView(view) {
    this.view = view;
    this.ready = false;
    const base = this.controller.context.extensionUri;
    const media = vscode.Uri.joinPath(base, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const listener = view.webview.onDidReceiveMessage((message) => {
      void this.onMessage(message).catch((error) => this.showError(error));
    });
    const dispose = view.onDidDispose(() => {
      listener.dispose();
      dispose.dispose();
      if (this.view === view) {
        this.view = null;
        this.ready = false;
      }
    });
    view.webview.html = viewHtml(view.webview, media);
  }

  get idOfThread() {
    return this.thread?.id;
  }

  async onMessage(message) {
    switch (message?.type) {
      case 'ready':
        this.ready = true;
        this.update();
        if (this.thread && !this.loaded && !this.loading && !this.run) await this.refresh();
        break;
      case 'choose':
        if (!this.run && !this.loading && !this.picking) await this.choose();
        break;
      case 'new':
        if (!this.run && !this.loading && !this.picking) {
          await this.select(null);
          this.post({ type: 'focusComposer' });
        }
        break;
      case 'composerOptions':
        if (this.canConfigureComposer() && Number.isSafeInteger(message.requestId) &&
            (message.option === 'model' || message.option === 'effort')) {
          await this.showComposerOptions(message.requestId, message.option);
        }
        break;
      case 'setComposerOption':
        await this.setComposerOption(message);
        break;
      case 'refresh':
        if (this.thread && !this.run && !this.loading && !this.picking) await this.refresh();
        break;
      case 'older':
        if (this.thread && this.cursor && !this.loading && !this.picking) await this.older();
        break;
      case 'send':
        if (!this.run && !this.loading && !this.picking && typeof message.text === 'string' && message.text.trim()) {
          await this.send(message.text.trim());
        } else {
          this.post({ type: 'sendRejected' });
        }
        break;
      case 'stop':
        if (this.run?.turnId && !this.run.stopping) await this.stop();
        break;
      case 'answer':
        this.answer(message);
        break;
    }
  }

  async choose() {
    this.picking = true;
    this.error = '';
    this.update();
    try {
      const picked = await this.controller.pickThread(this);
      if (picked) await this.select(picked);
    } finally {
      this.picking = false;
      this.update();
    }
  }

  async select(thread) {
    if (thread && this.controller.other(this).idOfThread === thread.id) {
      throw new Error('另一面板已打开这段会话，请选择另一段。');
    }
    if (thread && this.idOfThread === thread.id) return this.refresh();
    const previousId = this.idOfThread;
    const unsubscribe = this.resumed;
    this.thread = thread;
    this.composer = thread ? null : {};
    if (!thread) this.draftCwd = workspaceForNewThread();
    this.resumed = false;
    this.loaded = false;
    this.items = [];
    this.rawItems.clear();
    this.cursor = null;
    this.error = '';
    if (thread) this.loading = true;
    this.update();
    try {
      await this.saveSelection();
      if (unsubscribe) void this.controller.server.request('thread/unsubscribe', { threadId: previousId }).catch(() => {});
      if (thread) await this.load(false);
    } finally {
      this.loading = false;
      this.update();
    }
  }

  saveSelection() {
    const value = this.composer
      ? { threadId: this.idOfThread, composer: this.composer, cwd: this.thread?.cwd || this.draftCwd }
      : this.idOfThread;
    return this.controller.context.workspaceState.update(this.id, value);
  }

  canConfigureComposer() {
    return Boolean(this.composer && !this.run && !this.loading && !this.picking);
  }

  async showComposerOptions(requestId, option) {
    const request = { requestId, option, composer: this.composer, rows: [] };
    this.composerOptions = request;
    const isCurrent = () => this.composerOptions === request && this.composer === request.composer && this.canConfigureComposer();
    try {
      request.models = await this.controller.listModels();
      if (!isCurrent()) return;
      if (!request.models.length) throw new Error('Codex 没有返回可用模型。');
      const rows = option === 'model'
        ? request.models.map(({ model, displayName, description }) => ({
          value: model, label: displayName || model, description
        }))
        : await this.effortOptionsFor(request.models, request.composer);
      if (!isCurrent()) return;
      request.rows = [{
        value: '',
        label: this.thread ? '沿用会话设置' : '沿用 Codex 默认设置'
      }, ...rows];
      this.post({ type: 'composerOptions', requestId, option, rows: request.rows, selected: request.composer[option] || '' });
    } catch (error) {
      if (isCurrent()) this.post({ type: 'composerOptions', requestId, option, error: error.message || String(error) });
    }
  }

  async effortOptionsFor(models, composer) {
    let modelId = composer.model || this.thread?.model;
    if (!modelId) {
      const { config } = await this.controller.server.request('config/read', { cwd: this.thread?.cwd || this.draftCwd });
      modelId = config?.model;
    }
    const model = modelId ? models.find((entry) => entry.model === modelId) : models.find((entry) => entry.isDefault);
    if (!model?.supportedReasoningEfforts?.length) throw new Error('当前模型没有可选推理强度。');
    return model.supportedReasoningEfforts.map(({ reasoningEffort, description }) => ({
      value: reasoningEffort,
      label: EFFORT_NAMES[reasoningEffort] || reasoningEffort,
      description
    }));
  }

  async setComposerOption(message) {
    const request = this.composerOptions;
    if (!request || !this.canConfigureComposer() || request.composer !== this.composer ||
        request.requestId !== message.requestId || request.option !== message.option ||
        !request.rows.some((row) => row.value === message.value)) return;
    this.composerOptions = null;
    if (request.option === 'effort') {
      this.composer = { ...this.composer, effort: message.value || undefined };
    } else {
      const selected = request.models.find((entry) => entry.model === message.value);
      if (selected) {
        const { model, displayName, defaultReasoningEffort, supportedReasoningEfforts } = selected;
        const effort = supportedReasoningEfforts?.some((entry) => entry.reasoningEffort === defaultReasoningEffort)
          ? defaultReasoningEffort : undefined;
        this.composer = { model, modelLabel: displayName, effort };
      } else {
        this.composer = {};
      }
    }
    this.update();
    await this.saveSelection();
  }

  async refresh() {
    this.loading = true;
    this.error = '';
    this.update();
    try {
      await this.load(false);
    } finally {
      this.loading = false;
      this.update();
    }
  }

  async older() {
    this.loading = true;
    this.error = '';
    this.update();
    try {
      await this.load(true);
    } finally {
      this.loading = false;
      this.update();
    }
  }

  async load(older) {
    const id = this.idOfThread;
    const server = this.controller.server;
    if (older) {
      const page = await loadHistory(server, id, this.cursor);
      const seen = new Set(this.items.map((item) => item.id));
      this.items = [...page.items.filter((item) => !seen.has(item.id)), ...this.items];
      this.cursor = page.cursor;
      return;
    }
    const [{ thread }, page] = await Promise.all([
      server.request('thread/read', { threadId: id }),
      loadHistory(server, id)
    ]);
    this.thread = thread;
    this.items = page.items;
    this.cursor = page.cursor;
    this.loaded = true;
  }

  async send(text) {
    const originalThread = this.idOfThread || '';
    const clientId = randomUUID();
    const run = { turnId: null, stopping: false };
    this.run = run;
    this.error = '';
    this.update();
    const server = this.controller.server;
    try {
      if (!this.thread) {
        const { thread } = await server.request('thread/start', {
          cwd: this.draftCwd,
          model: this.composer?.model
        });
        if (this.run !== run) return;
        this.thread = thread;
        this.loaded = true;
        this.resumed = true;
        await this.saveSelection();
      } else if (!this.resumed) {
        const { thread } = await server.request('thread/resume', { threadId: this.thread.id, excludeTurns: true });
        if (this.run !== run) return;
        this.thread = thread;
        if (thread.status?.type === 'active') {
          throw new Error('该会话正在运行，请等待已有请求完成后再发送。');
        }
        this.resumed = true;
      }
      this.update();
      const { turn } = await server.request('turn/start', {
        threadId: this.thread.id,
        clientUserMessageId: clientId,
        model: this.composer?.model,
        effort: this.composer?.effort,
        input: [{ type: 'text', text, text_elements: [] }]
      });
      this.post({ type: 'sent', threadId: originalThread });
      if (this.run !== run) return;
      run.turnId = turn.id;
      for (const item of turn.items || []) this.putItem(item, turn.id);
      if (turn.status !== 'inProgress') this.complete(turn);
    } catch (error) {
      if (this.run === run) this.run = null;
      this.post({ type: 'sendRejected' });
      throw error;
    } finally {
      this.update();
    }
  }

  async stop() {
    const run = this.run;
    run.stopping = true;
    this.update();
    try {
      await this.controller.server.request('turn/interrupt', { threadId: this.idOfThread, turnId: run.turnId });
    } catch (error) {
      run.stopping = false;
      throw error;
    } finally {
      this.update();
    }
  }

  putItem(raw, turnId) {
    if (raw.type === 'commandExecution' || raw.type === 'fileChange') this.rawItems.set(raw.id, raw);
    const item = displayItem(raw, turnId);
    if (!item?.text) return;
    const index = this.items.findIndex((entry) => entry.id === item.id);
    if (index === -1) this.items.push(item);
    else this.items[index] = item;
  }

  appendDelta(params) {
    const id = `${params.turnId}/${params.itemId}`;
    const index = this.items.findIndex((entry) => entry.id === id);
    if (index === -1) {
      this.items.push({ id, kind: 'agent', title: 'Codex', text: params.delta });
    } else {
      const item = this.items[index];
      this.items[index] = { ...item, text: item.text + params.delta };
    }
  }

  complete(turn) {
    for (const item of turn.items || []) this.putItem(item, turn.id);
    if (turn.error?.message) this.error = turn.error.message;
    else if (turn.status === 'interrupted') this.error = '已停止生成。';
    this.run = null;
    this.requests.clear();
    this.rawItems.clear();
  }

  onNotification(method, params) {
    if (method === 'thread/closed') this.resumed = false;
    if (method === 'thread/name/updated' && this.thread) {
      this.thread.name = params.threadName;
    }
    if (method === 'serverRequest/resolved') this.requests.delete(String(params.requestId));
    const run = this.run;
    if (run) {
      const turnId = params.turnId || params.turn?.id;
      if (run.turnId && turnId && run.turnId !== turnId) return;
      if (method === 'turn/started') run.turnId = turnId;
      if ((method === 'item/started' || method === 'item/completed') && params.item) this.putItem(params.item, turnId);
      if (method === 'item/agentMessage/delta') this.appendDelta(params);
      if (method === 'turn/completed' && params.turn) this.complete(params.turn);
      if (method === 'error' && !params.willRetry && params.error?.message) this.error = params.error.message;
    }
    this.update();
  }

  addRequest(message, process) {
    const { method, params } = message;
    const item = this.rawItems.get(params.itemId);
    const request = { id: String(message.id), rpcId: message.id, method, params, process };
    if (method === APPROVAL_COMMAND) {
      request.title = params.networkApprovalContext ? '允许网络访问？' : '允许执行命令？';
      request.detail = params.networkApprovalContext
        ? JSON.stringify(params.networkApprovalContext, null, 2)
        : [params.cwd || item?.cwd, params.command || item?.command].filter(Boolean).join('\n');
      request.canAccept = Boolean(params.networkApprovalContext || params.command || item?.command) &&
        params.kind !== 'writeStdin' && (!params.availableDecisions || params.availableDecisions.includes('accept'));
      if (params.kind === 'writeStdin') request.title = '终端输入需要确认';
    } else if (method === APPROVAL_FILE) {
      request.title = '允许修改文件？';
      request.detail = (item?.changes || []).map((change) => [change.path, change.diff].filter(Boolean).join('\n')).join('\n\n');
      request.detail ||= params.grantRoot || '';
      request.canAccept = Boolean(item?.changes?.length);
    } else if (method === APPROVAL_PERMISSIONS) {
      request.title = '授予本轮所请求的权限？';
      request.detail = JSON.stringify(params.permissions, null, 2);
    } else if (method === USER_INPUT) {
      request.title = 'Codex 正在等待回答';
      request.questions = params.questions;
    } else {
      return false;
    }
    request.detail = [request.detail, params.reason].filter(Boolean).join('\n\n');
    request.canAccept ??= method === USER_INPUT || Boolean(request.detail);
    this.requests.set(request.id, request);
    this.update();
    return true;
  }

  answer(message) {
    const request = this.requests.get(message.requestId);
    if (!request || !['accept', 'decline'].includes(message.action)) return;
    const accept = message.action === 'accept' && request.canAccept;
    let result = { decision: accept ? 'accept' : 'decline' };
    if (request.method === APPROVAL_PERMISSIONS) {
      result = { scope: 'turn', permissions: accept ? request.params.permissions : {} };
    }
    if (request.method === USER_INPUT) {
      const answers = Object.create(null);
      if (accept) {
        for (const question of request.questions || []) {
          const value = message.answers?.[question.id];
          if (typeof value === 'string' && value.trim()) answers[question.id] = { answers: [value] };
        }
      }
      result = { answers };
    }
    this.controller.server.answer(request.process, request.rpcId, result);
    this.requests.delete(request.id);
    this.update();
  }

  disconnected(error) {
    this.resumed = false;
    this.rawItems.clear();
    this.requests.clear();
    if (this.run) {
      this.run = null;
      this.post({ type: 'sendRejected' });
      this.showError(error);
    } else {
      this.update();
    }
  }

  showError(error) {
    this.error = error.message || String(error);
    if (error.code === 'ENOENT') {
      this.error = '未找到 Codex CLI。请安装官方 Codex 扩展，或在设置中填写 Codex 可执行文件路径。';
    }
    this.update();
  }

  post(message) {
    if (this.ready && this.view) void this.view.webview.postMessage(message);
  }

  update() {
    if (this.frame || !this.ready) return;
    this.frame = setTimeout(() => {
      this.frame = null;
      const requests = Array.from(this.requests.values(), ({ id, title, detail, questions, canAccept }) => {
        return { id, title, detail, questions, canAccept };
      });
      this.post({
        type: 'render',
        threadId: this.idOfThread || '',
        title: this.thread ? threadTitle(this.thread) : '选择会话',
        cwd: this.thread?.cwd || '',
        items: this.items,
        older: Boolean(this.cursor),
        error: this.error,
        loading: this.loading,
        picking: this.picking,
        running: Boolean(this.run),
        canStop: Boolean(this.run?.turnId && !this.run.stopping),
        composer: this.composer && {
          model: this.composer.modelLabel || this.composer.model || (this.thread ? '模型 · 沿用' : '模型 · 默认'),
          effort: this.composer.effort
            ? `推理 · ${EFFORT_NAMES[this.composer.effort] || this.composer.effort}`
            : this.thread ? '推理 · 沿用' : '推理 · 默认',
          location: this.thread?.cwd || this.draftCwd
        },
        requests
      });
    }, 35);
  }
}

class Sidebar {
  constructor(context) {
    this.context = context;
    this.output = vscode.window.createOutputChannel('Codex Split Chat');
    this.server = new AppServer(findCodex, this.output);
    this.panes = [new ChatPane(this, 'codexDual.upper'), new ChatPane(this, 'codexDual.lower')];
    this.server.on('notification', ({ method, params = {} }) => {
      const pane = this.panes.find((candidate) => params.threadId && candidate.idOfThread === params.threadId);
      pane?.onNotification(method, params);
    });
    this.server.on('serverRequest', (message, child) => {
      const pane = this.panes.find((candidate) => message.params?.threadId && candidate.idOfThread === message.params.threadId);
      if (!pane?.addRequest(message, child)) {
        this.server.answer(child, message.id, null, { code: -32601, message: 'This client does not handle the request.' });
      }
    });
    this.server.on('disconnect', (error) => this.panes.forEach((pane) => pane.disconnected(error)));
  }

  other(pane) {
    return this.panes.find((candidate) => candidate !== pane);
  }

  async listModels() {
    const models = [];
    let cursor;
    do {
      const page = await this.server.request('model/list', { limit: 50, cursor, includeHidden: false });
      models.push(...page.data.filter((entry) => !entry.hidden && entry.model));
      cursor = page.nextCursor;
    } while (cursor);
    return models;
  }

  async pickThread(pane) {
    const folders = workspaces();
    const excluded = this.other(pane).idOfThread;
    let local = folders.length > 0;
    let cursor;
    let displayed = [];
    for (;;) {
      const page = await this.server.request('thread/list', {
        limit: 60,
        cursor,
        sortKey: 'updated_at',
        cwd: local ? folders : undefined,
        excludedThreadIds: excluded ? [excluded] : undefined,
        sourceKinds: ALL_SOURCES,
        modelProviders: []
      });
      displayed = [...displayed, ...page.data.filter((thread) => thread.id !== excluded)];
      const items = displayed.map((thread) => ({
        label: threadTitle(thread),
        description: thread.id === pane.idOfThread ? '当前会话' : undefined,
        detail: [thread.cwd, thread.updatedAt && new Date(thread.updatedAt * 1000).toLocaleString()].filter(Boolean).join(' · '),
        thread
      }));
      if (folders.length) items.unshift({ label: local ? ALL_SCOPE : CURRENT_SCOPE, action: 'scope', alwaysShow: true });
      if (page.nextCursor) items.push({ label: '加载更多会话', action: 'more', alwaysShow: true });
      if (!displayed.length) items.push({ label: '此范围没有本地会话', action: 'close', alwaysShow: true });
      const picked = await vscode.window.showQuickPick(items, {
        title: pane.id.endsWith('upper') ? '选择上方会话' : '选择下方会话',
        placeHolder: local ? '当前工作区 · 输入标题或路径筛选' : '全部本地会话 · 输入标题或路径筛选',
        matchOnDescription: true,
        matchOnDetail: true
      });
      if (picked?.action === 'more') {
        cursor = page.nextCursor;
      } else if (picked?.action === 'scope') {
        local = !local;
        cursor = undefined;
        displayed = [];
      } else {
        return picked?.thread;
      }
    }
  }

  dispose() {
    this.server.dispose();
    this.output.dispose();
    for (const pane of this.panes) clearTimeout(pane.frame);
  }
}

function viewHtml(webview, media) {
  const nonce = randomBytes(16).toString('base64');
  const styles = webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.css'));
  const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.js'));
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${styles}">
  <title>Codex Split Chat</title>
</head>
<body>
  <header class="toolbar">
    <button class="thread-button" id="choose" type="button" title="选择已有会话"><span id="title">选择会话</span><span aria-hidden="true">⌄</span></button>
    <button class="icon-button" id="refresh" type="button" aria-label="刷新历史" title="刷新历史" hidden>↻</button>
    <button class="icon-button" id="new" type="button" aria-label="新建会话" title="新建会话">＋</button>
  </header>
  <section id="transcript" tabindex="0" aria-label="聊天记录">
    <button class="older" id="older" type="button" hidden>加载更早的消息</button>
    <p class="empty" id="empty">选择一段已有会话，或输入消息开始聊天。</p>
    <div id="messages"></div>
  </section>
  <div class="footer">
    <div id="notice" role="status" hidden></div>
    <div id="requests"></div>
    <form id="composer">
      <div class="compose-location" id="compose-location" hidden>
        <span id="location-label"></span>
      </div>
      <label class="sr-only" for="prompt">消息</label>
      <textarea id="prompt" rows="2" placeholder="输入消息…" spellcheck="false"></textarea>
      <div id="compose-options" hidden>
        <button class="option-button" id="model" type="button" title="选择模型"
          aria-haspopup="menu" aria-controls="composer-menu" aria-expanded="false">模型 · 默认</button>
        <button class="option-button" id="effort" type="button" title="选择推理强度"
          aria-haspopup="menu" aria-controls="composer-menu" aria-expanded="false">推理 · 默认</button>
      </div>
      <div class="compose-actions">
        <button class="primary" id="send" type="submit" disabled>发送</button>
        <button class="secondary" id="stop" type="button" hidden>停止</button>
      </div>
    </form>
  </div>
  <div id="composer-menu" role="menu" tabindex="-1" hidden></div>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

function activate(context) {
  const sidebar = new Sidebar(context);
  context.subscriptions.push(sidebar);
  for (const pane of sidebar.panes) {
    context.subscriptions.push(vscode.window.registerWebviewViewProvider(pane.id, pane, {
      webviewOptions: { retainContextWhenHidden: true }
    }));
  }
  context.subscriptions.push(vscode.commands.registerCommand('codexDual.open', () => {
    return vscode.commands.executeCommand('codexDual.upper.focus');
  }));
}

module.exports = { activate };
