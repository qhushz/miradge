"use strict";
// First-run "I looked at your PC" greeting. Reads only app names (Start Menu shortcuts) and counts of
// loose files in Downloads/Desktop. It never reads file contents and never changes anything.
const fs = require("node:fs");
const path = require("node:path");

function listNames(dir, { exts = null, max = 4000, deep = 0 } = {}) {
  const out = [];
  const walk = (d, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= max) return;
      if (e.isDirectory()) { if (depth < deep) walk(path.join(d, e.name), depth + 1); continue; }
      if (!exts || exts.includes(path.extname(e.name).toLowerCase())) out.push(e.name);
    }
  };
  walk(dir, 0);
  return out;
}

function scanPc({ appData = process.env.APPDATA || "", programData = process.env.ProgramData || "", home = require("node:os").homedir() } = {}) {
  const startDirs = [
    appData && path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs"),
    programData && path.join(programData, "Microsoft", "Windows", "Start Menu", "Programs")
  ].filter(Boolean);
  const names = new Set();
  for (const dir of startDirs) {
    for (const n of listNames(dir, { exts: [".lnk"], deep: 2 })) {
      const app = n.replace(/\.lnk$/i, "").trim();
      if (app && !/uninstall|readme|help|documentation/i.test(app)) names.add(app);
    }
  }
  const count = (sub) => listNames(path.join(home, sub)).length;
  return { apps: [...names].sort(), downloads: count("Downloads"), desktop: count("Desktop") };
}

function buildGreeting(scan, { name = "", persona = "aarav" } = {}) {
  const who = name ? name : "dost";
  const n = scan.apps.length;
  const bits = [];
  if (persona === "mira") bits.push("Hi " + who + ", main Mira hoon. Pehli baar aayi hoon, toh pehle zara dekh loon kya kya hai yahan.");
  else bits.push("Hey " + who + ", main MIRADGE hoon. Chal, ek baar tera PC dekh leta hoon.");
  if (n) bits.push("Mujhe " + n + " apps mile, jaise " + scan.apps.slice(0, 3).join(", ") + ". Inme se koi bhi bol, main khol dunga.");
  if (scan.downloads > 25) bits.push("Downloads me " + scan.downloads + " files jama hain. Bolo toh main organise kar dun?");
  else if (scan.desktop > 25) bits.push("Desktop thoda bikhra hua hai, " + scan.desktop + " cheezein. Organise kar dun?");
  bits.push("Aaj kya karna hai?");
  return bits.join(" ");
}

module.exports = { scanPc, buildGreeting };
