import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Windows pull-request build has read-only permissions and does not persist checkout credentials", async () => {
  const workflow = await readFile(new URL("../../../../.github/workflows/windows-desktop-release.yml", import.meta.url), "utf8");
  assert.match(workflow, /permissions:\s+contents: read/);
  assert.match(workflow, /build-windows:[\s\S]*?permissions:\s+contents: read/);
  assert.match(workflow, /Checkout repository[\s\S]*?persist-credentials: false/);
});

test("Only the trusted main-branch publish job receives contents write", async () => {
  const workflow = await readFile(new URL("../../../../.github/workflows/windows-desktop-release.yml", import.meta.url), "utf8");
  assert.match(workflow, /publish-windows-release:[\s\S]*?if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'[\s\S]*?needs: build-windows[\s\S]*?permissions:\s+contents: write/);
  assert.match(workflow, /Download installer built by read-only job[\s\S]*?name: MIRADGE-Windows-Installer/);
});
