/* global renderChatMarkdown */
let dismissComposerMenu = null;

function mountChatPane(root, paneId, savedDrafts, saveViewState, post) {
  const element = (part) => root.querySelector(`[data-part="${part}"]`);
  const listeners = new AbortController();
  const title = element('title');
  const choose = element('choose');
  const refresh = element('refresh');
  const newChat = element('new');
  const transcript = element('transcript');
  const messages = element('messages');
  const older = element('older');
  const empty = element('empty');
  const notice = element('notice');
  const composer = element('composer');
  const prompt = element('prompt');
  const composeLocation = element('compose-location');
  const locationLabel = element('location-label');
  const composeOptions = element('compose-options');
  const model = element('model');
  const effort = element('effort');
  const composerMenu = element('composer-menu');
  const send = element('send');
  const stop = element('stop');
  const close = element('close');
  composerMenu.id = paneId + '-composer-menu';
  choose.setAttribute('aria-controls', composerMenu.id);
  model.setAttribute('aria-controls', composerMenu.id);
  effort.setAttribute('aria-controls', composerMenu.id);
  const requests = element('requests');
  const messageNodes = new Map();
  const requestNodes = new Map();
  let snapshot;
  let sending = null;
  let nextMenuRequest = 0;
  let activeMenu = null;
  let canClose = false;
  let savedScroll = null;

  refresh.addEventListener('click', () => post('refresh'));
  newChat.addEventListener('click', () => post('new'));
  older.addEventListener('click', () => post('older'));
  stop.addEventListener('click', () => post('stop'));
  close.addEventListener('click', () => post('closePane'));
  for (const [trigger, option, label] of [[choose, 'session', '会话'], [model, 'model', '模型'], [effort, 'effort', '推理强度']]) {
    trigger.addEventListener('click', () => {
      if (activeMenu?.trigger === trigger) closeComposerMenu(true);
      else openComposerMenu(trigger, option, label);
    });
    trigger.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      if (activeMenu?.trigger !== trigger) openComposerMenu(trigger, option, label);
    });
  }
  composerMenu.addEventListener('keydown', (event) => {
    const session = activeMenu?.session;
    if (event.key === 'Escape' || (event.key === 'Tab' && !session)) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      closeComposerMenu(true);
      return;
    }
    if (event.isComposing || event.keyCode === 229) return;
    const options = [...composerMenu.querySelectorAll('.composer-menu-option')];
    if (!options.length) return;
    if (session && event.target === session.search) {
      if (event.key === 'Enter') {
        event.preventDefault();
        options[0].click();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    }
    const index = options.indexOf(document.activeElement);
    let next;
    switch (event.key) {
      case 'ArrowDown': next = (index + 1) % options.length; break;
      case 'ArrowUp': next = index <= 0 ? options.length - 1 : index - 1; break;
      case 'Home': next = 0; break;
      case 'End': next = options.length - 1; break;
      default: return;
    }
    event.preventDefault();
    focusMenuOption(options[next]);
  });
  composerMenu.addEventListener('focusout', (event) => {
    if (activeMenu?.session && event.relatedTarget && !composerMenu.contains(event.relatedTarget) &&
        event.relatedTarget !== activeMenu.trigger) closeComposerMenu(false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (activeMenu && !activeMenu.trigger.contains(event.target) && !composerMenu.contains(event.target)) {
      closeComposerMenu(false);
    }
  }, { signal: listeners.signal });
  window.addEventListener('blur', () => closeComposerMenu(false), { signal: listeners.signal });
  window.addEventListener('resize', positionComposerMenu, { signal: listeners.signal });
  window.addEventListener('scroll', (event) => {
    if (!composerMenu.contains(event.target)) positionComposerMenu();
  }, { signal: listeners.signal, capture: true });

  function openComposerMenu(trigger, option, label) {
    if (trigger.disabled) return;
    dismissComposerMenu?.();
    dismissComposerMenu = dismissThisMenu;
    activeMenu = { option, trigger };
    trigger.setAttribute('aria-expanded', 'true');
    composerMenu.setAttribute('aria-label', label);
    composerMenu.setAttribute('role', option === 'session' ? 'dialog' : 'menu');
    composerMenu.hidden = false;
    if (option === 'session') {
      const session = activeMenu.session = buildSessionMenu();
      requestSessions();
      if (activeMenu?.session === session) session.search.focus({ preventScroll: true });
      return;
    }
    const requestId = activeMenu.requestId = ++nextMenuRequest;
    showMenuStatus(`正在读取${label}…`);
    composerMenu.focus({ preventScroll: true });
    post('composerOptions', { requestId, option });
  }

  function dismissThisMenu() {
    closeComposerMenu(false);
  }

  function closeComposerMenu(restoreFocus) {
    if (!activeMenu) return;
    const { trigger } = activeMenu;
    activeMenu = null;
    if (dismissComposerMenu === dismissThisMenu) dismissComposerMenu = null;
    composerMenu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && !trigger.disabled) trigger.focus({ preventScroll: true });
  }

  function showMenuStatus(text) {
    const status = document.createElement('div');
    status.className = 'composer-menu-status';
    status.setAttribute('role', 'status');
    status.textContent = text;
    composerMenu.replaceChildren(status);
    positionComposerMenu();
  }

  function buildSessionMenu() {
    const tools = document.createElement('div');
    tools.className = 'session-menu-tools';
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'session-menu-search';
    search.placeholder = '搜索标题或路径';
    search.setAttribute('aria-label', '按会话标题或路径筛选');
    const scopeButton = document.createElement('button');
    scopeButton.type = 'button';
    scopeButton.className = 'secondary';
    scopeButton.hidden = true;
    tools.append(search, scopeButton);
    const status = document.createElement('div');
    status.className = 'composer-menu-status';
    status.setAttribute('role', 'status');
    const list = document.createElement('div');
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'secondary session-menu-more';
    more.textContent = '加载更多会话';
    more.hidden = true;
    const session = { search, scopeButton, status, list, more, rows: [] };
    search.addEventListener('input', () => renderSessionRows(session));
    scopeButton.addEventListener('click', () => requestSessions(session.scope === 'workspace' ? 'all' : 'workspace'));
    more.addEventListener('click', () => {
      if (session.loading || activeMenu?.session !== session) return;
      const requestId = activeMenu.requestId;
      session.loading = true;
      renderSessionRows(session);
      post('moreSessions', { requestId });
    });
    composerMenu.replaceChildren(tools, status, list, more);
    return session;
  }

  function requestSessions(scope) {
    const { session } = activeMenu;
    activeMenu.requestId = ++nextMenuRequest;
    session.scope = scope;
    session.rows = [];
    session.loading = true;
    session.hasMore = false;
    session.error = '';
    renderSessionRows(session);
    composerMenu.scrollTop = 0;
    post('sessionOptions', { requestId: activeMenu.requestId, scope });
  }

  function renderSessionOptions(result) {
    if (!activeMenu?.session || activeMenu.requestId !== result.requestId) return;
    const { session } = activeMenu;
    session.rows = result.rows;
    session.scope = result.scope;
    session.selected = result.selected;
    session.hasMore = result.hasMore;
    session.error = result.error;
    session.loading = false;
    session.scopeButton.hidden = !result.canScope;
    renderSessionRows(session);
  }

  function renderSessionRows(session) {
    const query = session.search.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const rows = session.rows.filter((row) => {
      const text = (row.label + ' ' + (row.description || '')).toLocaleLowerCase();
      return query.every((term) => text.includes(term));
    });
    const workspace = session.scope === 'workspace';
    session.scopeButton.textContent = workspace ? '当前工作区 ⌄' : '全部本地会话 ⌄';
    session.scopeButton.title = workspace ? '切换到全部本地会话' : '切换到当前工作区';
    const requestId = activeMenu.requestId;
    session.list.replaceChildren(...rows.map((row) => menuOption(row, session.selected, () => {
      closeComposerMenu(true);
      post('selectSession', { requestId, threadId: row.value });
    }, true)));
    const text = session.error || (session.loading ? '正在读取会话…' :
      rows.length ? '' : query.length ? '已加载的会话中没有匹配项。' : '此范围没有本地会话。');
    session.status.textContent = text;
    session.status.hidden = !text;
    session.more.hidden = !session.hasMore;
    session.more.setAttribute('aria-disabled', String(session.loading));
    positionComposerMenu();
  }

  function renderComposerMenu(result) {
    if (!activeMenu || activeMenu.requestId !== result.requestId || activeMenu.option !== result.option) return;
    if (result.error) {
      showMenuStatus(result.error);
      return;
    }
    const buttons = result.rows.map((row) => menuOption(row, result.selected, () => {
      closeComposerMenu(true);
      post('setComposerOption', { requestId: result.requestId, option: result.option, value: row.value });
    }));
    composerMenu.replaceChildren(...buttons);
    positionComposerMenu();
    const selected = buttons.find((button) => button.getAttribute('aria-checked') === 'true') || buttons[0];
    if (selected) focusMenuOption(selected);
  }

  function menuOption(row, selected, activate, session = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.className = 'composer-menu-option';
    if (session) button.setAttribute('aria-current', String(row.value === selected));
    else {
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', String(row.value === selected));
    }
    const label = document.createElement('span');
    label.textContent = row.label;
    button.append(label);
    if (row.description) {
      const detail = document.createElement('span');
      detail.className = 'composer-menu-detail';
      detail.textContent = row.description;
      if (session) detail.title = row.description;
      button.append(detail);
    }
    button.addEventListener('click', activate);
    return button;
  }

  function focusMenuOption(option) {
    option.focus({ preventScroll: true });
    option.scrollIntoView({ block: 'nearest' });
  }

  function positionComposerMenu() {
    if (!activeMenu) return;
    const anchor = activeMenu.trigger.getBoundingClientRect();
    const viewport = document.documentElement;
    if (anchor.bottom < 0 || anchor.top > viewport.clientHeight || anchor.right < 0 || anchor.left > viewport.clientWidth) {
      closeComposerMenu(false);
      return;
    }
    const edge = 6;
    const gap = 4;
    const width = Math.min(activeMenu.session ? 360 : 288, Math.max(0, viewport.clientWidth - edge * 2));
    composerMenu.style.width = width + 'px';
    composerMenu.style.left = Math.max(edge, Math.min(anchor.left, viewport.clientWidth - width - edge)) + 'px';
    const above = Math.max(0, anchor.top - edge - gap);
    const below = Math.max(0, viewport.clientHeight - anchor.bottom - edge - gap);
    const maxHeight = activeMenu.session ? 380 : 320;
    const idealHeight = Math.min(composerMenu.scrollHeight + 2, maxHeight);
    const opensAbove = below < idealHeight && above > below;
    composerMenu.style.maxHeight = Math.min(opensAbove ? above : below, maxHeight) + 'px';
    composerMenu.style.top = (opensAbove ? anchor.top - gap - composerMenu.offsetHeight : anchor.bottom + gap) + 'px';
  }

  function remember(threadId, text) {
    savedDrafts.delete(threadId);
    if (text) savedDrafts.set(threadId, text);
    if (savedDrafts.size > 20) savedDrafts.delete(savedDrafts.keys().next().value);
    saveViewState();
  }

  prompt.addEventListener('input', () => {
    if (snapshot) remember(snapshot.threadId, prompt.value);
    syncComposer();
  });
  prompt.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!send.disabled) composer.requestSubmit();
  });
  composer.addEventListener('submit', (event) => {
    event.preventDefault();
    if (send.disabled || !snapshot || !prompt.value.trim()) return;
    sending = { threadId: snapshot.threadId, value: prompt.value };
    syncComposer();
    post('send', { text: prompt.value });
  });

  function syncComposer() {
    const busy = !snapshot || snapshot.loading || snapshot.running || Boolean(sending);
    send.disabled = busy || !prompt.value.trim();
    send.hidden = Boolean(snapshot?.running);
    stop.hidden = !snapshot?.running;
    stop.disabled = !snapshot?.canStop;
    model.disabled = busy;
    effort.disabled = busy;
    choose.disabled = busy;
    newChat.disabled = busy;
    refresh.disabled = busy;
    close.disabled = busy || !canClose;
    if (busy || (!activeMenu?.session && !snapshot.composer)) closeComposerMenu(false);
  }

  function renderComposer(settings) {
    const expanded = Boolean(settings);
    composer.classList.toggle('expanded', expanded);
    composeLocation.hidden = !expanded;
    composeOptions.hidden = !expanded;
    prompt.rows = expanded ? 3 : 2;
    if (!settings) return;
    const location = settings.location.split(/[\\/]/).filter(Boolean).at(-1);
    locationLabel.textContent = location ? `工作目录 · ${location}` : '工作目录';
    composeLocation.title = settings.location;
    model.textContent = settings.model;
    model.title = `选择模型 · ${settings.model}`;
    effort.textContent = settings.effort;
    effort.title = `选择推理强度 · ${settings.effort}`;
  }

  function render(next) {
    const changedThread = snapshot?.threadId !== next.threadId;
    const wasNearBottom = !root.hidden && nearTranscriptBottom();
    const first = messages.firstElementChild;
    const anchorOffset = first?.getBoundingClientRect().top;
    const prepended = first && next.items.some((item) => item.id === first.dataset.id) &&
      next.items[0]?.id !== first.dataset.id;
    if (changedThread) {
      messages.replaceChildren();
      messageNodes.clear();
      prompt.value = savedDrafts.get(next.threadId) || '';
    }
    snapshot = next;
    title.textContent = next.title;
    choose.title = next.cwd ? `${next.title}\n${next.cwd}\n点击切换会话` : '选择已有会话';
    refresh.hidden = !next.threadId;
    older.hidden = !next.older;
    older.disabled = next.loading;
    empty.hidden = next.loading || next.items.length !== 0 || next.running;
    empty.textContent = next.threadId ? '这段会话暂无可显示的消息。' : '选择一段已有会话，或输入消息开始聊天。';

    const status = next.error || (next.requests.length ? '等待确认' : next.running ? 'Codex 正在处理…' : next.loading ? '正在加载…' : '');
    notice.textContent = status;
    notice.hidden = !status;
    notice.classList.toggle('error', Boolean(next.error && next.error !== '已停止生成。'));
    syncMessages(next.items);
    syncRequests(next.requests);
    renderComposer(next.composer);
    syncComposer();
    positionComposerMenu();
    if (root.hidden) return;
    if (!changedThread && prepended && first.isConnected) {
      transcript.scrollTop += first.getBoundingClientRect().top - anchorOffset;
    } else if (changedThread || wasNearBottom) {
      transcript.scrollTop = transcript.scrollHeight;
    }
  }

  function nearTranscriptBottom() {
    return transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop < 45;
  }

  function setTemporarilyHidden(hidden) {
    if (hidden === root.hidden) return;
    if (hidden) closeComposerMenu(false);
    root.hidden = hidden;
  }

  function saveTranscriptScroll() {
    if (root.hidden || savedScroll || !transcript.clientHeight) return;
    const top = transcript.scrollTop;
    const atBottom = transcript.scrollHeight - transcript.clientHeight - top <= 1;
    savedScroll = { top, atBottom, threadId: snapshot?.threadId };
    if (atBottom || !top) return;

    // A width change rewraps earlier text. Track the first visible line, not just pixels.
    const box = transcript.getBoundingClientRect();
    const caret = document.caretPositionFromPoint?.(box.left + 20, box.top + 5);
    if (caret?.offsetNode.nodeType === Node.TEXT_NODE && messages.contains(caret.offsetNode)) {
      const range = document.createRange();
      range.setStart(caret.offsetNode, caret.offset);
      range.collapse(true);
      if (range.getClientRects().length) {
        savedScroll.anchor = range;
        savedScroll.offset = range.getBoundingClientRect().top - box.top;
      }
    }
  }

  function restoreTranscriptScroll() {
    if (root.hidden || !savedScroll) return;
    const { atBottom, threadId, anchor, offset, top } = savedScroll;
    savedScroll = null;
    if (atBottom || threadId !== snapshot?.threadId) {
      transcript.scrollTop = transcript.scrollHeight;
    } else if (anchor?.startContainer.nodeType === Node.TEXT_NODE && messages.contains(anchor.startContainer)) {
      transcript.scrollTop += anchor.getBoundingClientRect().top - transcript.getBoundingClientRect().top - offset;
    } else {
      transcript.scrollTop = top;
    }
  }

  function syncMessages(items) {
    const remaining = new Set(messageNodes.keys());
    let cursor = messages.firstChild;
    for (const item of items) {
      let record = messageNodes.get(item.id);
      const hasFiles = Boolean(item.files?.length);
      if (!record || record.item.kind !== item.kind || hasFiles !== Boolean(record.item.files?.length)) {
        record?.node.remove();
        const node = document.createElement(item.kind === 'activity' ? 'details' : 'article');
        const label = document.createElement(item.kind === 'activity' ? 'summary' : 'div');
        const content = document.createElement(item.kind === 'activity' && !hasFiles ? 'pre' : 'div');
        node.className = 'message ' + item.kind;
        node.dataset.id = item.id;
        label.className = 'message-title';
        node.append(label, content);
        record = { node, label, content, item: {} };
        messageNodes.set(item.id, record);
        if (!cursor?.isConnected) cursor = null;
      }
      if (record.item.title !== item.title) record.label.textContent = item.title;
      if (hasFiles) {
        const prior = record.item.files;
        if (prior?.length !== item.files.length || item.files.some((file, index) => {
          const previous = prior[index];
          return file.index !== previous.index || file.path !== previous.path ||
            file.destination !== previous.destination || file.canCompare !== previous.canCompare;
        })) {
          record.content.replaceChildren(fileChangeList(item.files, item.id));
        }
      } else if (record.item.text !== item.text) {
        if (item.kind === 'agent') renderChatMarkdown(record.content, item.text, (target) => post('openFile', { target }));
        else record.content.textContent = item.text;
      }
      record.item = item;
      if (record.node !== cursor) messages.insertBefore(record.node, cursor);
      cursor = record.node.nextSibling;
      remaining.delete(item.id);
    }
    for (const id of remaining) {
      messageNodes.get(id).node.remove();
      messageNodes.delete(id);
    }
  }

  function fileChangeList(files, itemId) {
    const threadId = snapshot.threadId;
    const list = document.createElement('ul');
    list.className = 'file-change-list';
    for (const file of files) {
      const row = document.createElement('li');
      const filename = file.destination ? `${file.path} → ${file.destination}` : file.path;
      if (file.canCompare) {
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'file-diff-link';
        open.textContent = filename;
        open.title = '查看差异 · ' + filename;
        open.addEventListener('click', () => post('openFileDiff', { threadId, itemId, index: file.index }));
        row.append(open);
      } else {
        row.textContent = filename;
        row.title = '这条记录没有可比较的文本补丁';
      }
      list.append(row);
    }
    return list;
  }

  function syncRequests(items) {
    const remaining = new Set(requestNodes.keys());
    for (const request of items) {
      if (!requestNodes.has(request.id)) {
        const form = buildRequest(request);
        requestNodes.set(request.id, form);
        requests.append(form);
      }
      remaining.delete(request.id);
    }
    for (const id of remaining) {
      requestNodes.get(id).remove();
      requestNodes.delete(id);
    }
  }

  function buildRequest(request) {
    const form = document.createElement('form');
    form.className = 'request';
    const label = document.createElement('strong');
    label.textContent = request.title;
    form.append(label);
    if (request.files?.length) form.append(fileChangeList(request.files, request.fileChangeId));
    if (request.detail) {
      const details = document.createElement('details');
      details.open = true;
      const heading = document.createElement('summary');
      heading.textContent = '详情';
      const body = document.createElement('pre');
      body.textContent = request.detail;
      details.append(heading, body);
      form.append(details);
    }
    const inputs = new Map();
    for (const question of request.questions || []) {
      const field = document.createElement('label');
      field.className = 'question';
      field.append(question.question || question.header);
      let input;
      if (question.options?.length && !question.isOther && !question.isSecret) {
        input = document.createElement('select');
        for (const choice of question.options) input.add(new Option(choice.label, choice.label));
      } else {
        input = document.createElement('input');
        input.type = question.isSecret ? 'password' : 'text';
        input.placeholder = question.options?.map((choice) => choice.label).join(' / ') || '';
      }
      input.required = true;
      inputs.set(question.id, input);
      field.append(input);
      form.append(field);
    }
    const actions = document.createElement('div');
    actions.className = 'request-actions';
    const decline = document.createElement('button');
    decline.type = 'button';
    decline.className = 'secondary';
    decline.textContent = request.questions ? '跳过' : '拒绝';
    actions.append(decline);
    decline.addEventListener('click', () => answer('decline'));
    if (request.canAccept) {
      const accept = document.createElement('button');
      accept.type = 'submit';
      accept.className = 'primary';
      accept.textContent = request.questions ? '提交回答' : '仅本次允许';
      actions.append(accept);
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      answer('accept');
    });
    form.append(actions);
    return form;

    function answer(action) {
      for (const button of actions.querySelectorAll('button')) button.disabled = true;
      const answers = Object.fromEntries([...inputs].map(([id, input]) => [id, input.value]));
      post('answer', { requestId: request.id, action, answers });
    }
  }

  function receive(data) {
    if (data.type === 'render') render(data);
    if (data.type === 'composerOptions') renderComposerMenu(data);
    if (data.type === 'sessionOptions') renderSessionOptions(data);
    if (data.type === 'focusComposer') prompt.focus();
    if (data.type === 'appendEditorSelection') {
      const saved = savedDrafts.get(data.threadId) || '';
      const draft = sending?.threadId === data.threadId && sending.value === saved ? '' : saved;
      const text = draft ? draft + '\n\n' + data.text : data.text;
      remember(data.threadId, text);
      if (snapshot?.threadId === data.threadId) {
        prompt.value = text;
        prompt.focus();
        prompt.setSelectionRange(text.length, text.length);
        syncComposer();
      }
    }
    if (data.type === 'sent' && sending?.threadId === data.threadId) {
      if (savedDrafts.get(data.threadId) === sending.value) remember(data.threadId, '');
      if (snapshot?.threadId === data.threadId && prompt.value === sending.value) prompt.value = '';
      sending = null;
      syncComposer();
    }
    if (data.type === 'sendRejected') {
      if (sending && snapshot && !prompt.value) {
        prompt.value = sending.value;
        remember(snapshot.threadId, prompt.value);
      }
      sending = null;
      syncComposer();
    }
  }

  return {
    receive,
    setTemporarilyHidden,
    saveTranscriptScroll,
    restoreTranscriptScroll,
    setCanClose(value) {
      canClose = value;
      close.title = value ? '关闭面板' : '至少保留一个面板';
      syncComposer();
    },
    dispose() {
      dismissThisMenu();
      listeners.abort();
    }
  };
}
