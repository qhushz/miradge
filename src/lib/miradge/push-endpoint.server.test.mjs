import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedPushEndpoint } from "./push-endpoint.server.mjs";

test("accepts supported browser push services", () => {
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/opaque-token",
    "https://updates.push.services.mozilla.com/wpush/v2/opaque-token",
    "https://push.services.mozilla.com/wpush/v2/opaque-token",
    "https://web.push.apple.com/3/device/opaque-token",
    "https://wns.notify.windows.com/w/?token=opaque-token",
  ]) {
    assert.equal(isAllowedPushEndpoint(endpoint), true, endpoint);
  }
});

test("rejects arbitrary, local, and deceptive endpoints", () => {
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/token",
    "https://127.0.0.1/admin",
    "https://localhost/admin",
    "https://[::1]/admin",
    "https://169.254.169.254/latest/meta-data/",
    "https://fcm.googleapis.com.attacker.example/send/token",
    "https://attacker.example/fcm.googleapis.com",
    "https://user:pass@fcm.googleapis.com/fcm/send/token",
    "https://fcm.googleapis.com:8443/fcm/send/token",
    "https://push.apple.com.evil.example/path",
    "",
    "x".repeat(4097),
  ]) {
    assert.equal(isAllowedPushEndpoint(endpoint), false, endpoint.slice(0, 120));
  }
});
