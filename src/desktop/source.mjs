import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export const desktopOps = ['click', 'fill', 'set', 'check', 'choose', 'expand', 'collapse', 'scroll', 'press', 'type'];

// Sources supply a window token, revision and tree of nodes. Each node supplies a
// backend handle, role, name, bounds, flags and the typed actions it exposes.
export class DesktopSource {
  constructor(peer) {
    this.peer = peer;
  }

  observe() { return this.peer.call('observe'); }
  act(action) { return this.peer.call('act', action); }
  screenshot(window, region) { return this.peer.call('screenshot', { window, region }); }
  metrics() { return this.peer.call('metrics'); }
  close() { return this.peer.close(); }
}

export class JsonPeer {
  constructor(command, args, options = {}) {
    this.child = spawn(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    this.calls = new Map();
    this.next = 0;
    this.stderr = '';
    this.child.stderr.setEncoding('utf8').on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-1500); });
    this.child.stdin.on('error', () => {});
    const fail = error => {
      this.failure = error;
      for (const call of this.calls.values()) call.reject(error);
    };
    this.done = new Promise(resolve => {
      this.child.once('error', fail);
      this.child.once('close', () => {
        fail(Error(this.stderr.trim() || 'Desktop helper exited.'));
        resolve();
      });
    });
    const lines = createInterface({ input: this.child.stdout });
    lines.on('line', line => {
      try {
        const { requestId, error, ...result } = JSON.parse(line);
        const call = this.calls.get(requestId);
        if (error) call?.reject(Error(error));
        else call?.resolve(result);
      } catch { fail(Error('Desktop helper returned invalid JSON.')); }
    });
  }

  async call(method, args = {}) {
    if (this.failure) throw this.failure;
    const requestId = ++this.next;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        this.calls.set(requestId, { resolve, reject });
        timer = setTimeout(() => reject(Error('Desktop helper did not respond.')), 20000);
        this.child.stdin.write(JSON.stringify({ ...args, method, requestId }) + '\n', error => {
          if (error) reject(error);
        });
      });
    } finally {
      clearTimeout(timer);
      this.calls.delete(requestId);
    }
  }

  async close() {
    this.child.stdin.end();
    const timeout = setTimeout(() => this.child.kill(), 8000);
    try { await this.done; }
    finally { clearTimeout(timeout); }
  }
}
