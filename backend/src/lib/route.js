"use strict";
/**
 * P2 · Lakad-Singil — the collection-round planner.
 *
 * Picks the loans to visit (overdue first, then those due within the next few
 * days), and orders the visits so the officer walks the shortest round it can
 * find: nearest-neighbour from the starting point, then 2-opt, which swaps the
 * order of any two legs while that makes the round shorter.
 *
 * Distances are straight lines between map pins (haversine), not roads, and the
 * pins of unconfirmed locations are marked as such. Loans with no pin are listed
 * separately, never silently left out.
 *
 * The same function runs in the browser (demo mode); tests keep them equal.
 */

const DAY = 86400000;
const OPEN = ["Active", "Released", "Overdue"];
const km = ([la1, lo1], [la2, lo2]) => {
  const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};
const dayNum = (iso) => Math.floor(Date.parse(String(iso).slice(0, 10) + "T00:00:00Z") / DAY);
const pathKm = (pts) => pts.slice(1).reduce((t, p, i) => t + km(pts[i], p), 0);

// Open path with a fixed first point: 2-opt reverses a middle stretch whenever
// that shortens the whole. Small inputs (a round is at most a few dozen stops).
function twoOpt(pts) {
  let best = pts.slice(), improved = true, guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 1; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const a = best[i - 1], b = best[i], c = best[k], d = best[k + 1];
        const before = km(a.xy, b.xy) + (d ? km(c.xy, d.xy) : 0);
        const after = km(a.xy, c.xy) + (d ? km(b.xy, d.xy) : 0);
        if (after + 1e-9 < before) { best = [...best.slice(0, i), ...best.slice(i, k + 1).reverse(), ...best.slice(k + 1)]; improved = true; }
      }
    }
  }
  return best;
}

/**
 * @param {object} o
 *   loans  [{ ref, name, barangay, contact, latitude, longitude, verified, status, dueDate, due, balance }]
 *   today  "YYYY-MM-DD"
 *   days   include loans due within this many days (0–30)
 *   includeOverdue
 *   max    most stops in one round (1–60)
 *   start  { label, latitude, longitude } or null (start at the most urgent stop)
 */
function planRoute(o) {
  const { loans = [], today, days = 7, includeOverdue = true, max = 25, start = null } = o;
  const t = dayNum(today);
  const picked = [];
  for (const l of loans) {
    if (!OPEN.includes(l.status) || !(Number(l.balance) > 0) || !l.dueDate) continue;
    const dueIn = dayNum(l.dueDate) - t;
    const overdueDays = l.status === "Overdue" ? Math.max(1, -dueIn) : dueIn < 0 ? -dueIn : 0;
    if (overdueDays > 0 ? !includeOverdue : dueIn > days) continue;
    picked.push({ ...l, overdueDays, dueIn,
      reason: overdueDays > 0 ? `Overdue ${overdueDays} day${overdueDays > 1 ? "s" : ""}` : dueIn === 0 ? "Due today" : `Due in ${dueIn} day${dueIn > 1 ? "s" : ""}` });
  }
  // Most urgent first: the cap drops the least urgent, never an overdue one in favour of a not-yet-due one.
  picked.sort((a, b) => b.overdueDays - a.overdueDays || a.dueIn - b.dueIn || String(a.ref).localeCompare(String(b.ref)));
  const placed = picked.filter((l) => Number.isFinite(Number(l.latitude)) && Number.isFinite(Number(l.longitude)) && l.latitude !== null && l.longitude !== null);
  const unplaced = picked.filter((l) => !placed.includes(l));
  const chosen = placed.slice(0, Math.max(1, Math.min(60, Number(max) || 25)));
  const left = placed.slice(chosen.length);
  if (!chosen.length) return { stops: [], unplaced, left, totalKm: 0, naiveKm: 0, byBarangay: [], start: start?.label || null, straightLine: true };

  const nodes = chosen.map((l) => ({ l, xy: [Number(l.latitude), Number(l.longitude)] }));
  const origin = start ? { l: null, xy: [Number(start.latitude), Number(start.longitude)] } : null;
  // Nearest neighbour from the start (or from the most urgent stop).
  const rest = nodes.slice();
  const seq = [origin || rest.shift()];
  while (rest.length) {
    const at = seq[seq.length - 1].xy;
    let bi = 0;
    for (let i = 1; i < rest.length; i++) if (km(at, rest[i].xy) < km(at, rest[bi].xy)) bi = i;
    seq.push(rest.splice(bi, 1)[0]);
  }
  // Also improve the urgency-order round and keep whichever is shorter, so the
  // plan is never longer than simply visiting in order of urgency.
  const bySeq = twoOpt(seq), byUrgency = twoOpt((origin ? [origin] : []).concat(nodes));
  const best = pathKm(bySeq.map((n) => n.xy)) <= pathKm(byUrgency.map((n) => n.xy)) ? bySeq : byUrgency;
  const pts = best.map((n) => n.xy);
  let cum = 0;
  const stops = best.filter((n) => n.l).map((n) => {
    const i = best.indexOf(n);
    const leg = i === 0 ? 0 : km(best[i - 1].xy, n.xy);
    cum += leg;
    return { ...n.l, legKm: +leg.toFixed(2), cumKm: +cum.toFixed(2) };
  }).map((s, i) => ({ ...s, order: i + 1 }));
  // The same stops visited in urgency order, for comparison: what planning saved.
  const naive = (origin ? [origin.xy] : []).concat(nodes.map((n) => n.xy));
  const byBarangay = [];
  for (const s of stops) {
    const last = byBarangay[byBarangay.length - 1];
    if (last && last.barangay === s.barangay) last.count++; else byBarangay.push({ barangay: s.barangay, count: 1 });
  }
  return { stops, unplaced, left, totalKm: +pathKm(pts).toFixed(2), naiveKm: +pathKm(naive).toFixed(2), byBarangay,
           start: start?.label || null, straightLine: true,
           totals: { stops: stops.length, overdue: stops.filter((s) => s.overdueDays > 0).length,
                     due: +stops.reduce((x, s) => x + Number(s.due || 0), 0).toFixed(2) } };
}

module.exports = { planRoute, km };
