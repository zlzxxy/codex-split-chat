const { basename } = require('node:path');
const { describeFileChanges } = require('./file-diff');

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => {
    if (part.type === 'text') return part.text;
    if (part.type === 'image' || part.type === 'localImage') return '［图片］';
    if (part.name) return `［${part.name}］`;
    return '';
  }).filter(Boolean).join('\n');
}

function displayItem(item, turnId) {
  const id = `${turnId}/${item.id}`;
  if (item.type === 'userMessage') return { id, kind: 'user', title: '你', text: contentText(item.content) };
  if (item.type === 'agentMessage') return { id, kind: 'agent', title: 'Codex', text: item.text || '' };
  if (item.type === 'plan') return { id, kind: 'agent', title: '计划', text: item.text || '' };
  if (item.type === 'commandExecution') {
    const text = [item.cwd, item.command, item.aggregatedOutput?.slice(-4000)].filter(Boolean).join('\n');
    return { id, kind: 'activity', title: `命令 · ${itemStatus(item.status)}`, text };
  }
  if (item.type === 'fileChange') {
    const fileChanges = item.changes || [];
    const files = describeFileChanges(fileChanges);
    const text = files.map((file) => file.path).join('\n');
    return { id, kind: 'activity', title: `文件改动 · ${itemStatus(item.status)}`, text, files, fileChanges };
  }
  if (item.type === 'mcpToolCall' || item.type === 'dynamicToolCall') {
    const text = [item.server || item.namespace, item.tool].filter(Boolean).join(' / ');
    return { id, kind: 'activity', title: `工具 · ${itemStatus(item.status)}`, text };
  }
  if (item.type === 'exitedReviewMode') return { id, kind: 'agent', title: '审查结果', text: item.review || '' };
  return null;
}

function itemStatus(status) {
  return { inProgress: '进行中', completed: '完成', failed: '失败', declined: '已拒绝' }[status] || '记录';
}

function formatTurns(turns) {
  const items = [];
  for (const turn of turns) {
    for (const entry of turn.items || []) {
      const item = displayItem(entry, turn.id);
      if (item?.text) items.push(item);
    }
    if (turn.error?.message) {
      items.push({ id: `error-${turn.id}`, kind: 'error', title: '会话错误', text: turn.error.message });
    }
  }
  return items;
}

async function loadHistory(server, threadId, cursor) {
  try {
    const page = await server.request('thread/turns/list', {
      threadId, cursor, itemsView: 'full', sortDirection: 'desc', limit: 20
    });
    return { items: formatTurns([...page.data].reverse()), cursor: page.nextCursor };
  } catch (error) {
    if (cursor || ![-32601, -32600, -32602].includes(error.code)) throw error;
    const { thread } = await server.request('thread/read', { threadId, includeTurns: true });
    return { items: formatTurns(thread.turns || []), cursor: null };
  }
}

function threadTitle(thread) {
  const title = (thread.name || thread.preview || '').trim().split(/\r?\n/, 1)[0];
  return title.slice(0, 110) || (thread.cwd ? basename(thread.cwd) : '') || '未命名会话';
}

module.exports = { displayItem, loadHistory, threadTitle };
