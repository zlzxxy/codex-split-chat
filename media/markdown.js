const inlineMarkdown = /(?<ticks>`+)(?<code>[^\n]*?)\k<ticks>|\*\*(?<bold>[^*\n]+)\*\*|(?<!!)\[(?<label>[^\]\n]+)\]\([ \t]*(?:<(?<angle>[^>\n]+)>|(?<destination>(?:\\[()]|[^()\n]|\([^\n()]*\))+))\)/g;

function appendMarkdownInlines(parent, text, openFile) {
  let cursor = 0;
  for (const match of text.matchAll(inlineMarkdown)) {
    parent.append(text.slice(cursor, match.index));
    const { code, bold, label, angle, destination } = match.groups;
    if (code !== undefined) {
      const element = document.createElement('code');
      element.textContent = code;
      parent.append(element);
    } else if (bold !== undefined) {
      const element = document.createElement('strong');
      appendMarkdownInlines(element, bold, openFile);
      parent.append(element);
    } else {
      const raw = angle ?? destination.trim();
      const target = angle ? raw : raw.replace(/\\([()])/g, '$1');
      const local = !/^(?:#|[a-z][a-z\d+.-]*:|[/\\]{2})/i.test(target) ||
        /^(?:file:|[a-z]:[/\\])/i.test(target);
      if (local) {
        const link = document.createElement('a');
        link.className = 'markdown-file-link';
        link.href = '#';
        link.title = target;
        appendMarkdownInlines(link, label, openFile);
        link.addEventListener('click', (event) => {
          event.preventDefault();
          openFile(target);
        });
        parent.append(link);
      } else {
        parent.append(match[0]);
      }
    }
    cursor = match.index + match[0].length;
  }
  parent.append(text.slice(cursor));
}

function tableCells(line) {
  if (!line || !line.includes('|')) return null;
  const text = line.trim();
  const cells = [''];
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '\\' && text[index + 1] === '|') {
      cells[cells.length - 1] += '|';
      index++;
    } else if (character === '|') {
      cells.push('');
    } else {
      cells[cells.length - 1] += character;
    }
  }
  if (cells.length < 2) return null;
  if (!cells[0]) cells.shift();
  if (!cells.at(-1)) cells.pop();
  return cells.map((cell) => cell.trim());
}

function tableAlignment(cell) {
  if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
  return cell.endsWith(':') ? 'right' : 'left';
}

function appendMarkdownTable(fragment, header, delimiter, rows, openFile) {
  const wrapper = document.createElement('div');
  wrapper.className = 'markdown-table-scroll';
  const table = document.createElement('table');
  table.className = 'markdown-table';
  const alignment = delimiter.map(tableAlignment);
  const head = table.createTHead();
  appendRow(head, header, 'th');
  const body = table.createTBody();
  for (const row of rows) appendRow(body, row, 'td');
  wrapper.append(table);
  fragment.append(wrapper);

  function appendRow(section, cells, type) {
    const row = section.insertRow();
    for (const [index, align] of alignment.entries()) {
      const cell = document.createElement(type);
      if (type === 'th') cell.scope = 'col';
      cell.dataset.align = align;
      appendMarkdownInlines(cell, cells[index] || '', openFile);
      row.append(cell);
    }
  }
}

function renderChatMarkdown(container, text, openFile) {
  const fragment = document.createDocumentFragment();
  const lines = text.split(/\r?\n/);
  let prose = [];
  let code = null;
  let fenceLength = 0;
  function flushProse() {
    if (!prose.length) return;
    const paragraph = document.createElement('p');
    appendMarkdownInlines(paragraph, prose.join('\n').trim(), openFile);
    fragment.append(paragraph);
    prose = [];
  }
  function flushCode() {
    const pre = document.createElement('pre');
    const content = document.createElement('code');
    pre.className = 'code-block';
    content.textContent = code.join('\n');
    pre.append(content);
    fragment.append(pre);
    code = null;
  }
  let index = 0;
  while (index < lines.length) {
    const line = lines[index++];
    const fence = line.match(/^\s*(`{3,})([\w+-]*)\s*$/);
    if (code !== null) {
      if (fence && !fence[2] && fence[1].length >= fenceLength) flushCode();
      else code.push(line);
      continue;
    }
    if (fence) {
      flushProse();
      fenceLength = fence[1].length;
      code = [];
      continue;
    }
    if (!line.trim()) {
      flushProse();
      continue;
    }
    const header = tableCells(line);
    const delimiter = header?.length ? tableCells(lines[index]) : null;
    if (delimiter && delimiter.length === header.length && delimiter.every((cell) => /^:?-+:?$/.test(cell))) {
      flushProse();
      index++;
      const rows = [];
      let row;
      while ((row = tableCells(lines[index]))) {
        rows.push(row);
        index++;
      }
      appendMarkdownTable(fragment, header, delimiter, rows, openFile);
    } else {
      prose.push(line);
    }
  }
  if (code !== null) flushCode();
  flushProse();
  container.replaceChildren(fragment);
}
