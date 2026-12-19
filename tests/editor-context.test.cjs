const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');
const { formatEditorSelection, resolveFileLink } = require('../src/editor-context');

const cwd = path.resolve('fixture with spaces');

test('resolves local paths, document associations and source positions', () => {
  const code = path.join(cwd, 'src', 'example.js');
  assert.deepEqual(resolveFileLink('./src/example.js:12:4', cwd), {
    filename: code, line: 12, column: 4, external: false
  });
  assert.deepEqual(resolveFileLink(pathToFileURL(code) + '#L8', cwd), {
    filename: code, line: 8, column: 1, external: false
  });
  const workbook = path.join(cwd, '输出 排行.xlsx');
  assert.deepEqual(resolveFileLink(workbook, cwd), {
    filename: workbook, line: 0, column: 0, external: true
  });
  assert.deepEqual(resolveFileLink(pathToFileURL(workbook).toString(), cwd), {
    filename: workbook, line: 0, column: 0, external: true
  });
});

test('declines command links, remote file links and unresolved relative paths', () => {
  for (const target of ['command:workbench.action.closeAllEditors', 'https://example.test/a',
    'file://server/share/a.txt', '\\\\server\\share\\a.txt', '%5C%5Cserver%5Cshare%5Ca.txt']) {
    assert.equal(resolveFileLink(target, cwd), null);
  }
  assert.equal(resolveFileLink('relative.js', undefined), null);
  assert.equal(resolveFileLink('relative.js:0', cwd), null);
});

test('formats each selection with source lines and a fence longer than the selected code', () => {
  const selections = [
    { isEmpty: true },
    { start: { line: 1 }, end: { line: 3, character: 0 }, text: '```js\nreturn true;' },
    { start: { line: 4 }, end: { line: 4, character: 8 }, text: 'next();' }
  ];
  const document = { languageId: 'javascript', getText: (selection) => selection.text };
  const text = formatEditorSelection({ document, selections }, 'src/example.js');
  assert.match(text, /src\/example\.js（第 2–3 行）/);
  assert.match(text, /`{4}javascript\n`{3}js\nreturn true;\n`{4}/);
  assert.match(text, /第 5 行/);
  assert.match(text, /next\(\);/);
});
