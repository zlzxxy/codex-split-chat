const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { join } = require('node:path');
const Module = require('node:module');
const { AppServer } = require('../src/app-server');

const nextEvents = new Map();
const providers = new Map();
const picked = ['first', 'second'];
const stored = new Map();
const backendCalls = [];
const model = {
  model: 'fake-code',
  displayName: 'Fixture Code',
  isDefault: true,
  defaultReasoningEffort: 'medium',
  supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'high' }]
};
const alternate = { model: 'fixture-fast', displayName: 'Fixture Fast', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] };
const threads = [
  { id: 'first', name: 'Upper Original', cwd: 'C:\\demo' },
  { id: 'second', name: 'Lower Original', cwd: 'C:\\demo' }
];
const api = {
  Uri: { joinPath: join },
  extensions: { getExtension() {} },
  workspace: { workspaceFolders: [] },
  commands: { registerCommand() {} },
  window: {
    createOutputChannel: () => ({ dispose() {} }),
    registerWebviewViewProvider: (id, pane) => { providers.set(id, pane); },
    showQuickPick: async (items, settings) => {
      assert.match(settings.title, /^选择[上下]方会话$/, 'Only session selection should use a window-level picker');
      const id = picked.shift();
      assert(items.some((item) => item.thread?.id === id));
      if (id === 'second') assert(!items.some((item) => item.thread?.id === 'first'));
      return items.find((item) => item.thread?.id === id);
    }
  }
};
const load = Module._load;
Module._load = function (id, ...args) { return id === 'vscode' ? api : load.call(this, id, ...args); };
const { activate } = require('../src/extension');
Module._load = load;
AppServer.prototype.request = async function (method, params) {
  backendCalls.push([method, params]);
  const thread = threads.find(({ id }) => id === params.threadId);
  switch (method) {
    case 'thread/list': return { data: threads };
    case 'model/list': return { data: [model, alternate] };
    case 'thread/start': {
      const created = { id: 'draft-thread', model: params.model, cwd: params.cwd };
      threads.push(created);
      return { thread: created };
    }
    case 'thread/read':
    case 'thread/resume': return { thread };
    case 'thread/turns/list': return {
      data: [{ id: 'history', items: [{ id: 'reuse-this-id', type: 'agentMessage', text: thread.name }] }]
    };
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

function webview(id) {
  let handler;
  let lastView;
  let composerOptions;
  const pane = providers.get(id);
  pane.resolveWebviewView({
    webview: {
      asWebviewUri: (uri) => uri,
      onDidReceiveMessage: (listener) => { handler = listener; return { dispose() {} }; },
      postMessage: (message) => {
        if (message.type === 'render') lastView = message;
        if (message.type === 'composerOptions') composerOptions = message;
        return true;
      }
    },
    onDidDispose: () => ({ dispose() {} })
  });
  return { post: (message) => handler(message), render: () => lastView, options: () => composerOptions };
}

async function main() {
  activate({
    extensionUri: join(__dirname, '..'),
    subscriptions: [],
    workspaceState: {
      get: (key) => stored.get(key),
      update: async (key, value) => { stored.set(key, value); }
    }
  });
  const upper = webview('codexDual.upper');
  const lower = webview('codexDual.lower');
  upper.post({ type: 'ready' });
  lower.post({ type: 'ready' });
  upper.post({ type: 'choose' });
  await wait(65);
  lower.post({ type: 'choose' });
  await wait(65);
  assert.equal(upper.render().title, 'Upper Original');
  assert.equal(lower.render().title, 'Lower Original');
  assert.equal(upper.render().items[0].text, 'Upper Original');
  assert.equal(lower.render().items[0].text, 'Lower Original');
  assert(!backendCalls.some(([method]) => method === 'thread/resume'));
  upper.post({ type: 'send', text: 'upper prompt' });
  lower.post({ type: 'send', text: 'lower prompt' });
  await wait(65);
  assert.equal(upper.render().running, true);
  assert.equal(lower.render().running, true);
  nextEvents.get('second')();
  await wait(65);
  assert.equal(upper.render().running, true);
  assert.equal(lower.render().running, false);
  nextEvents.get('first')();
  await wait(65);
  assert.deepEqual(upper.render().items.map(({ text }) => text), ['Upper Original', 'stream-first']);
  assert.deepEqual(lower.render().items.map(({ text }) => text), ['Lower Original', 'stream-second']);
  assert.equal(stored.get('codexDual.upper'), 'first');
  assert.equal(stored.get('codexDual.lower'), 'second');
  assert.deepEqual(backendCalls.filter(([method]) => method === 'turn/start').map(([, params]) => {
    return [params.threadId, params.input[0].text];
  }), [['first', 'upper prompt'], ['second', 'lower prompt']]);
  assert.equal(upper.render().composer, null);
  assert.equal(lower.render().composer, null);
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
  console.log('通过：模型和推理强度正确传入新会话，上下两个面板的消息与历史各自独立。');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
