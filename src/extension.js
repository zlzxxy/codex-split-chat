const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, randomUUID } = require('node:crypto');
const { AppServer } = require('./app-server');
const { displayItem, loadHistory, threadTitle } = require('./history');
const { resolveFileLink, formatEditorSelection } = require('./editor-context');
const { describeFileChanges, FileDiffDocuments } = require('./file-diff');

const ALL_SOURCES = ['vscode', 'cli', 'appServer'];
const APPROVAL_COMMAND = 'item/commandExecution/requestApproval';
const APPROVAL_FILE = 'item/fileChange/requestApproval';
const APPROVAL_PERMISSIONS = 'item/permissions/requestApproval';
const USER_INPUT = 'item/tool/requestUserInput';
const PANE_IDS = ['codexDual.upper', 'codexDual.lower', 'codexDual.third', 'codexDual.fourth'];
const VIEW_ID = 'codexDual.upper';
const LAYOUT_KEY = 'codexDual.layout';
const EFFORT_NAMES = {
  none: '无', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高'
};

async function findCodex() {
  const configured = vscode.workspace.getConfiguration('codexDual').get('executable', '').trim();
  if (configured) {
    if (!path.isAbsolute(configured)) throw new Error('请在 Codex Split Chat 设置中填写 Codex 可执行文件的绝对路径。');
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
    const saved = controller.context.workspaceState.get(id);
    const savedId = typeof saved === 'string' ? saved : saved?.threadId;
    this.thread = savedId ? { id: savedId, name: '上次打开的会话' } : null;
    this.composer = saved?.composer || {};
    this.draftCwd = saved?.cwd || workspaceForNewThread();
    this.items = [];
    this.rawItems = new Map();
    this.requests = new Map();
    this.cursor = null;
    this.loaded = false;
    this.loading = false;
    this.resumed = false;
    this.run = null;
    this.error = '';
    this.composerOptions = null;
    this.sessionOptions = null;
    this.editorSelections = [];
    this.frame = null;
    this.ready = false;
  }

  detach() {
    this.ready = false;
    this.composerOptions = null;
    this.sessionOptions = null;
    clearTimeout(this.frame);
    this.frame = null;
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
      case 'sessionOptions':
        if (!this.run && !this.loading && Number.isSafeInteger(message.requestId)) {
          await this.showSessionOptions(message);
        }
        break;
      case 'moreSessions': {
        const request = this.sessionOptions;
        if (request && request.requestId === message.requestId && request.cursor && !request.loading && !this.run && !this.loading) {
          await this.loadSessionOptions(request);
        }
        break;
      }
      case 'selectSession': {
        const request = this.sessionOptions;
        if (!request || request.requestId !== message.requestId || this.run || this.loading) return;
        const thread = request.threads.get(message.threadId);
        if (thread) {
          this.sessionOptions = null;
          await this.select(thread);
        }
        break;
      }
      case 'new':
        if (!this.run && !this.loading) {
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
        if (this.thread && !this.run && !this.loading) await this.refresh();
        break;
      case 'older':
        if (this.thread && this.cursor && !this.loading) await this.older();
        break;
      case 'send':
        if (!this.run && !this.loading && typeof message.text === 'string' && message.text.trim()) {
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
      case 'openFile':
        await this.openFile(message.target);
        break;
      case 'openFileDiff':
        await this.openFileDiff(message);
        break;
    }
  }

  async openFileDiff({ threadId, itemId, index }) {
    if (threadId !== this.idOfThread || !Number.isSafeInteger(index) || index < 0) return;
    const change = this.items.find(({ id }) => id === itemId)?.fileChanges?.[index];
    if (!change) return;
    const opened = await this.controller.fileDiffs.open(`${threadId}/${itemId}/${index}`, change);
    if (!opened) void vscode.window.showInformationMessage('这一条文件改动没有可比较的文本补丁。');
  }

  async openFile(target) {
    const file = resolveFileLink(target, this.thread?.cwd || this.draftCwd);
    if (!file) {
      void vscode.window.showWarningMessage('无法打开此文件链接。');
      return;
    }
    const resource = vscode.Uri.file(file.filename);
    try {
      const stat = await vscode.workspace.fs.stat(resource);
      if (!(stat.type & vscode.FileType.File)) throw new Error('Not a file');
      if (file.external) {
        if (!await vscode.env.openExternal(resource)) throw new Error('No file association');
      } else if (file.line) {
        const document = await vscode.workspace.openTextDocument(resource);
        const position = document.validatePosition(new vscode.Position(file.line - 1, file.column - 1));
        await vscode.window.showTextDocument(document, { selection: new vscode.Range(position, position), preview: false });
      } else {
        await vscode.commands.executeCommand('vscode.open', resource, { preview: false });
      }
    } catch {
      void vscode.window.showWarningMessage(`无法打开文件「${path.basename(file.filename)}」。请检查文件是否存在，或是否已安装支持该格式的应用。`);
    }
  }

  queueEditorSelection(text, threadId) {
    this.editorSelections.push({ text, threadId });
    this.update();
  }

  async showSessionOptions(message) {
    const folders = workspaces();
    const request = {
      requestId: message.requestId,
      folders,
      scope: folders.length && message.scope !== 'all' ? 'workspace' : 'all',
      excluded: this.controller.otherThreadIds(this),
      threads: new Map()
    };
    this.sessionOptions = request;
    await this.loadSessionOptions(request);
  }

  async loadSessionOptions(request) {
    request.loading = true;
    let error;
    try {
      const page = await this.controller.server.request('thread/list', {
        limit: 60,
        cursor: request.cursor,
        sortKey: 'updated_at',
        cwd: request.scope === 'workspace' ? request.folders : undefined,
        excludedThreadIds: request.excluded.length ? request.excluded : undefined,
        sourceKinds: ALL_SOURCES,
        modelProviders: []
      });
      for (const thread of page.data) {
        if (!request.excluded.includes(thread.id)) request.threads.set(thread.id, thread);
      }
      request.cursor = page.nextCursor;
    } catch (failure) {
      error = failure.code === 'ENOENT' ? '未找到 Codex CLI。请检查扩展设置。' : failure.message || String(failure);
    } finally {
      request.loading = false;
    }
    if (this.sessionOptions !== request) return;
    const excluded = this.controller.otherThreadIds(this);
    const rows = [...request.threads.values()].filter((thread) => !excluded.includes(thread.id)).map((thread) => ({
      value: thread.id,
      label: threadTitle(thread),
      description: [thread.cwd, thread.updatedAt && new Date(thread.updatedAt * 1000).toLocaleString()].filter(Boolean).join(' · ')
    }));
    this.post({
      type: 'sessionOptions', requestId: request.requestId, scope: request.scope, canScope: request.folders.length > 0,
      rows, selected: this.idOfThread, hasMore: Boolean(request.cursor), error
    });
  }

  async select(thread) {
    if (thread && this.controller.otherThreadIds(this).includes(thread.id)) {
      throw new Error('另一面板已打开这段会话，请选择另一段。');
    }
    if (thread && this.idOfThread === thread.id) return this.refresh();
    const previousId = this.idOfThread;
    const unsubscribe = this.resumed;
    this.sessionOptions = null;
    this.thread = thread;
    this.composer = {};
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
    const value = this.thread && !this.composer.model && !this.composer.effort
      ? this.idOfThread
      : { threadId: this.idOfThread, composer: this.composer, cwd: this.thread?.cwd || this.draftCwd };
    return this.controller.context.workspaceState.update(this.id, value);
  }

  canConfigureComposer() {
    return !this.run && !this.loading;
  }

  async showComposerOptions(requestId, option) {
    const request = { requestId, option, composer: this.composer, rows: [] };
    this.composerOptions = request;
    const isCurrent = () => this.composerOptions === request && this.composer === request.composer && this.canConfigureComposer();
    try {
      request.models = await this.controller.listModels(this.thread?.modelProvider);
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
        label: option === 'effort' && request.composer.model
          ? '使用所选模型的默认推理强度'
          : this.thread ? '沿用会话设置' : '沿用 Codex 默认设置'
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
      const selected = request.models.find((entry) => entry.model === this.composer.model);
      const defaultEffort = selected?.defaultReasoningEffort;
      const effort = message.value || (request.rows.some((row) => row.value === defaultEffort) ? defaultEffort : undefined);
      this.composer = { ...this.composer, effort };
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
    const { model, effort } = this.composer;
    const run = { turnId: null, stopping: false };
    this.run = run;
    this.error = '';
    this.update();
    const server = this.controller.server;
    try {
      if (!this.thread) {
        const { thread } = await server.request('thread/start', {
          cwd: this.draftCwd,
          model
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
      const thread = this.thread;
      const { turn } = await server.request('turn/start', {
        threadId: thread.id,
        clientUserMessageId: clientId,
        model,
        effort,
        input: [{ type: 'text', text, text_elements: [] }]
      });
      if (this.thread === thread) {
        if (model) thread.model = model;
        if (effort) thread.reasoningEffort = effort;
      }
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
      request.fileChangeId = `${params.turnId}/${params.itemId}`;
      request.files = describeFileChanges(item?.changes || []);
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
    if (this.ready) this.controller.post({ ...message, paneId: this.id });
  }

  update() {
    if (this.frame || !this.ready) return;
    this.frame = setTimeout(() => {
      this.frame = null;
      const requests = Array.from(this.requests.values(), ({ id, title, detail, questions, canAccept, fileChangeId, files }) => {
        return { id, title, detail, questions, canAccept, fileChangeId, files };
      });
      const effort = this.composer.effort || this.thread?.reasoningEffort;
      this.post({
        type: 'render',
        threadId: this.idOfThread || '',
        title: this.thread ? threadTitle(this.thread) : '选择会话',
        cwd: this.thread?.cwd || '',
        items: this.items.map((item) => {
          if (!item.fileChanges) return item;
          const { fileChanges, ...summary } = item;
          return summary;
        }),
        older: Boolean(this.cursor),
        error: this.error,
        loading: this.loading,
        running: Boolean(this.run),
        canStop: Boolean(this.run?.turnId && !this.run.stopping),
        composer: {
          model: this.composer.modelLabel || this.composer.model || this.thread?.model ||
            (this.thread ? '模型 · 沿用' : '模型 · 默认'),
          effort: effort ? `推理 · ${EFFORT_NAMES[effort] || effort}` : this.thread ? '推理 · 沿用' : '推理 · 默认',
          location: this.thread?.cwd || this.draftCwd
        },
        requests
      });
      for (const selection of this.editorSelections.splice(0)) {
        this.post({ type: 'appendEditorSelection', ...selection });
      }
    }, 35);
  }
}

class Sidebar {
  constructor(context, fileDiffs) {
    this.context = context;
    this.fileDiffs = fileDiffs;
    this.output = vscode.window.createOutputChannel('Codex Split Chat');
    this.server = new AppServer(findCodex, this.output);
    this.panes = new Map(PANE_IDS.map((id) => [id, new ChatPane(this, id)]));
    const saved = context.workspaceState.get(LAYOUT_KEY);
    const open = Array.isArray(saved?.open) ? [...new Set(saved.open.filter((id) => this.panes.has(id)))] : [];
    this.open = open.length ? open : PANE_IDS.slice(0, 2);
    const lastLinear = saved?.direction === 'grid' ? saved.lastLinear : saved?.direction;
    this.lastLinear = lastLinear === 'horizontal' ? 'horizontal' : 'vertical';
    this.direction = saved?.direction === 'grid' && this.open.length === PANE_IDS.length ? 'grid' : this.lastLinear;
    this.view = null;
    this.ready = false;
    this.server.on('notification', ({ method, params = {} }) => {
      const pane = this.paneForThread(params.threadId);
      pane?.onNotification(method, params);
    });
    this.server.on('serverRequest', (message, child) => {
      const pane = this.paneForThread(message.params?.threadId);
      if (!pane?.addRequest(message, child)) {
        this.server.answer(child, message.id, null, { code: -32601, message: 'This client does not handle the request.' });
      }
    });
    this.server.on('disconnect', (error) => this.panes.forEach((pane) => pane.disconnected(error)));
  }

  resolveWebviewView(view) {
    this.view = view;
    this.ready = false;
    this.panes.forEach((pane) => pane.detach());
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const listener = view.webview.onDidReceiveMessage((message) => {
      if (this.view !== view) return;
      const pane = this.panes.get(message?.paneId);
      void this.onMessage(message, pane).catch((error) => {
        if (pane) pane.showError(error);
        else this.output.appendLine(error.message || String(error));
      });
    });
    const dispose = view.onDidDispose(() => {
      listener.dispose();
      dispose.dispose();
      if (this.view !== view) return;
      this.view = null;
      this.ready = false;
      this.panes.forEach((pane) => pane.detach());
    });
    view.webview.html = viewHtml(view.webview, media);
  }

  async onMessage(message, pane) {
    switch (message?.type) {
      case 'layoutReady':
        this.ready = true;
        this.publishLayout();
        break;
      case 'layoutDirection': {
        const { direction } = message;
        if (direction === 'grid') {
          if (this.open.length !== PANE_IDS.length) return;
        } else if (direction === 'horizontal' || direction === 'vertical') {
          this.lastLinear = direction;
        } else {
          return;
        }
        this.direction = direction;
        await this.saveLayout();
        break;
      }
      case 'addPane': {
        const id = PANE_IDS.find((candidate) => !this.open.includes(candidate));
        if (!id) return;
        const added = this.panes.get(id);
        this.open.push(id);
        if (this.otherThreadIds(added).includes(added.idOfThread)) await added.select(null);
        await this.saveLayout();
        break;
      }
      case 'closePane':
        if (!pane || this.open.length === 1 || !this.open.includes(pane.id) || pane.run || pane.loading) return;
        pane.detach();
        this.open = this.open.filter((id) => id !== pane.id);
        if (this.direction === 'grid') this.direction = this.lastLinear;
        if (pane.resumed) {
          pane.resumed = false;
          void this.server.request('thread/unsubscribe', { threadId: pane.idOfThread }).catch(() => {});
        }
        await this.saveLayout();
        break;
      default:
        if (pane && this.open.includes(pane.id)) await pane.onMessage(message);
    }
  }

  post(message) {
    if (this.ready && this.view) void this.view.webview.postMessage(message);
  }

  publishLayout() {
    this.post({ type: 'layout', open: [...this.open], direction: this.direction, limit: PANE_IDS.length });
  }

  saveLayout() {
    this.publishLayout();
    this.updatePaneCount();
    return this.context.workspaceState.update(LAYOUT_KEY, {
      open: [...this.open], direction: this.direction, lastLinear: this.lastLinear
    });
  }

  updatePaneCount() {
    void vscode.commands.executeCommand('setContext', 'codexDual.paneCount', this.open.length);
  }

  async sendEditorSelection(index, resource) {
    const pane = this.panes.get(this.open[index]);
    if (!pane) return;
    const active = vscode.window.activeTextEditor;
    const matches = (editor) => editor?.document.uri.toString() === resource?.toString();
    const editor = resource && !matches(active) ? vscode.window.visibleTextEditors.find(matches) : active;
    if (!editor) return;
    const filename = vscode.workspace.asRelativePath(editor.document.uri, false);
    const selected = formatEditorSelection(editor, filename);
    if (!selected) {
      void vscode.window.showInformationMessage('请先在编辑器中选中要发送的代码。');
      return;
    }
    const threadId = pane.idOfThread || '';
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    pane.queueEditorSelection(selected, threadId);
  }

  paneForThread(threadId) {
    if (!threadId) return undefined;
    return this.open.map((id) => this.panes.get(id)).find((pane) => pane.idOfThread === threadId);
  }

  otherThreadIds(pane) {
    return this.open.filter((id) => id !== pane.id).map((id) => this.panes.get(id).idOfThread).filter(Boolean);
  }

  async listModels(modelProvider) {
    const models = [];
    let cursor;
    do {
      const page = await this.server.request('model/list', { limit: 50, cursor, includeHidden: false, modelProvider });
      models.push(...page.data.filter((entry) => !entry.hidden && entry.model));
      cursor = page.nextCursor;
    } while (cursor);
    return models;
  }

  dispose() {
    this.server.dispose();
    this.output.dispose();
    this.panes.forEach((pane) => pane.detach());
  }
}

function viewHtml(webview, media) {
  const nonce = randomBytes(16).toString('base64');
  const styles = webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.css'));
  const markdownScript = webview.asWebviewUri(vscode.Uri.joinPath(media, 'markdown.js'));
  const paneScript = webview.asWebviewUri(vscode.Uri.joinPath(media, 'pane.js'));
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
  <div class="layout-toolbar">
    <div class="layout-buttons" role="group" aria-label="排列方式">
      <button id="vertical" class="secondary" type="button" title="上下排列" aria-pressed="true">竖排</button>
      <button id="horizontal" class="secondary" type="button" title="左右排列" aria-pressed="false">横排</button>
      <button id="grid" class="secondary" type="button" title="打开四个面板后可用"
        aria-label="2×2 布局" aria-pressed="false" disabled>2×2</button>
    </div>
    <button id="add-pane" class="secondary" type="button" disabled>＋ 添加面板</button>
  </div>
  <main class="pane-layout" id="panes" data-direction="vertical" aria-label="会话面板"></main>
  <template id="pane-template">
    <section class="chat-pane">
      <header class="toolbar">
        <span class="pane-number" data-part="number" aria-hidden="true"></span>
        <button class="thread-button" data-part="choose" type="button" title="选择已有会话"
          aria-haspopup="dialog" aria-expanded="false"><span data-part="title">选择会话</span><span aria-hidden="true">⌄</span></button>
        <button class="icon-button" data-part="refresh" type="button" aria-label="刷新历史" title="刷新历史" hidden>↻</button>
        <button class="icon-button" data-part="new" type="button" aria-label="新建会话" title="新建会话">＋</button>
        <button class="icon-button" data-part="maximize" type="button" aria-label="放大会话面板"
          title="放大会话面板" aria-pressed="false" disabled>⤢</button>
        <button class="icon-button" data-part="close" type="button" aria-label="关闭面板" title="关闭面板">×</button>
      </header>
      <section data-part="transcript" tabindex="0" aria-label="聊天记录">
        <button class="older" data-part="older" type="button" hidden>加载更早的消息</button>
        <p class="empty" data-part="empty">选择一段已有会话，或输入消息开始聊天。</p>
        <div data-part="messages"></div>
      </section>
      <div class="footer">
        <div data-part="notice" role="status" hidden></div>
        <div data-part="requests"></div>
        <form data-part="composer">
          <div class="compose-location" data-part="compose-location" hidden><span data-part="location-label"></span></div>
          <textarea data-part="prompt" aria-label="消息" rows="2" placeholder="输入消息…" spellcheck="false"></textarea>
          <div data-part="compose-options" hidden>
            <button class="option-button" data-part="model" type="button" title="选择模型"
              aria-haspopup="menu" aria-expanded="false">模型 · 默认</button>
            <button class="option-button" data-part="effort" type="button" title="选择推理强度"
              aria-haspopup="menu" aria-expanded="false">推理 · 默认</button>
          </div>
          <div class="compose-actions">
            <button class="primary" data-part="send" type="submit" disabled>发送</button>
            <button class="secondary" data-part="stop" type="button" hidden>停止</button>
          </div>
        </form>
      </div>
      <div data-part="composer-menu" role="menu" tabindex="-1" hidden></div>
    </section>
  </template>
  <script nonce="${nonce}" src="${markdownScript}"></script>
  <script nonce="${nonce}" src="${paneScript}"></script>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

function activate(context) {
  const fileDiffs = new FileDiffDocuments(vscode);
  const sidebar = new Sidebar(context, fileDiffs);
  context.subscriptions.push(sidebar, fileDiffs);
  sidebar.updatePaneCount();
  context.subscriptions.push(vscode.window.registerWebviewViewProvider(VIEW_ID, sidebar, {
    webviewOptions: { retainContextWhenHidden: true }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('codexDual.open', () => {
    return vscode.commands.executeCommand(`${VIEW_ID}.focus`);
  }));
  for (const [index] of PANE_IDS.entries()) {
    context.subscriptions.push(vscode.commands.registerCommand(`codexDual.sendSelection${index + 1}`, (resource) => {
      return sidebar.sendEditorSelection(index, resource);
    }));
  }
}

module.exports = { activate };
