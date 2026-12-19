const { createHash } = require('node:crypto');
const { posix } = require('node:path');

const SCHEME = 'codex-split-chat-diff';

function movedTo(change) {
  return change.kind?.move_path || change.kind?.movePath || '';
}

function describeFileChanges(changes) {
  return changes.map((change, index) => ({
    index,
    path: change.path,
    destination: movedTo(change),
    canCompare: Boolean(movedTo(change)) || (typeof change.diff === 'string' && Boolean(change.diff))
  }));
}

function updateFragments(patch) {
  const fragments = [];
  let fragment;
  let lastSide;
  for (const line of patch.split(/\r?\n/)) {
    if (/^@@(?:\s|$)/.test(line)) {
      fragment = { header: line, before: [], after: [], noFinalNewline: {} };
      fragments.push(fragment);
      lastSide = [];
    } else if (!fragment) {
      continue;
    } else if (line === '\\ No newline at end of file') {
      for (const side of lastSide) fragment.noFinalNewline[side] = true;
    } else if (line.startsWith(' ') || line.startsWith('-') || line.startsWith('+')) {
      lastSide = [];
      if (!line.startsWith('+')) lastSide.push('before');
      if (!line.startsWith('-')) lastSide.push('after');
      for (const side of lastSide) {
        fragment[side].push(line.slice(1));
        fragment.noFinalNewline[side] = false;
      }
    } else {
      fragment = null;
    }
  }
  const content = fragments.filter(({ before, after }) => before.length || after.length);
  if (!content.length) return null;
  const render = (side) => {
    const last = content.at(-1);
    return content.map((entry) => [entry.header, ...entry[side]].join('\n')).join('\n\n') +
      (last.noFinalNewline[side] ? '' : '\n');
  };
  return { before: render('before'), after: render('after') };
}

function buildDiffPreview(change) {
  if (!change || typeof change.path !== 'string') return null;
  const kind = change.kind?.type ?? change.kind;
  const destination = movedTo(change);
  const diff = typeof change.diff === 'string' ? change.diff : '';
  if (kind === 'add' && diff) return { before: '', after: diff, label: '新增文件' };
  if (kind === 'delete' && diff) return { before: diff, after: '', label: '删除文件' };
  if (kind !== 'update') return null;

  const suffix = '\n\nMoved to: ' + destination;
  const patch = destination && diff.endsWith(suffix) ? diff.slice(0, -suffix.length) : diff;
  if (destination && !patch.trim()) {
    return { before: change.path + '\n', after: destination + '\n', label: '路径变更' };
  }
  const fragments = updateFragments(patch);
  return fragments && { ...fragments, label: '改动片段' };
}

function basename(value) {
  return posix.basename(value.replaceAll('\\', '/')).replace(/[\u0000-\u001f]/g, '') || 'file.txt';
}

class FileDiffDocuments {
  constructor(vscode) {
    this.vscode = vscode;
    this.contents = new Map();
    this.opening = new Map();
    this.disposables = [
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => {
        if (uri.scheme === SCHEME) this.contents.delete(uri.toString());
      })
    ];
  }

  provideTextDocumentContent(uri) {
    return this.contents.get(uri.toString()) ?? '此差异预览已过期，请从聊天中的文件改动记录重新打开。';
  }

  async open(key, change) {
    const preview = buildDiffPreview(change);
    if (!preview) return false;
    const beforeName = basename(change.path);
    const afterName = basename(movedTo(change) || change.path);
    const id = createHash('sha256').update(JSON.stringify([key, change.path, change.kind, change.diff])).digest('hex');
    if (this.opening.has(id)) return this.opening.get(id);
    const before = this.vscode.Uri.from({ scheme: SCHEME, path: '/' + id + '/before/' + beforeName });
    const after = this.vscode.Uri.from({ scheme: SCHEME, path: '/' + id + '/after/' + afterName });
    this.contents.set(before.toString(), preview.before);
    this.contents.set(after.toString(), preview.after);
    const filename = beforeName === afterName ? afterName : beforeName + ' → ' + afterName;
    const opening = Promise.resolve().then(() => this.vscode.commands.executeCommand(
      'vscode.diff', before, after, filename + ' · Codex ' + preview.label, { preview: true }
    )).then(() => true, (error) => {
      this.contents.delete(before.toString());
      this.contents.delete(after.toString());
      throw error;
    }).finally(() => this.opening.delete(id));
    this.opening.set(id, opening);
    return opening;
  }

  dispose() {
    for (const disposable of this.disposables) disposable.dispose();
    this.contents.clear();
  }
}

module.exports = { buildDiffPreview, describeFileChanges, FileDiffDocuments };
