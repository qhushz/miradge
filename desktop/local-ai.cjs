const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { Transform } = require("node:stream");
const { Readable } = require("node:stream");

const MODEL_URL = "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf";
const MODEL_SHA256 = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db";
const MODEL_BYTES = 491400032;
const MODEL_NAME = "Qwen2.5 0.5B Instruct · Q4_K_M";
const SYSTEM_PROMPT = "You are MIRADGE Local, a friendly and concise offline desktop assistant. You run entirely on the user's computer. Be honest about your limitations. You cannot access the internet or operate the computer unless a separate approved desktop action is explicitly provided. Never claim to have performed an action you did not perform.";
const MAX_HISTORY = 24;

class LocalAI {
  constructor({ app, send }) {
    this.app = app;
    this.send = send;
    this.modelPath = path.join(app.getPath("userData"), "models", "qwen2.5-0.5b-instruct-q4_k_m.gguf");
    this.historyPath = path.join(app.getPath("userData"), "local-chat-history.json");
    this.sessionHistoryPath = path.join(app.getPath("userData"), "local-chat-session.json");
    this.llama = null;
    this.model = null;
    this.session = null;
    this.loading = null;
    this.downloading = false;
    this.history = this.readHistory();
  }

  readHistory() {
    try {
      const data = JSON.parse(fs.readFileSync(this.historyPath, "utf8"));
      return Array.isArray(data) ? data.filter(x => x && ["user", "assistant"].includes(x.role) && typeof x.content === "string").slice(-MAX_HISTORY) : [];
    } catch { return []; }
  }

  saveHistory() {
    fs.mkdirSync(path.dirname(this.historyPath), { recursive: true });
    fs.writeFileSync(this.historyPath, JSON.stringify(this.history.slice(-MAX_HISTORY), null, 2), { mode: 0o600 });
  }

  saveSessionHistory() {
    if (!this.session) return;
    fs.mkdirSync(path.dirname(this.sessionHistoryPath), { recursive: true });
    fs.writeFileSync(this.sessionHistoryPath, JSON.stringify(this.session.getChatHistory()), { mode: 0o600 });
  }

  readSessionHistory() {
    try {
      const value = JSON.parse(fs.readFileSync(this.sessionHistoryPath, "utf8"));
      return Array.isArray(value) ? value : [];
    } catch { return []; }
  }

  status() {
    const exists = fs.existsSync(this.modelPath);
    return {
      installed: exists,
      ready: Boolean(this.session),
      loading: Boolean(this.loading),
      downloading: this.downloading,
      model: MODEL_NAME,
      modelBytes: MODEL_BYTES,
      historyCount: this.history.length
    };
  }

  async download() {
    if (this.downloading) throw new Error("The local model is already downloading.");
    this.downloading = true;
    this.emit({ type: "download", progress: 0, message: "Connecting to model host…" });
    const dir = path.dirname(this.modelPath);
    const tempPath = this.modelPath + ".download";
    fs.mkdirSync(dir, { recursive: true });
    try {
      const response = await fetch(MODEL_URL, { redirect: "follow" });
      if (!response.ok || !response.body) throw new Error("Model download failed (HTTP " + response.status + ").");
      const total = Number(response.headers.get("content-length")) || MODEL_BYTES;
      let received = 0;
      const hash = crypto.createHash("sha256");
      const meter = new Transform({
        transform: (chunk, _encoding, callback) => {
          received += chunk.length;
          hash.update(chunk);
          this.emit({ type: "download", progress: Math.min(99, Math.round(received / total * 100)), received, total, message: "Downloading local model…" });
          callback(null, chunk);
        }
      });
      await pipeline(Readable.fromWeb(response.body), meter, fs.createWriteStream(tempPath));
      const digest = hash.digest("hex");
      if (received < MODEL_BYTES * 0.98 || digest !== MODEL_SHA256) {
        throw new Error("The downloaded model failed its integrity check. The incomplete file was discarded.");
      }
      fs.renameSync(tempPath, this.modelPath);
      this.emit({ type: "download", progress: 100, message: "Model downloaded and verified." });
      return this.status();
    } catch (error) {
      try { fs.rmSync(tempPath, { force: true }); } catch {}
      throw error;
    } finally {
      this.downloading = false;
      this.emit({ type: "status", status: this.status() });
    }
  }

  emit(value) { this.send(value); }

  async ensureModel() {
    if (!fs.existsSync(this.modelPath)) throw new Error("Download the offline model before starting Local Chat.");
    if (this.session) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      this.emit({ type: "status", status: { ...this.status(), loading: true }, message: "Loading the local model on this PC…" });
      const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
      this.llama = await getLlama();
      this.model = await this.llama.loadModel({ modelPath: this.modelPath });
      const context = await this.model.createContext({ contextSize: 4096 });
      this.session = new LlamaChatSession({
        contextSequence: context.getSequence(),
        systemPrompt: SYSTEM_PROMPT
      });
      // Restore native llama.cpp chat state without re-running inference for every
      // saved message. Replaying old prompts can take minutes on CPU-only PCs.
      const savedSession = this.readSessionHistory();
      if (savedSession.length) this.session.setChatHistory(savedSession);
      this.emit({ type: "status", status: this.status(), message: "Local model ready. Chat stays on this PC." });
    })().catch(error => {
      this.session = null;
      this.model = null;
      this.llama = null;
      throw error;
    }).finally(() => { this.loading = null; });
    return this.loading;
  }

  async chat(message) {
    const prompt = String(message || "").trim();
    if (!prompt || prompt.length > 4000) throw new Error("Enter a message up to 4,000 characters.");
    await this.ensureModel();
    this.history.push({ role: "user", content: prompt, at: new Date().toISOString() });
    const startedAt = Date.now();
    let streamedText = "";
    const answer = await this.session.prompt(prompt, {
      maxTokens: 128,
      onTextChunk: (chunk) => {
        streamedText += chunk;
        this.emit({ type: "token", text: chunk });
      }
    });
    const clean = String(answer || streamedText || "").trim();
    if (!clean) throw new Error("The local model returned an empty response. Try a shorter message.");
    this.history.push({ role: "assistant", content: clean, at: new Date().toISOString() });
    this.history = this.history.slice(-MAX_HISTORY);
    this.saveHistory();
    this.saveSessionHistory();
    const durationMs = Date.now() - startedAt;
    this.emit({ type: "status", status: this.status(), message: "Reply generated in " + (durationMs / 1000).toFixed(1) + "s · local inference" });
    return { answer: clean, history: this.history, status: this.status(), durationMs };
  }

  getHistory() { return this.history; }

  async clearHistory() {
    this.history = [];
    this.saveHistory();
    try { fs.rmSync(this.sessionHistoryPath, { force: true }); } catch {}
    if (this.model) {
      const { LlamaChatSession } = await import("node-llama-cpp");
      const context = await this.model.createContext({ contextSize: 4096 });
      this.session = new LlamaChatSession({ contextSequence: context.getSequence(), systemPrompt: SYSTEM_PROMPT });
    } else { this.session = null; }
    return this.status();
  }
}

module.exports = { LocalAI };
