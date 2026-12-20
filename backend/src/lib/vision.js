"use strict";
/**
 * OCR1 (28 Nov) · where the Google Cloud Vision key comes from.
 *
 * Vercel cannot hold a key file, so the service account key can be given as a
 * setting instead: GOOGLE_VISION_CREDENTIALS holds the key file's contents (the
 * JSON as pasted, or the same JSON in base64). GOOGLE_APPLICATION_CREDENTIALS, a
 * path to the file, still works on a server that has one. The key never leaves
 * the server and is never logged; only whether reading is available is reported.
 */

/** env → { credentials, projectId } | { keyFilename } | null, plus a reason when the setting is unusable. */
function visionConfig(env = process.env) {
  const raw = String(env.GOOGLE_VISION_CREDENTIALS || "").trim();
  if (raw) {
    let text = raw;
    if (!text.startsWith("{")) {
      try { text = Buffer.from(text, "base64").toString("utf8").trim(); } catch { text = ""; }
    }
    let key = null;
    try { key = JSON.parse(text); } catch { key = null; }
    if (!key || !key.client_email || !key.private_key) {
      return { config: null, reason: "GOOGLE_VISION_CREDENTIALS is set but is not a service account key (it needs client_email and private_key)." };
    }
    // A key pasted through a form can arrive with its line breaks as the two characters \n.
    const private_key = String(key.private_key).replace(/\\n/g, "\n");
    return { config: { credentials: { client_email: key.client_email, private_key }, projectId: key.project_id }, reason: "" };
  }
  if (env.GOOGLE_APPLICATION_CREDENTIALS) return { config: { keyFilename: env.GOOGLE_APPLICATION_CREDENTIALS }, reason: "" };
  return { config: null, reason: "Recognition is not configured on this server." };
}

module.exports = { visionConfig };
