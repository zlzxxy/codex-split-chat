const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { join } = require('node:path');
const Module = require('node:module');
const { AppServer } = require('../src/app-server');

const nextEvents = new Map();
const providers = new Map();
const stored = new Map();
const backendCalls = [];
const commands = new Map();
const commandCalls = [];
const shownFiles = [];
const externalFiles = [];
const diffProviders = new Map();
const historicalChange = {
  id: 'recorded-change', type: 'fileChange', status: 'completed',
  changes: [{ path: 'recorded.js', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-old recorded\n+new recorded\n' }]
};
const model = {
  model: 'fake-code',
  displayName: 'Fixture Code',
  isDefault: true,
  defaultReasoningEffort: 'medium',
  supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'high' }]
};
const alternate = {
  model: 'fixture-fast',
  displayName: 'Fixture Fast',
  defaultReasoningEffort: 'low',
  supportedReasoningEfforts: [{ reasoningEffort: 'low' }]
};
const threads = [
  { id: 'first', name: 'Upper Original', cwd: 'C:\\demo', model: alternate.model, reasoningEffort: 'low', modelProvider: 'openai' },
  { id: 'second', name: 'Lower Original', cwd: 'C:\\demo' },
  { id: 'third', name: 'Third Original', cwd: 'C:\\demo' },
  { id: 'fourth', name: 'Fourth Original', cwd: 'C:\\demo' },
  { id: 'outside', name: 'Outside Workspace', cwd: 'C:\\other' }
];
const api = {
  Uri: {
    joinPath: join, file: (fsPath) => ({ fsPath }),
    from: ({ scheme, path }) => ({ scheme, path, toString: () => scheme + ':' + path })
  },
  FileType: { File: 1 },
  Position: class {
    constructor(line, character) { Object.assign(this, { line, character }); }
  },
  Range: class {
    constructor(start, end) { Object.assign(this, { start, end }); }
  },
  env: { openExternal: async (uri) => { externalFiles.push(uri.fsPath); return true; } },
  extensions: { getExtension() {} },
  workspace: {
    workspaceFolders: [{ uri: { scheme: 'file', fsPath: 'C:\\demo' } }],
    asRelativePath: () => 'src/fixture.js',
    fs: { stat: async () => ({ type: 1 }) },
    openTextDocument: async (uri) => ({ uri, validatePosition: (position) => position }),
    registerTextDocumentContentProvider: (scheme, provider) => {
      diffProviders.set(scheme, provider);
      return { dispose() {} };
    },
    onDidCloseTextDocument: () => ({ dispose() {} })
  },
  commands: {
    registerCommand: (id, callback) => { commands.set(id, callback); },
    executeCommand: async (id, ...args) => { commandCalls.push([id, ...args]); }
  },
  window: {
    createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
    registerWebviewViewProvider: (id, pane) => { providers.set(id, pane); },
    showTextDocument: async (document, options) => { shownFiles.push({ document, options }); },
    showQuickPick: () => { throw new Error('Session selection should stay in its pane'); }
  }
};
function loadExtension() {
  const load = Module._load;
  Module._load = function (id, ...args) { return id === 'vscode' ? api : load.call(this, id, ...args); };
  try {
    delete require.cache[require.resolve('../src/extension')];
    return require('../src/extension');
  } finally {
    Module._load = load;
  }
}
const { activate } = loadExtension();
AppServer.prototype.request = async function (method, params) {
  backendCalls.push([method, params]);
  const thread = threads.find(({ id }) => id === params.threadId);
  switch (method) {
    case 'thread/list': {
      const matching = threads.filter(({ id, cwd }) => !params.excludedThreadIds?.includes(id) &&
        (!params.cwd || params.cwd.includes(cwd)));
      const offset = Number(params.cursor || 0);
      const end = offset + 2;
      return { data: matching.slice(offset, end), nextCursor: end < matching.length ? String(end) : null };
    }
    case 'thread/unsubscribe': return {};
    case 'model/list': return { data: [model, alternate] };
    case 'thread/start': {
      const created = { id: 'draft-thread', model: params.model, cwd: params.cwd };
      threads.push(created);
      return { thread: created };
    }
    case 'thread/read':
    case 'thread/resume': return { thread };
    case 'thread/turns/list': {
      const items = [{ id: 'reuse-this-id', type: 'agentMessage', text: thread.name }];
      if (thread.id === 'third') items.push(historicalChange);
      return { data: [{ id: 'history', items }] };
    }
    case 'turn/start': {
      const turn = { id: 'live', status: 'inProgress', items: [] };
      nextEvents.set(thread.id, () => {
        this.emit('notification', { method: 'turn/started', params: { threadId: thread.id, turn } });
        this.emit('notification', { method: 'item/agentMessage/delta', params: {
          threadId: thread.id, turnId: turn.id, itemId: 'reuse-this-id', delta: `stream-${thread.id}`
        } });
        this.emit('notification', { method: 'turn/completed', params: {
          threadId: thread.id, turn: { ...turn, status: 'completed' }
        } });
      });
      return { turn };
    }
    default: throw Error(method);
  }
};

function webview() {
  let handler;
  let layout;
  const rendered = new Map();
  const options = new Map();
  const sessions = new Map();
  const selections = new Map();
  providers.get('codexDual.upper').resolveWebviewView({
    webview: {
      asWebviewUri: (uri) => uri,
      onDidReceiveMessage: (listener) => { handler = listener; return { dispose() {} }; },
      postMessage: (message) => {
        if (message.type === 'layout') layout = message;
        if (message.type === 'render') rendered.set(message.paneId, message);
        if (message.type === 'composerOptions') options.set(message.paneId, message);
        if (message.type === 'sessionOptions') sessions.set(message.paneId, message);
        if (message.type === 'appendEditorSelection') selections.set(message.paneId, message);
        return true;
      }
    },
    onDidDispose: () => ({ dispose() {} })
  });
  return {
    post: (message) => handler(message),
    layout: () => layout,
    pane: (id) => ({
      post: (message) => handler({ ...message, paneId: id }),
      render: () => rendered.get(id),
      options: () => options.get(id),
      sessions: () => sessions.get(id),
      selection: () => selections.get(id)
    })
  };
}

async function main() {
  const subscriptions = [];
  const context = {
    extensionUri: join(__dirname, '..'),
    subscriptions,
    workspaceState: {
      get: (key) => stored.get(key),
      update: async (key, value) => { stored.set(key, value); }
    }
  };
  activate(context);
  const firstTwo = ['codexDual.upper', 'codexDual.lower'];
  const allFour = [...firstTwo, 'codexDual.third', 'codexDual.fourth'];
  const board = webview();
  board.post({ type: 'layoutReady' });
  assert.deepEqual(board.layout().open, firstTwo);
  assert.equal(board.layout().direction, 'vertical');
  board.post({ type: 'layoutDirection', direction: 'grid' });
  assert.equal(board.layout().direction, 'vertical');
  for (let i = 0; i < 3; i++) board.post({ type: 'addPane' });
  assert.deepEqual(board.layout().open, allFour);
  const [upper, lower, third, fourth] = allFour.map(board.pane);
  upper.post({ type: 'ready' });
  lower.post({ type: 'ready' });
  upper.post({ type: 'sessionOptions', requestId: 10 });
  await wait(0);
  assert.equal(upper.sessions().scope, 'workspace');
  assert.equal(upper.sessions().canScope, true);
  assert.deepEqual(upper.sessions().rows.map(({ value }) => value), ['first', 'second']);
  assert.equal(lower.sessions(), undefined);
  upper.post({ type: 'moreSessions', requestId: 10 });
  await wait(0);
  assert.deepEqual(upper.sessions().rows.map(({ value }) => value), ['first', 'second', 'third', 'fourth']);
  assert.equal(upper.sessions().hasMore, false);
  upper.post({ type: 'sessionOptions', requestId: 11, scope: 'all' });
  await wait(0);
  assert.equal(upper.sessions().scope, 'all');
  assert.equal(backendCalls.filter(([method]) => method === 'thread/list').at(-1)[1].cwd, undefined);
  upper.post({ type: 'selectSession', requestId: 10, threadId: 'third' });
  upper.post({ type: 'selectSession', requestId: 11, threadId: 'third' });
  assert.equal(stored.get('codexDual.upper'), undefined);
  upper.post({ type: 'selectSession', requestId: 11, threadId: 'first' });
  await wait(65);
  await selectSession(lower, 10, 'second');
  third.post({ type: 'ready' });
  fourth.post({ type: 'ready' });
  await selectSession(third, 10, 'third');
  await selectSession(fourth, 10, 'fourth');
  const changeItem = third.render().items.find((item) => item.id === 'history/recorded-change');
  assert.deepEqual(changeItem.files, [{ index: 0, path: 'recorded.js', destination: '', canCompare: true }]);
  assert.equal(changeItem.fileChanges, undefined);
  upper.post({ type: 'openFileDiff', threadId: 'third', itemId: changeItem.id, index: 0 });
  await wait(0);
  assert(!commandCalls.some(([id]) => id === 'vscode.diff'));
  third.post({ type: 'openFileDiff', threadId: 'third', itemId: changeItem.id, index: 0 });
  await wait(0);
  const [, left, right, title] = commandCalls.find(([id]) => id === 'vscode.diff');
  assert.match(title, /recorded\.js · Codex 改动片段/);
  assert.match(diffProviders.get(left.scheme).provideTextDocumentContent(left), /old recorded/);
  assert.match(diffProviders.get(right.scheme).provideTextDocumentContent(right), /new recorded/);
  assert.deepEqual(commandCalls.filter(([id]) => id === 'setContext').at(-1),
    ['setContext', 'codexDual.paneCount', 4]);
  const codeFile = join(__dirname, 'fixture.js');
  api.window.activeTextEditor = {
    document: { uri: { toString: () => codeFile }, languageId: 'javascript', getText: () => 'const proof = true;' },
    selections: [{ start: { line: 3 }, end: { line: 3, character: 18 } }]
  };
  await commands.get('codexDual.sendSelection3')(api.window.activeTextEditor.document.uri);
  api.window.activeTextEditor = undefined;
  await wait(65);
  assert.equal(third.selection().threadId, 'third');
  assert.match(third.selection().text, /src\/fixture\.js（第 4 行）[\s\S]+const proof = true;/);
  assert.equal(upper.selection(), undefined);
  assert.equal(fourth.selection(), undefined);
  assert(!backendCalls.some(([method]) => method === 'turn/start'));

  third.post({ type: 'openFile', target: codeFile + ':4:2' });
  const workbook = join(__dirname, 'fixture results.xlsx');
  fourth.post({ type: 'openFile', target: workbook });
  await wait(0);
  assert.equal(shownFiles[0].document.uri.fsPath, codeFile);
  assert.equal(shownFiles[0].options.selection.start.line, 3);
  assert.equal(shownFiles[0].options.selection.start.character, 1);
  assert.deepEqual(externalFiles, [workbook]);
  assert.deepEqual(backendCalls.filter(([method]) => method === 'thread/list').at(-1)[1].excludedThreadIds,
    ['first', 'second', 'third']);
  assert.equal(upper.render().title, 'Upper Original');
  assert.equal(lower.render().title, 'Lower Original');
  assert.equal(upper.render().items[0].text, 'Upper Original');
  assert.equal(lower.render().items[0].text, 'Lower Original');
  assert(!backendCalls.some(([method]) => method === 'thread/resume'));
  assert.equal(upper.render().composer.model, alternate.model);
  assert.equal(upper.render().composer.effort, '推理 · 低');
  assert.equal(lower.render().composer.model, '模型 · 沿用');
  upper.post({ type: 'composerOptions', option: 'effort', requestId: 12 });
  await wait(0);
  assert.deepEqual(upper.options().rows.map(({ value }) => value), ['', 'low']);
  assert.equal(backendCalls.filter(([method]) => method === 'model/list').at(-1)[1].modelProvider, 'openai');
  upper.post({ type: 'composerOptions', option: 'model', requestId: 13 });
  await wait(0);
  upper.post({ type: 'setComposerOption', option: 'model', requestId: 13, value: model.model });
  await wait(65);
  assert.equal(upper.render().composer.model, model.displayName);
  upper.post({ type: 'composerOptions', option: 'effort', requestId: 14 });
  await wait(0);
  assert.deepEqual(upper.options().rows.map(({ value }) => value), ['', 'medium', 'high']);
  upper.post({ type: 'setComposerOption', option: 'effort', requestId: 14, value: 'high' });
  await wait(65);
  assert.equal(stored.get('codexDual.upper').threadId, 'first');
  assert.equal(stored.get('codexDual.upper').composer.effort, 'high');
  upper.post({ type: 'send', text: 'upper prompt' });
  lower.post({ type: 'send', text: 'lower prompt' });
  third.post({ type: 'send', text: 'third prompt' });
  fourth.post({ type: 'send', text: 'fourth prompt' });
  await wait(65);
  assert([upper, lower, third, fourth].every((pane) => pane.render().running));
  const sidebar = subscriptions[0];
  const approval = { threadId: 'third', turnId: 'live', itemId: 'pending-change' };
  const change = { path: 'approval.js', kind: { type: 'update' }, diff: '@@ proposed\n-old\n+new\n' };
  sidebar.server.emit('notification', { method: 'item/started', params: {
    ...approval, item: { id: approval.itemId, type: 'fileChange', status: 'inProgress', changes: [change] }
  } });
  sidebar.server.emit('serverRequest', { id: 8, method: 'item/fileChange/requestApproval', params: approval }, {});
  await wait(65);
  const pending = third.render().requests[0];
  assert.equal(pending.fileChangeId, 'live/pending-change');
  assert.equal(pending.files[0].path, 'approval.js');
  third.post({ type: 'openFileDiff', threadId: 'third', itemId: pending.fileChangeId, index: 0 });
  await wait(0);
  assert.match(commandCalls.filter(([id]) => id === 'vscode.diff').at(-1)[3], /approval\.js/);
  assert.equal(third.render().requests[0].id, pending.id);
  const existingTurn = backendCalls.find(([method, params]) => method === 'turn/start' && params.threadId === 'first')[1];
  assert.equal(existingTurn.model, model.model);
  assert.equal(existingTurn.effort, 'high');
  assert(backendCalls.some(([method, params]) => method === 'thread/resume' && params.threadId === 'first'));
  assert(!backendCalls.some(([method]) => method === 'thread/start'));
  board.post({ type: 'layoutDirection', direction: 'horizontal' });
  assert.equal(board.layout().direction, 'horizontal');
  board.post({ type: 'layoutDirection', direction: 'grid' });
  assert.equal(board.layout().direction, 'grid');
  fourth.post({ type: 'closePane' });
  assert.deepEqual(board.layout().open, allFour);
  assert.equal(board.layout().direction, 'grid');
  nextEvents.get('second')();
  await wait(65);
  assert.equal(upper.render().running, true);
  assert.equal(lower.render().running, false);
  nextEvents.get('first')();
  nextEvents.get('third')();
  nextEvents.get('fourth')();
  await wait(65);
  assert.deepEqual(upper.render().items.map(({ text }) => text), ['Upper Original', 'stream-first']);
  assert.deepEqual(lower.render().items.map(({ text }) => text), ['Lower Original', 'stream-second']);
  assert.deepEqual(third.render().items.filter(({ kind }) => kind === 'agent').map(({ text }) => text),
    ['Third Original', 'stream-third']);
  assert.deepEqual(fourth.render().items.map(({ text }) => text), ['Fourth Original', 'stream-fourth']);
  assert.equal(stored.get('codexDual.lower'), 'second');
  assert.deepEqual(backendCalls.filter(([method]) => method === 'turn/start').map(([, params]) => {
    return [params.threadId, params.input[0].text];
  }), [['first', 'upper prompt'], ['second', 'lower prompt'], ['third', 'third prompt'], ['fourth', 'fourth prompt']]);
  upper.post({ type: 'composerOptions', option: 'model', requestId: 15 });
  await wait(0);
  upper.post({ type: 'setComposerOption', option: 'model', requestId: 15, value: '' });
  await wait(65);
  assert.equal(stored.get('codexDual.upper'), 'first');
  assert.equal(upper.render().composer.model, model.model);
  assert.equal(upper.render().composer.effort, '推理 · 高');
  assert.equal(lower.render().composer.model, '模型 · 沿用');
  upper.post({ type: 'new' });
  await wait(65);
  assert.equal(upper.render().composer.model, '模型 · 默认');
  assert.equal(lower.render().title, 'Lower Original');
  upper.post({ type: 'composerOptions', option: 'model', requestId: 1 });
  await wait(65);
  assert.deepEqual(upper.options().rows.map(({ value }) => value), ['', model.model, alternate.model]);
  assert.equal(upper.options().selected, '');
  upper.post({ type: 'setComposerOption', option: 'effort', requestId: 1, value: model.model });
  await wait(65);
  assert.equal(upper.render().composer.model, '模型 · 默认');
  upper.post({ type: 'setComposerOption', option: 'model', requestId: 1, value: model.model });
  await wait(65);
  assert.equal(upper.render().composer.model, model.displayName);
  upper.post({ type: 'composerOptions', option: 'effort', requestId: 2 });
  await wait(65);
  assert.deepEqual(upper.options().rows.map(({ value }) => value), ['', 'medium', 'high']);
  assert.equal(upper.options().selected, 'medium');
  assert.equal(lower.options(), undefined);
  upper.post({ type: 'setComposerOption', option: 'effort', requestId: 2, value: 'unsupported' });
  upper.post({ type: 'setComposerOption', option: 'effort', requestId: 1, value: 'high' });
  await wait(65);
  assert.equal(upper.render().composer.effort, '推理 · 中');
  upper.post({ type: 'setComposerOption', option: 'effort', requestId: 2, value: 'high' });
  await wait(65);
  assert.equal(upper.render().composer.effort, '推理 · 高');
  upper.post({ type: 'send', text: 'draft prompt' });
  await wait(65);
  nextEvents.get('draft-thread')();
  await wait(65);
  const start = backendCalls.find(([method]) => method === 'thread/start');
  assert.equal(start[1].model, model.model);
  const turn = backendCalls.find(([method, params]) => method === 'turn/start' && params.threadId === 'draft-thread');
  assert.equal(turn[1].model, model.model);
  assert.equal(turn[1].effort, 'high');
  assert.equal(stored.get('codexDual.upper').composer.model, model.model);
  assert.deepEqual(lower.render().items.map(({ text }) => text), ['Lower Original', 'stream-second']);
  fourth.post({ type: 'closePane' });
  assert.equal(board.layout().direction, 'horizontal');
  board.post({ type: 'layoutDirection', direction: 'grid' });
  assert.equal(board.layout().direction, 'horizontal');
  for (const pane of [third, lower, upper]) pane.post({ type: 'closePane' });
  assert.deepEqual(board.layout().open, ['codexDual.upper']);
  board.post({ type: 'addPane' });
  assert.deepEqual(board.layout().open, firstTwo);
  lower.post({ type: 'ready' });
  await wait(65);
  assert.equal(lower.render().title, 'Lower Original');
  board.post({ type: 'addPane' });
  board.post({ type: 'addPane' });
  board.post({ type: 'layoutDirection', direction: 'vertical' });
  board.post({ type: 'layoutDirection', direction: 'grid' });
  subscriptions.splice(0).forEach(item => item?.dispose());
  activate(context);
  const restored = webview();
  restored.post({ type: 'layoutReady' });
  assert.deepEqual(restored.layout().open, allFour);
  assert.equal(restored.layout().direction, 'grid');
  restored.pane('codexDual.fourth').post({ type: 'closePane' });
  assert.equal(restored.layout().direction, 'vertical');
  subscriptions.splice(0).forEach(item => item?.dispose());
  stored.clear();
  stored.set(firstTwo[0], { cwd: 'C:\\demo' });
  api.env.remoteName = 'wsl';
  api.workspace.workspaceFolders = [
    { uri: { scheme: 'vscode-remote', path: '/home/dev/项目' } },
    { uri: { scheme: 'file', fsPath: '/home/dev/another' } }
  ];
  loadExtension().activate(context);
  const linux = webview();
  linux.post({ type: 'layoutReady' });
  const pane = linux.pane(firstTwo[0]);
  pane.post({ type: 'ready' });
  pane.post({ type: 'sessionOptions', requestId: 21 });
  await wait(0);
  assert.deepEqual(backendCalls.filter(([method]) => method === 'thread/list').at(-1)[1].cwd,
    ['/home/dev/项目', '/home/dev/another']);
  pane.post({ type: 'send', text: 'new Linux thread' });
  await wait(65);
  assert.equal(backendCalls.filter(([method]) => method === 'thread/start').at(-1)[1].cwd, '/home/dev/项目');
  subscriptions.splice(0).forEach(item => item?.dispose());
  console.log('通过：在已有会话切换模型和推理强度时，消息继续发往同一会话。新会话和四面板布局也通过。');
}

async function selectSession(pane, requestId, threadId) {
  pane.post({ type: 'sessionOptions', requestId });
  await wait(0);
  assert(pane.sessions().rows.some(({ value }) => value === threadId));
  pane.post({ type: 'selectSession', requestId, threadId });
  await wait(65);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
