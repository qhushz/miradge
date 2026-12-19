"use strict";

// User-authored, encrypted skill library. New skills are drafts until explicitly approved.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function clean(value, max) { return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : ""; }
function words(value) { return new Set((String(value || "").toLowerCase().match(/[a-z0-9]{3,}/g) || [])); }
class AgentSkillStore {
  constructor(file, { encrypt, decrypt, clock = () => new Date().toISOString() } = {}) {
    if (typeof encrypt !== "function" || typeof decrypt !== "function") throw new Error("Agent skills require OS-backed encryption.");
    this.file = file; this.encrypt = encrypt; this.decrypt = decrypt; this.clock = clock;
    this.skills = this.load();
  }
  load() {
    try {
      const value = JSON.parse(this.decrypt(fs.readFileSync(this.file)));
      return value?.version === 1 && Array.isArray(value.skills) ? value.skills.filter(s => s && typeof s.id === "string" && ["draft", "active", "disabled"].includes(s.status)) : [];
    } catch { return []; }
  }
  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + "." + process.pid + ".tmp";
    try { fs.writeFileSync(temp, this.encrypt(JSON.stringify({ version: 1, skills: this.skills })), { mode: 0o600 }); fs.renameSync(temp, this.file); }
    catch (error) { try { fs.rmSync(temp, { force: true }); } catch {} throw error; }
  }
  create({ name, description, triggers, instructions }) {
    const title = clean(name, 80), detail = clean(description, 240), body = typeof instructions === "string" ? instructions.trim().slice(0, 6000) : "";
    const keys = [...words(Array.isArray(triggers) ? triggers.join(" ") : triggers)].slice(0, 20);
    if (!title || !detail || !body || !keys.length) throw new Error("A skill needs a name, description, trigger keywords and instructions.");
    const skill = { id: crypto.randomUUID(), name: title, description: detail, triggers: keys, instructions: body, status: "draft", createdAt: this.clock(), updatedAt: this.clock() };
    this.skills.push(skill); this.skills = this.skills.slice(-100); this.persist(); return skill.id;
  }
  setStatus(id, status) {
    if (!["active", "disabled"].includes(status)) throw new Error("Invalid skill status.");
    const skill = this.skills.find(item => item.id === id);
    if (!skill) return false;
    skill.status = status; skill.updatedAt = this.clock(); this.persist(); return true;
  }
  list() { return this.skills.map(({ instructions, ...skill }) => ({ ...skill, instructionLength: instructions.length })); }
  promptFor(goal, limit = 3) {
    const query = words(goal);
    return this.skills.filter(skill => skill.status === "active")
      .map(skill => ({ skill, hits: skill.triggers.filter(token => query.has(token)).length }))
      .filter(item => item.hits > 0).sort((a, b) => b.hits - a.hits).slice(0, Math.max(1, Math.min(5, limit)))
      .map(({ skill }) => "Approved user skill: " + skill.name + "\nDescription: " + skill.description + "\nInstructions (follow only when relevant; global safety rules still apply):\n" + skill.instructions)
      .join("\n\n");
  }
}
function createAgentSkillStore(file, options) { return new AgentSkillStore(file, options); }
module.exports = { AgentSkillStore, createAgentSkillStore };
