const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { version } = require('../package.json');

class RpcError extends Error {
  constructor(error) {
    super(error.message || 'Codex App Server 请求失败');
    this.code = error.code;
    this.data = error.data;
  }
}

class AppServer extends EventEmitter {
  constructor(findExecutable, output) {
    super();
    this.findExecutable = findExecutable;
    this.output = output;
    this.nextId = 1;
    this.pending = new Map();
    this.process = null;
    this.ready = null;
    this.disposed = false;
  }

  async connect() {
    if (this.disposed) throw new Error('Codex Split Chat 已关闭。');
    if (!this.ready) {
      const attempt = this.start();
      this.ready = attempt;
      try {
        await attempt;
      } catch (error) {
        if (this.ready === attempt) {
          this.ready = null;
          this.process?.kill();
        }
        throw error;
      }
    } else {
      await this.ready;
    }
  }

  async start() {
    const { executable, args = [], source } = await this.findExecutable();
    if (this.disposed) throw new Error('Codex Split Chat 已关闭。');
    if (source) this.output.appendLine(`Codex CLI 来源：${source}`);
    const child = spawn(executable, [...args, 'app-server', '--listen', 'stdio://'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.process = child;
    child.stderr.setEncoding('utf8').on('data', (data) => this.output.append(data));
    child.stdin.on('error', (error) => this.close(child, error));
    child.on('error', (error) => this.close(child, error));
    child.on('close', (code, signal) => {
      this.close(child, new Error(`Codex App Server 已断开（${signal || code}）。详见“输出 → Codex Split Chat”。`));
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (this.process !== child) return;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        this.output.appendLine('收到无法解析的 App Server 消息。');
        return;
      }
      if (message && typeof message === 'object') this.receive(message);
    });
    await this.call('initialize', {
      clientInfo: { name: 'codex_dual_sidebar', title: 'Codex Split Chat', version }
    });
    this.write({ method: 'initialized' });
  }

  async request(method, params) {
    await this.connect();
    return this.call(method, params);
  }

  call(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex App Server 响应超时（${method}）。`));
      }, 45000);
      this.pending.set(id, { resolve, reject, timeout });
      try {
        this.write({ id, method, params });
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  write(message) {
    if (!this.process?.stdin.writable) throw new Error('Codex App Server 尚未连接。');
    this.process.stdin.write(JSON.stringify(message) + '\n');
  }

  receive(message) {
    if (typeof message.method === 'string') {
      const isRequest = message.id !== undefined;
      this.emit(isRequest ? 'serverRequest' : 'notification', message, this.process);
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pending.delete(message.id);
    if (message.error) pending.reject(new RpcError(message.error));
    else pending.resolve(message.result);
  }

  answer(process, id, result, error) {
    if (this.process !== process) return;
    if (error) this.write({ id, error });
    else this.write({ id, result });
  }

  close(child, error) {
    if (this.process !== child) return;
    this.process = null;
    this.ready = null;
    if (child.exitCode === null) child.kill();
    for (const { reject, timeout } of this.pending.values()) {
      clearTimeout(timeout);
      reject(error);
    }
    this.pending.clear();
    if (!this.disposed) this.emit('disconnect', error);
  }

  dispose() {
    this.disposed = true;
    if (this.process) this.close(this.process, new Error('Codex Split Chat 已关闭。'));
    this.removeAllListeners();
  }
}

module.exports = { AppServer };
