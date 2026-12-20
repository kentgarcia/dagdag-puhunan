"use strict";
/**
 * R1 · doing a thing once.
 *
 * withLock(key, fn): calls for the same key run one after another, never at the
 * same time. Payments to one loan read its balance and write the new one; two
 * at the same moment would each start from the old balance.
 *
 * idempotent(key, fn): the same request sent again (a retry after a dropped
 * connection, a second tab) gets the first answer instead of doing the work
 * twice. Kept in memory for 15 minutes; the database's own constraints still
 * stand behind it.
 */
const locks = new Map();
async function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const mine = new Promise((r) => { release = r; });
  const chain = prev.then(() => mine);
  locks.set(key, chain);
  await prev;
  try { return await fn(); }
  finally { release(); if (locks.get(key) === chain) locks.delete(key); }
}

const TTL = 15 * 60 * 1000;
const seen = new Map();   // key -> { at, promise }
async function idempotent(key, fn, now = Date.now()) {
  for (const [k, v] of seen) if (now - v.at > TTL) seen.delete(k);
  if (!key) return { replayed: false, value: await fn() };
  const hit = seen.get(key);
  if (hit) return { replayed: true, value: await hit.promise };
  const promise = fn();
  seen.set(key, { at: now, promise });
  try { return { replayed: false, value: await promise }; }
  catch (err) { seen.delete(key); throw err; }   // a refused request may be sent again
}
const _reset = () => { locks.clear(); seen.clear(); };

module.exports = { withLock, idempotent, _reset };
