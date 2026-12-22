const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function webviewHtml() {
  let sidebar;
  const api = {
    Uri: { joinPath: path.join },
    workspace: { registerTextDocumentContentProvider() {}, onDidCloseTextDocument() {} },
    window: { createOutputChannel() {}, registerWebviewViewProvider(_, view) { sidebar = view; } },
    commands: { registerCommand() {}, executeCommand() {} }
  };
  const load = Module._load;
  Module._load = function (id, ...args) { return id === 'vscode' ? api : load.call(this, id, ...args); };
  try {
    require('../src/extension').activate({
      extensionUri: path.resolve(__dirname, '..'), subscriptions: [], workspaceState: { get() {} }
    });
  } finally {
    Module._load = load;
  }
  const webview = { asWebviewUri: pathToFileURL, cspSource: 'file:', onDidReceiveMessage() {} };
  sidebar.resolveWebviewView({ webview, onDidDispose() {} });
  return webview.html;
}

function exerciseLayout() {
  window.acquireVsCodeApi = () => ({ postMessage() {}, getState() {}, setState() {} });
  window.addEventListener('load', () => {
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    const send = data => window.dispatchEvent(new MessageEvent('message', { data }));
    const layout = (open, direction) => send({ type: 'layout', open, direction, limit: 4 });
    const pane = id => document.querySelector('[data-pane-id="' + id + '"]');
    const log = id => pane(id).querySelector('[data-part="transcript"]');
    const last = el => el.scrollHeight - el.clientHeight;
    const render = (paneId, text) => send({
      type: 'render', paneId, threadId: paneId, title: paneId, requests: [],
      items: [{ id: 'reply', kind: 'agent', title: 'Codex', text }]
    });
    try {
      const paragraphs = Array.from({ length: 70 }, (_, i) => i + ' ' + '对照代码，检查边界。'.repeat(5));
      const long = paragraphs.join('\n\n');
      layout(['a', 'b'], 'vertical');
      render('a', long);
      render('b', long);
      const a = log('a'), b = log('b');
      a.scrollTop = 321;
      b.scrollTop = last(b);
      layout(['a', 'b', 'c'], 'vertical');
      check(a.scrollTop === 321, 'adding a pane moved reader to ' + a.scrollTop);
      check(b.scrollTop === last(b), 'adding a pane lost bottom');
      render('c', long);
      log('c').scrollTop = 444;
      layout(['a', 'c'], 'vertical');
      check(a.scrollTop === 321 && log('c').scrollTop === 444, 'closing the middle pane moved a reader');
      layout(['a', 'c'], 'horizontal');
      const p = a.querySelectorAll('p')[24];
      const offset = () => p.getBoundingClientRect().top - a.getBoundingClientRect().top;
      a.scrollTop += offset() + 3;
      const before = offset();
      const sameParagraph = () => Math.abs(offset() - before) < 2;
      log('c').scrollTop = last(log('c'));
      layout(['a', 'c', 'b'], 'horizontal');
      check(sameParagraph(), 'horizontal add lost paragraph');
      check(log('c').scrollTop === last(log('c')), 'horizontal add lost bottom');
      layout(['a', 'c', 'b', 'd'], 'horizontal');
      layout(['a', 'c', 'b', 'd'], 'grid');
      check(sameParagraph(), 'switching to grid lost paragraph');
      const zoom = pane('a').querySelector('[data-part="maximize"]');
      zoom.click();
      render('c', long + '\n\n后台更新');
      zoom.click();
      check(sameParagraph() && log('c').scrollTop === last(log('c')), 'zoom lost reading position');
      layout(['a', 'c', 'd'], 'horizontal');
      check(sameParagraph(), 'closing a grid pane lost paragraph');
      layout(['a', 'c'], 'horizontal');
      check(sameParagraph() && log('c').scrollTop === last(log('c')), 'horizontal close lost position');
      a.scrollTop = 0;
      layout(['a', 'c', 'b', 'd'], 'grid');
      check(a.scrollTop === 0, 'top moved');
      document.body.dataset.test = 'pass';
    } catch (error) {
      document.body.dataset.test = error.message;
    }
  });
}

const browser = process.env.CODEX_SPLIT_CHAT_BROWSER;
test('preserves independent reading positions through pane changes in Chromium', {
  skip: browser ? false : 'Set CODEX_SPLIT_CHAT_BROWSER to a Chromium executable'
}, async () => {
  const chromium = await require('playwright').chromium.launch({
    executablePath: browser, args: ['--allow-file-access-from-files']
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-split-chat-'));
  try {
    const file = path.join(dir, 'layout.html');
    const html = webviewHtml().replace(/<script nonce="[^"]+"/, match =>
      match + '>(' + exerciseLayout + ')();</script>' + match);
    fs.writeFileSync(file, html);
    const page = await chromium.newPage({ viewport: { width: 1040, height: 1000 } });
    await page.goto(pathToFileURL(file).href);
    assert.equal(await page.getAttribute('body', 'data-test'), 'pass');
  } finally {
    await chromium.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
