"use strict";
// OCR1 · the Vision key can be a Vercel setting (JSON or base64), and a wrong setting says why.
const test = require("node:test");
const assert = require("node:assert");
const { visionConfig } = require("../src/lib/vision");
const KEY = { type: "service_account", project_id: "p1", client_email: "a@p1.iam.gserviceaccount.com", private_key: "-----BEGIN PRIVATE KEY-----\\nX\\n-----END PRIVATE KEY-----\\n" };

test("OCR1 no setting: not configured", () => {
  assert.equal(visionConfig({}).config, null);
});
test("OCR1 the key as pasted JSON, with \\n restored to line breaks", () => {
  const { config } = visionConfig({ GOOGLE_VISION_CREDENTIALS: JSON.stringify(KEY) });
  assert.equal(config.credentials.client_email, KEY.client_email);
  assert.ok(config.credentials.private_key.includes("\n") && !config.credentials.private_key.includes("\\n"));
  assert.equal(config.projectId, "p1");
});
test("OCR1 the key in base64 works the same", () => {
  const { config } = visionConfig({ GOOGLE_VISION_CREDENTIALS: Buffer.from(JSON.stringify(KEY)).toString("base64") });
  assert.equal(config.credentials.client_email, KEY.client_email);
});
test("OCR1 a setting that is not a service account key is refused with a reason", () => {
  for (const v of ["hello", "{}", JSON.stringify({ client_email: "x" })]) {
    const r = visionConfig({ GOOGLE_VISION_CREDENTIALS: v });
    assert.equal(r.config, null); assert.match(r.reason, /client_email and private_key/);
  }
});
test("OCR1 a key file path still works on a server that has one", () => {
  assert.deepEqual(visionConfig({ GOOGLE_APPLICATION_CREDENTIALS: "/secure/key.json" }).config, { keyFilename: "/secure/key.json" });
});
