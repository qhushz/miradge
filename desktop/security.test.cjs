const test = require("node:test");
const assert = require("node:assert/strict");
const { isTrustedExternalUrl, isLocalDocumentNavigation } = require("./security.cjs");

test("external links allow only the exact HTTPS MIRADGE origins", () => {
  assert.equal(isTrustedExternalUrl("https://miradge.in/agent"), true);
  assert.equal(isTrustedExternalUrl("https://www.miradge.in/settings"), true);
  assert.equal(isTrustedExternalUrl("https://www.miradge.in.attacker.example/"), false);
  assert.equal(isTrustedExternalUrl("https://miradge.in.evil.example/"), false);
  assert.equal(isTrustedExternalUrl("http://miradge.in/"), false);
  assert.equal(isTrustedExternalUrl("https://miradge.in:8443/"), false);
  assert.equal(isTrustedExternalUrl("https://user@miradge.in/"), false);
  assert.equal(isTrustedExternalUrl("javascript:alert(1)"), false);
  assert.equal(isTrustedExternalUrl("not a URL"), false);
});

test("renderer navigation stays inside the packaged local document", () => {
  const current = "file:///C:/Program%20Files/MIRADGE/index.html";
  assert.equal(isLocalDocumentNavigation("file:///C:/Program%20Files/MIRADGE/index.html#settings", current), true);
  assert.equal(isLocalDocumentNavigation("https://www.miradge.in/", current), false);
  assert.equal(isLocalDocumentNavigation("file:///C:/Program%20Files/MIRADGE/other.html", current), false);
  assert.equal(isLocalDocumentNavigation("file://attacker/C:/Program%20Files/MIRADGE/index.html", current), false);
});
