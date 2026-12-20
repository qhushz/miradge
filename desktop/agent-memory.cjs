"use strict";

// Durable, privacy-conscious memory for the MIRADGE desktop agent.
// Stores only short non-sensitive facts. Writes are atomic and bounded.
const fs = require("node:fs");
const path = require("node:path");
const { safeFacts } = require("./agent-brain.cjs");

const VERSION = 1;
const MAX_FACTS = 200;
const MAX_FACT_LENGTH = 200;

function normalizeFact(value) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim().slice(0, MAX_FACT_LENGTH);
  return safeFacts([text])[0] || null;
}
function tokens(value) {
  return new Set(String(value || "").toLowerCase().match(/[a-z0-9]{3,}/g) || []);
}
function score(fact, query) {
  const q = tokens(query), f = tokens(fact);
  if (!q.size || !f.size) return 0;
  let hits = 0;
  for (const token of q) if (f.has(token)) hits++;
  return hits / Math.sqrt(q.size * f.size);
}

class AgentMemory {
  constructor(file, options = {}) {
    this.file = file;
    this.maxFacts = Math.max(1, Math.min(MAX_FACTS, Number(options.maxFacts) || 80));
    this.clock = options.clock || (() => new Date().toISOString());
    this.encrypt = typeof options.encrypt === "function" ? options.encrypt : null;
    this.decrypt = typeof options.decrypt === "function" ? options.decrypt : null;
    if (Boolean(this.encrypt) !== Boolean(this.decrypt)) throw new Error("Memory encryption requires both encrypt and decrypt functions.");
    this.state = this.load();
  }
  empty() { return { version: VERSION, updatedAt: this.clock(), facts: [] }; }
  load() {
    try {
      const raw = fs.readFileSync(this.file);
      const plaintext = this.decrypt ? this.decrypt(raw) : raw.toString("utf8");
      const value = JSON.parse(plaintext);
      const source = Array.isArray(value) ? value.map(text => ({ text, createdAt: this.clock() })) : value.facts;
      if (!Array.isArray(source)) return this.empty();
      const seen = new Set(), facts = [];
      for (const item of source) {
        const text = normalizeFact(typeof item === "string" ? item : item?.text);
        if (!text || seen.has(text.toLowerCase())) continue;
        seen.add(text.toLowerCase());
        facts.push({ text, createdAt: typeof item?.createdAt === "string" ? item.createdAt : this.clock(), lastUsedAt: null });
      }
      return { version: VERSION, updatedAt: this.clock(), facts: facts.slice(-this.maxFacts) };
    } catch { return this.empty(); }
  }
  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + "." + process.pid + ".tmp";
    const plaintext = JSON.stringify(this.state, null, 2);
    const data = this.encrypt ? this.encrypt(plaintext) : plaintext;
    fs.writeFileSync(temp, data, { mode: 0o600 });
    try { fs.renameSync(temp, this.file); }
    catch (error) { try { fs.rmSync(temp, { force: true }); } catch {} throw error; }
  }
  recall(query = "", limit = 8) {
    const hasQuery = Boolean(query && tokens(query).size);
    const ranked = this.state.facts.map((fact, index) => ({ fact, index, relevance: score(fact.text, query) }));
    ranked.sort((a, b) => b.relevance - a.relevance || a.index - b.index);
    // Preserve legacy insertion order when no goal is supplied; only goal-based recall is ranked.
    const selected = (hasQuery ? ranked.filter(x => x.relevance > 0) : ranked).slice(0, Math.max(1, Math.min(12, limit)));
    const now = this.clock();
    for (const item of selected) item.fact.lastUsedAt = now;
    if (selected.length) { this.state.updatedAt = now; this.persist(); }
    return selected.map(item => item.fact.text);
  }
  remember(values) {
    const incoming = (Array.isArray(values) ? values : [values]).map(normalizeFact).filter(Boolean);
    if (!incoming.length) return 0;
    const byText = new Map(this.state.facts.map(item => [item.text.toLowerCase(), item]));
    const now = this.clock();
    for (const text of incoming) {
      const key = text.toLowerCase();
      if (!byText.has(key)) byText.set(key, { text, createdAt: now, lastUsedAt: null });
    }
    this.state.facts = [...byText.values()].slice(-this.maxFacts);
    this.state.updatedAt = now;
    this.persist();
    return incoming.length;
  }
  forget(query) {
    const needle = String(query || "").trim().toLowerCase();
    if (!needle) return 0;
    const before = this.state.facts.length;
    this.state.facts = this.state.facts.filter(item => !item.text.toLowerCase().includes(needle));
    const removed = before - this.state.facts.length;
    if (removed) { this.state.updatedAt = this.clock(); this.persist(); }
    return removed;
  }
  clear() {
    this.state = this.empty();
    try { fs.rmSync(this.file, { force: true }); } catch {}
    return true;
  }
  list() { return this.state.facts.map(item => ({ ...item })); }
}
function createAgentMemory(file, options) { return new AgentMemory(file, options); }
module.exports = { AgentMemory, createAgentMemory, normalizeFact, score };
