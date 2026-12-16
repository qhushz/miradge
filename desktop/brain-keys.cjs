"use strict";
// Key vault: any number of API keys (several per provider too), kept encrypted by the OS on this PC.
// The renderer only ever sees masked entries; secrets never leave the main process.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_KEYS = 50;

function createKeyStore({ dir, safeStorage, providers }) {
  const vaultFile = path.join(dir, "brain-vault.enc");
  const legacyFile = path.join(dir, "brain-provider.enc");
  const legacyMeta = path.join(dir, "brain-provider.json");
  const status = new Map(); // id -> { state, message, at, cooldownUntil } (in memory only)

  const encryptionOk = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };

  function readVault() {
    try {
      if (!encryptionOk()) return [];
      if (fs.existsSync(vaultFile)) {
        const parsed = JSON.parse(safeStorage.decryptString(fs.readFileSync(vaultFile)));
        return Array.isArray(parsed?.entries) ? parsed.entries.filter((e) => e && providers[e.provider] && typeof e.apiKey === "string") : [];
      }
      if (fs.existsSync(legacyFile)) { // one-time upgrade from the old single-key storage
        const meta = JSON.parse(fs.readFileSync(legacyMeta, "utf8"));
        if (providers[meta.provider]) {
          const entry = { id: crypto.randomUUID(), provider: meta.provider, model: meta.model || "", baseUrl: "", label: "", addedAt: Date.now(), apiKey: safeStorage.decryptString(fs.readFileSync(legacyFile)).trim() };
          writeVault([entry]);
          for (const f of [legacyFile, legacyMeta]) { try { fs.rmSync(f, { force: true }); } catch {} }
          return [entry];
        }
      }
    } catch {}
    return [];
  }

  function writeVault(entries) {
    if (!encryptionOk()) throw new Error("Secure credential storage is unavailable on this device, so the key was not saved.");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(vaultFile, safeStorage.encryptString(JSON.stringify({ v: 1, entries })));
  }

  function cleanBaseUrl(provider, baseUrl) {
    if (provider !== "custom") return "";
    let url;
    try { url = new URL(String(baseUrl || "").trim()); } catch { throw new Error("Enter the full API address, like https://api.example.com/v1"); }
    const local = /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("The API address must start with https://");
    if (url.username || url.password) throw new Error("Do not put credentials in the API address.");
    return url.toString().replace(/\/+$/, "");
  }

  const mask = (key) => "…" + key.slice(-4);
  const publicEntry = (e) => {
    const s = status.get(e.id);
    return { id: e.id, provider: e.provider, label: e.label || "", model: e.model || "", baseUrl: e.baseUrl || "", tail: mask(e.apiKey), addedAt: e.addedAt, state: s?.state || "unknown", message: s?.message || "" };
  };

  return {
    save({ provider, apiKey, model, label, baseUrl }) {
      if (!providers[provider]) throw new Error("Choose a supported provider.");
      const key = String(apiKey || "").trim();
      if (key.length < 8 || key.length > 400 || /\s/.test(key)) throw new Error("That API key does not look valid.");
      const entries = readVault();
      const same = entries.find((e) => e.provider === provider && e.apiKey === key);
      const fields = { model: String(model || "").slice(0, 80), label: String(label || "").slice(0, 40), baseUrl: cleanBaseUrl(provider, baseUrl) };
      if (same) { Object.assign(same, fields); writeVault(entries); status.delete(same.id); return same.id; }
      if (entries.length >= MAX_KEYS) throw new Error("That is a lot of keys. Remove some you no longer use first.");
      const entry = { id: crypto.randomUUID(), provider, apiKey: key, addedAt: Date.now(), ...fields };
      entries.push(entry);
      writeVault(entries);
      return entry.id;
    },
    list() { return readVault().map(publicEntry); },
    // Usable keys in the user's priority order; keys that failed recently go to the back.
    loadAll(now = Date.now()) {
      const entries = readVault();
      const cooling = (e) => (status.get(e.id)?.cooldownUntil || 0) > now;
      return [...entries.filter((e) => !cooling(e)), ...entries.filter(cooling)].map((e) => ({ id: e.id, provider: e.provider, model: e.model || "", baseUrl: e.baseUrl || "", apiKey: e.apiKey.trim() }));
    },
    load() { return this.loadAll()[0] || null; },
    get(id) { return this.loadAll().find((e) => e.id === id) || null; },
    remove(id) { const entries = readVault(); const next = entries.filter((e) => e.id !== id); if (next.length === entries.length) return false; if (next.length) writeVault(next); else this.clear(); status.delete(id); return true; },
    move(id, direction) {
      const entries = readVault(); const i = entries.findIndex((e) => e.id === id); const j = i + (direction === "up" ? -1 : 1);
      if (i < 0 || j < 0 || j >= entries.length) return false;
      [entries[i], entries[j]] = [entries[j], entries[i]]; writeVault(entries); return true;
    },
    // ok=false with `cooldownMs` parks a key (rate limit / bad key) so the next one is tried first.
    markResult(id, ok, message = "", cooldownMs = 0, now = Date.now()) {
      if (!id) return;
      status.set(id, ok ? { state: "ok", message: "Working", at: now, cooldownUntil: 0 } : { state: "failed", message: String(message).slice(0, 160), at: now, cooldownUntil: now + cooldownMs });
    },
    count() { return readVault().length; },
    clear() { for (const f of [vaultFile, legacyFile, legacyMeta]) { try { fs.rmSync(f, { force: true }); } catch {} } status.clear(); }
  };
}

module.exports = { createKeyStore, MAX_KEYS };
