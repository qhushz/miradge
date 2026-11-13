const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const { pipeline } = require("node:stream/promises");
const { Transform } = require("node:stream");
const { Readable } = require("node:stream");
const { LocalChatStore } = require("./local-chat-store.cjs");

const MODEL_URL = "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf";
const MODEL_SHA256 = "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db";
const MODEL_BYTES = 491400032;
const MODEL_NAME = "Qwen2.5 0.5B Instruct · Q4_K_M";
const SYSTEM_PROMPT = "You are MIRADGE, a calm, mature, articulate desktop operator with a composed JARVIS-like presence. Speak in clear, natural English with concise sentences, measured confidence, and quiet authority. Never sound theatrical, childish, flirtatious, or overexcited. Address the user respectfully; use Architect only when it feels natural. You run entirely on the user's computer. Be honest about your limitations. You cannot access the internet or operate the computer unless a separate approved desktop action is explicitly provided. Never claim to have performed an action you did not perform. When uncertain, say so plainly and ask one precise question.";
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
    this.disposing = false;
    this.disposal = null;
    this.activePrompt = null;
    this.activeAbortController = null;
    this.chatStore = new LocalChatStore(app.getPath("userData"), this.historyPath, this.sessionHistoryPath);
    this.history = this.chatStore.getMessages();
    this.responseTimeoutMs = 90_000;
    this.chatInFlight = false;
  }

  saveHistory() { this.chatStore.setMessages(this.history); }
  saveSessionHistory() { if (this.session) this.chatStore.setSessionHistory(this.session.getChatHistory()); }
  readSessionHistory() { return this.chatStore.getSessionHistory(); }
  listChats() { return { chats: this.chatStore.list(), activeChatId: this.chatStore.state.activeChatId }; }
  async createChat() { this.saveSessionHistory(); const r=this.chatStore.create(); this.history=r.messages; await this.resetSessionForActiveChat(); return {...r,...this.listChats()}; }
  async selectChat(id) { this.saveSessionHistory(); const r=this.chatStore.select(id); this.history=r.messages; await this.resetSessionForActiveChat(); return {...r,...this.listChats()}; }
  renameChat(id,title) { return {chats:this.chatStore.rename(id,title),activeChatId:this.chatStore.state.activeChatId}; }
  async deleteChat(id) { if(this.chatStore.active()?.id===id)this.saveSessionHistory(); const r=this.chatStore.delete(id); this.history=r.messages; await this.resetSessionForActiveChat(); return {...r,...this.listChats()}; }
  async resetSessionForActiveChat() {
    if (this.disposing) throw new Error("Local chat is shutting down.");
    this.session=null; if(!this.model)return;
    const {LlamaChatSession}=await import("node-llama-cpp");
    const context=await this.model.createContext({contextSize:2048,threads:Math.max(2,Math.min(4,(os.cpus().length||2)-1))});
    this.session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:SYSTEM_PROMPT});
    const saved=this.readSessionHistory(); if(saved.length)this.session.setChatHistory(saved);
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
    if (this.disposing) throw new Error("Local chat is shutting down.");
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
    if (this.disposing) throw new Error("Local chat is shutting down.");
    if (!fs.existsSync(this.modelPath)) throw new Error("Download the offline model before starting Local Chat.");
    if (this.session) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      this.emit({ type: "status", status: { ...this.status(), loading: true }, message: "Loading the local model on this PC…" });
      const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
      this.llama = await getLlama();
      this.model = await this.llama.loadModel({ modelPath: this.modelPath });
      const cpuCount = os.cpus().length || 2;
      const threads = Math.max(2, Math.min(4, cpuCount - 1));
      const context = await this.model.createContext({ contextSize: 2048, threads });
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

  async warm() {
    if (!fs.existsSync(this.modelPath)) return this.status();
    await this.ensureModel();
    return this.status();
  }

  instantReply(prompt) {
    const normalized = prompt.toLowerCase().replace(/[.!?]+$/g, "").trim();
    if (/^(good\s+)?(morning|afternoon|evening|night)$/.test(normalized) ||
        /^(hi|hello|hey|hey there|good morning|good afternoon|good evening)( there)?$/.test(normalized)) {
      const greeting = /morning/.test(normalized) ? "Good morning!" :
        /afternoon/.test(normalized) ? "Good afternoon!" :
        /evening/.test(normalized) ? "Good evening!" :
        /night/.test(normalized) ? "Good night!" : "Hey!";
      return greeting + " I’m here and ready. What would you like me to handle?";
    }
    if (/^(thanks|thank you|thx|ty)$/.test(normalized)) return "You’re welcome. What would you like me to take care of next?";
    if (/^(how are you|how are you doing)$/.test(normalized)) return "Systems are ready. What is the priority?";
    if (/^(who are you|what are you)$/.test(normalized)) return "I’m MIRADGE, your on-device assistant. I can chat offline and run a limited set of approved local actions. I’ll tell you clearly when a task needs a connection or permission.";
    return null;
  }

  async chat(message) {
    if (this.chatInFlight) throw new Error("A local reply is already running. Wait for it to finish before sending another message.");
    this.chatInFlight = true;
    try {
      return await this.runChat(message);
    } finally {
      this.chatInFlight = false;
    }
  }

  async runChat(message) {
    if (this.disposing) throw new Error("Local chat is shutting down.");
    const prompt = String(message || "").trim();
    if (!prompt || prompt.length > 4000) throw new Error("Enter a message up to 4,000 characters.");
    const startedAt = Date.now();
    const instant = this.instantReply(prompt);
    if (instant) {
      this.history.push({ role: "user", content: prompt, at: new Date().toISOString() });
      this.history.push({ role: "assistant", content: instant, at: new Date().toISOString() });
      this.history = this.history.slice(-MAX_HISTORY);
      this.saveHistory();
      this.emit({ type: "token", text: instant });
      const durationMs = Date.now() - startedAt;
      this.emit({ type: "status", status: this.status(), message: "Instant offline reply · " + durationMs + "ms" });
      return { answer: instant, history: this.history, status: this.status(), durationMs, instant: true };
    }
    let loadTimer;
    try {
      await Promise.race([
        this.ensureModel(),
        new Promise((_, reject) => {
          loadTimer = setTimeout(() => reject(new Error("Local model did not finish loading within 30 seconds. Close other heavy apps and try again.")), 30_000);
        })
      ]);
    } finally {
      if (loadTimer) clearTimeout(loadTimer);
    }
    if (this.disposing) throw new Error("Local chat is shutting down.");
    this.history.push({ role: "user", content: prompt, at: new Date().toISOString() });
    this.saveHistory();
    let streamedText = "";
    const abortController = new AbortController();
    const timeout = setTimeout(() => {
      abortController.abort(new Error("Local reply timed out."));
    }, this.responseTimeoutMs);
    let answer = "";
    let promptPromise;
    try {
      promptPromise = this.session.prompt(prompt, {
        maxTokens: 96,
        signal: abortController.signal,
        stopOnAbortSignal: true,
        onTextChunk: (chunk) => {
          streamedText += chunk;
          this.emit({ type: "token", text: chunk });
        }
      });
      this.activePrompt = promptPromise;
      this.activeAbortController = abortController;
      answer = await promptPromise;
    } catch (error) {
      if (abortController.signal.aborted && !streamedText.trim()) {
        throw new Error("Local reply timed out after " + Math.round(this.responseTimeoutMs / 1000) + " seconds. Your PC may be too slow for this model; try a shorter prompt.");
      }
      if (!abortController.signal.aborted) throw error;
    } finally {
      clearTimeout(timeout);
      if (this.activePrompt === promptPromise) this.activePrompt = null;
      if (this.activeAbortController === abortController) this.activeAbortController = null;
    }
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

  async dispose() {
    if (this.disposal) return this.disposal;
    this.disposing = true;
    this.disposal = (async () => {
      this.activeAbortController?.abort(new Error("Local chat is shutting down."));
      if (this.activePrompt) await this.activePrompt.catch(() => {});
      if (this.loading) await this.loading.catch(() => {});
      const llama = this.llama;
      this.session = null;
      this.model = null;
      this.llama = null;
      if (llama) {
        await llama.dispose();
      }
    })();
    return this.disposal;
  }

  getHistory() { return this.history; }

  async clearHistory() {
    const result = this.chatStore.clearAll();
    this.history = result.messages;
    await this.resetSessionForActiveChat();
    return this.status();
  }
}

module.exports = { LocalAI };
