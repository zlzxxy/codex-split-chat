const assert = require('node:assert/strict');
const test = require('node:test');
const { buildDiffPreview, describeFileChanges } = require('../src/file-diff');

test('compares all recorded hunks and shows their original line ranges', () => {
  const change = {
    path: 'src/example.js',
    kind: { type: 'update' },
    diff: '--- a/src/example.js\n+++ b/src/example.js\n@@ -5,2 +5,2 @@ example\n const first = 1;\n-const color = "red";\n+const color = "blue";\n@@ -40 +40,2 @@\n return first;\n+// extra\n'
  };
  assert.deepEqual(buildDiffPreview(change), {
    label: '改动片段',
    before: '@@ -5,2 +5,2 @@ example\nconst first = 1;\nconst color = "red";\n\n@@ -40 +40,2 @@\nreturn first;\n',
    after: '@@ -5,2 +5,2 @@ example\nconst first = 1;\nconst color = "blue";\n\n@@ -40 +40,2 @@\nreturn first;\n// extra\n'
  });
});

test('supports proposed changes and end-of-file markers', () => {
  const preview = buildDiffPreview({
    path: 'notes.txt', kind: { type: 'update' },
    diff: '@@ note\n-old\n\\ No newline at end of file\n+new\n*** End of File\n'
  });
  assert.equal(preview.before, '@@ note\nold');
  assert.equal(preview.after, '@@ note\nnew\n');
});

test('compares additions, deletions and renames using saved content', () => {
  assert.deepEqual(buildDiffPreview({ path: 'new.js', kind: { type: 'add' }, diff: 'const item = 1;\n' }),
    { before: '', after: 'const item = 1;\n', label: '新增文件' });
  assert.deepEqual(buildDiffPreview({ path: 'old.js', kind: { type: 'delete' }, diff: 'const item = 0;\n' }),
    { before: 'const item = 0;\n', after: '', label: '删除文件' });
  const rename = { path: 'old.js', kind: { type: 'update', move_path: 'new.js' }, diff: '\n\nMoved to: new.js' };
  assert.deepEqual(buildDiffPreview(rename), { before: 'old.js\n', after: 'new.js\n', label: '路径变更' });
  const changed = { ...rename, diff: '@@ -1 +1 @@\n-old\n+new\n\n\nMoved to: new.js' };
  assert.equal(buildDiffPreview(changed).after, '@@ -1 +1 @@\nnew\n');
  assert.equal(buildDiffPreview({ path: 'no-patch.js', kind: { type: 'update' }, diff: '' }), null);
  assert.deepEqual(describeFileChanges([rename]), [{ index: 0, path: 'old.js', destination: 'new.js', canCompare: true }]);
});
