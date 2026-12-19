const path = require('node:path');
const { fileURLToPath } = require('node:url');

const EXTERNAL_DOCUMENTS = new Set(['.doc', '.docx', '.odp', '.ods', '.odt', '.pdf', '.ppt', '.pptx', '.xls', '.xlsx']);

function resolveFileLink(value, cwd) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f]/.test(value)) return null;
  let target = value.trim();
  const location = target.match(/(?:#L(\d+)(?:C(\d+))?|:(\d+)(?::(\d+))?)$/i);
  const line = Number(location?.[1] || location?.[3] || 0);
  const column = Number(location?.[2] || location?.[4] || (line ? 1 : 0));
  if (location) target = target.slice(0, location.index);
  if (!target || (location && (!Number.isSafeInteger(line) || !Number.isSafeInteger(column) || line < 1 || column < 1))) return null;

  if (/^file:/i.test(target)) {
    try {
      const url = new URL(target);
      if (url.hostname || url.search || url.hash) return null;
      target = fileURLToPath(url);
    } catch {
      return null;
    }
  } else {
    try {
      target = decodeURIComponent(target);
    } catch {
      // An unescaped percent can be part of a real file name.
    }
  }
  if (/[\u0000-\u001f]/.test(target) || /^[/\\]{2}/.test(target)) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(target) && !(process.platform === 'win32' && /^[a-z]:[/\\]/i.test(target))) return null;
  if (!path.isAbsolute(target) && (!cwd || !path.isAbsolute(cwd))) return null;
  const filename = path.isAbsolute(target) ? path.normalize(target) : path.resolve(cwd, target);
  if (/^[/\\]{2}/.test(filename)) return null;
  return { filename, line, column, external: EXTERNAL_DOCUMENTS.has(path.extname(filename).toLowerCase()) };
}

function formatEditorSelection(editor, filename) {
  const { document } = editor;
  const language = /^[\w+-]+$/.test(document.languageId) ? document.languageId : '';
  const blocks = [];
  for (const selection of editor.selections) {
    if (selection.isEmpty) continue;
    const text = document.getText(selection);
    const start = selection.start.line + 1;
    const end = selection.end.character === 0 && selection.end.line > selection.start.line
      ? selection.end.line : selection.end.line + 1;
    const fenceLength = (text.match(/`+/g) || []).reduce((length, run) => Math.max(length, run.length + 1), 3);
    const fence = '`'.repeat(fenceLength);
    const lines = start === end ? '第 ' + start + ' 行' : '第 ' + start + '–' + end + ' 行';
    blocks.push('来自 ' + filename + '（' + lines + '）\n\n' + fence + language + '\n' + text + '\n' + fence);
  }
  return blocks.join('\n\n');
}

module.exports = { resolveFileLink, formatEditorSelection };
