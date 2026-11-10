import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { put } from "@vercel/blob";

const installerPath = process.env.INSTALLER_PATH;
const token = process.env.BLOB_READ_WRITE_TOKEN;

if (!installerPath || !token) {
  throw new Error("INSTALLER_PATH and BLOB_READ_WRITE_TOKEN are required.");
}

const fileInfo = await stat(installerPath);
if (!fileInfo.isFile() || fileInfo.size < 1) {
  throw new Error("The Windows installer is missing or empty.");
}

const manifestPath = "public/downloads/windows-installer.json";
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (manifest.version !== "1.0.2" || manifest.filename !== "MIRADGE-Setup-1.0.2.exe") {
  throw new Error("The release tag and installer filename must be reviewed before publishing a new version.");
}

const hash = createHash("sha256");
for await (const chunk of createReadStream(installerPath)) hash.update(chunk);
const sha256 = hash.digest("hex");

const blob = await put(`desktop/${manifest.filename}`, createReadStream(installerPath), {
  access: "public",
  token,
  contentType: "application/octet-stream",
  addRandomSuffix: false,
  allowOverwrite: true,
  multipart: true,
  cacheControlMaxAge: 60 * 60 * 24 * 30,
});

const check = await fetch(blob.url, { method: "HEAD", redirect: "follow" });
if (!check.ok) {
  throw new Error(`Public Blob verification failed with HTTP ${check.status}.`);
}
const remoteSize = Number(check.headers.get("content-length") ?? 0);
if (remoteSize && remoteSize !== fileInfo.size) {
  throw new Error(`Uploaded installer size mismatch: expected ${fileInfo.size}, received ${remoteSize}.`);
}

const updated = {
  url: blob.url,
  version: manifest.version,
  publishedAt: new Date().toISOString(),
  filename: manifest.filename,
  size: fileInfo.size,
  sha256,
};
await writeFile(manifestPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");

console.log(JSON.stringify({
  url: blob.url,
  size: fileInfo.size,
  sha256,
  verified: true,
}, null, 2));
