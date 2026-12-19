/* global acquireVsCodeApi, mountChatPane */
const vscode = acquireVsCodeApi();
const layout = document.getElementById('panes');
const template = document.getElementById('pane-template');
const add = document.getElementById('add-pane');
const vertical = document.getElementById('vertical');
const horizontal = document.getElementById('horizontal');
const grid = document.getElementById('grid');
const restored = vscode.getState() || {};
const drafts = new Map((restored.panes || []).map(([id, entries]) => [id, new Map(entries)]));
if (restored.drafts && !drafts.has('codexDual.upper')) drafts.set('codexDual.upper', new Map(restored.drafts));
const sizes = restored.sizes || {};
const views = new Map();
let order = [];

function post(type, properties = {}) {
  vscode.postMessage({ type, ...properties });
}

function saveViewState() {
  vscode.setState({ panes: [...drafts].map(([id, entries]) => [id, [...entries]]), sizes });
}

function applyLayout({ open, direction, limit }) {
  const previousDirection = layout.dataset.direction;
  layout.dataset.direction = direction;
  vertical.setAttribute('aria-pressed', String(direction === 'vertical'));
  horizontal.setAttribute('aria-pressed', String(direction === 'horizontal'));
  grid.setAttribute('aria-pressed', String(direction === 'grid'));
  grid.disabled = open.length !== limit;
  grid.title = grid.disabled ? `打开 ${limit} 个面板后可用` : '两行两列';
  add.disabled = open.length >= limit;
  add.title = add.disabled ? `最多打开 ${limit} 个面板` : '添加会话面板';

  for (const [id, view] of views) {
    if (open.includes(id)) continue;
    view.chat.dispose();
    view.root.remove();
    views.delete(id);
  }

  const changed = order.length !== open.length || order.some((id, index) => id !== open[index]);
  const added = [];
  for (const [index, id] of open.entries()) {
    if (!views.has(id)) {
      const root = template.content.firstElementChild.cloneNode(true);
      root.dataset.paneId = id;
      if (!drafts.has(id)) drafts.set(id, new Map());
      const chat = mountChatPane(root, id, drafts.get(id), saveViewState, (type, payload) => {
        post(type, { ...payload, paneId: id });
      });
      views.set(id, { root, chat });
      added.push(id);
    }
    const view = views.get(id);
    view.root.setAttribute('aria-label', `会话面板 ${index + 1}`);
    view.root.querySelector('[data-part="number"]').textContent = String(index + 1);
    view.chat.setCanClose(open.length > 1);
    if (changed || direction !== previousDirection) {
      view.root.style.flexGrow = String(sizes[direction]?.[id] || 1);
    }
  }
  if (changed) {
    const children = [];
    for (const [index, id] of open.entries()) {
      const root = views.get(id).root;
      if (index) children.push(createSeparator(views.get(open[index - 1]).root, root));
      children.push(root);
    }
    layout.replaceChildren(...children);
    order = [...open];
  }
  for (const separator of layout.querySelectorAll('.split-handle')) {
    separator.setAttribute('aria-orientation', direction === 'horizontal' ? 'vertical' : 'horizontal');
  }
  for (const id of added) post('ready', { paneId: id });
}

function createSeparator(before, after) {
  const handle = document.createElement('div');
  handle.className = 'split-handle';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-label', '调整相邻会话面板大小');
  handle.setAttribute('aria-valuemin', '0');
  handle.setAttribute('aria-valuemax', '100');
  let drag;

  function getResize() {
    const direction = layout.dataset.direction;
    const horizontal = direction === 'horizontal';
    const axis = horizontal ? 'width' : 'height';
    const min = horizontal ? 'minWidth' : 'minHeight';
    const beforeSize = before.getBoundingClientRect()[axis];
    const total = beforeSize + after.getBoundingClientRect()[axis];
    const minimum = parseFloat(getComputedStyle(before)[min]);
    const maximum = total - parseFloat(getComputedStyle(after)[min]);
    const weight = Number(before.style.flexGrow) + Number(after.style.flexGrow);
    return { direction, horizontal, beforeSize, total, minimum, maximum, weight };
  }

  function resize(info, delta) {
    if (info.direction !== layout.dataset.direction || info.maximum <= info.minimum) return;
    const fraction = Math.min(info.maximum, Math.max(info.minimum, info.beforeSize + delta)) / info.total;
    const weights = sizes[info.direction] ||= {};
    weights[before.dataset.paneId] = fraction * info.weight;
    weights[after.dataset.paneId] = (1 - fraction) * info.weight;
    before.style.flexGrow = String(weights[before.dataset.paneId]);
    after.style.flexGrow = String(weights[after.dataset.paneId]);
    handle.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
  }

  handle.addEventListener('focus', () => {
    const { beforeSize, total } = getResize();
    if (total) handle.setAttribute('aria-valuenow', String(Math.round(beforeSize * 100 / total)));
  });
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    drag = getResize();
    drag.start = drag.horizontal ? event.clientX : event.clientY;
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('dragging');
  });
  handle.addEventListener('pointermove', (event) => {
    if (!drag || !handle.hasPointerCapture(event.pointerId)) return;
    resize(drag, (drag.horizontal ? event.clientX : event.clientY) - drag.start);
  });
  handle.addEventListener('lostpointercapture', () => {
    drag = null;
    handle.classList.remove('dragging');
    saveViewState();
  });
  handle.addEventListener('keydown', (event) => {
    const info = getResize();
    const advance = info.horizontal ? 'ArrowRight' : 'ArrowDown';
    const back = info.horizontal ? 'ArrowLeft' : 'ArrowUp';
    if (event.key !== advance && event.key !== back) return;
    event.preventDefault();
    resize(info, event.key === advance ? 16 : -16);
    saveViewState();
  });
  return handle;
}

vertical.addEventListener('click', () => post('layoutDirection', { direction: 'vertical' }));
horizontal.addEventListener('click', () => post('layoutDirection', { direction: 'horizontal' }));
grid.addEventListener('click', () => post('layoutDirection', { direction: 'grid' }));
add.addEventListener('click', () => post('addPane'));

window.addEventListener('message', ({ data }) => {
  if (data?.type === 'layout') applyLayout(data);
  else views.get(data?.paneId)?.chat.receive(data);
});

post('layoutReady');
