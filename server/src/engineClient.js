import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");
const SERVICE_SCRIPT = path.join(ROOT_DIR, "server", "engine_service.py");

class PythonEngineClient {
  constructor() {
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pending = new Map();
    this.stderrTail = "";
  }

  _ensureStarted() {
    if (this.proc && !this.proc.killed) {
      return;
    }
    const pythonBin = process.env.PYTHON_BIN || "python";
    this.proc = spawn(pythonBin, [SERVICE_SCRIPT], {
      cwd: ROOT_DIR,
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.stderrTail = "";
    this.proc.stderr.on("data", (chunk) => {
      this.stderrTail = (this.stderrTail + chunk.toString()).slice(-2000);
    });

    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on("line", (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.data);
      } else {
        const err = new Error(msg.error || "Engine error");
        err.status = 400;
        entry.reject(err);
      }
    });

    this.proc.on("exit", (code) => {
      for (const [, entry] of this.pending) {
        entry.reject(new Error(`Engine process exited (${code}): ${this.stderrTail}`));
      }
      this.pending.clear();
      this.proc = null;
      this.rl = null;
    });
  }

  call(action, payload = {}) {
    this._ensureStarted();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ id, action, payload }) + "\n");
    });
  }
}

export const engineClient = new PythonEngineClient();
