"use strict";
// ADDR1 (28 Nov): the sample data keeps each address as one line
//   "126 Mabini St.[, Subdivision], Brgy. San Antonio, City of San Pedro, Laguna 4023"
// but the database builds the address from house_no, street and subdivision
// (a generated column), so those parts have to be stored separately. Returns
// { houseNo, street, subdivision } or null when the line is not in that shape or
// names a different barangay: nothing is guessed.

function splitSeedAddress(full, barangay) {
  const line = String(full || "").replace(/\s+/g, " ").trim();
  const brgy = String(barangay || "").trim();
  if (!line || !brgy) return null;
  const marker = `, Brgy. ${brgy},`;
  const at = line.indexOf(marker);
  if (at <= 0) return null;
  const parts = line.slice(0, at).split(",").map((s) => s.trim());
  if (parts.length > 2 || parts.some((p) => !p)) return null;
  const [first, subdivision = ""] = parts;
  const m = /^(\d[\w-]*)\s+(.+)$/.exec(first);
  return m ? { houseNo: m[1], street: m[2], subdivision } : { houseNo: "", street: first, subdivision };
}

// The columns a seeded record gets: its own parts when the file has them, else the split line.
function seedAddressParts(a = {}) {
  if (a.houseNo || a.street) return { house_no: a.houseNo || null, street: a.street || null, subdivision: a.subdivision || null };
  const p = splitSeedAddress(a.address, a.barangay);
  return p ? { house_no: p.houseNo || null, street: p.street || null, subdivision: p.subdivision || null }
           : { house_no: null, street: null, subdivision: a.subdivision || null };
}

// ADDR1 fill: which live rows (loan_applications by ref, borrowers by created_from) get their
// parts from the sample file. A row is changed only when it is the same sample record (same
// ref, name and barangay) and its house number and street are both empty; a subdivision is
// only added where none is set. Everything else is listed with the reason it was left alone.
const norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
function planAddressFill(rows, seedApps, refOf = (r) => r.ref) {
  const byRef = new Map(seedApps.map((a) => [a.ref, a]));
  const changes = [], skipped = [];
  for (const r of rows) {
    const s = byRef.get(refOf(r));
    if (!s) continue;                                   // not a sample record: never touched
    const label = `${refOf(r)} ${r.full_name}`;
    if (norm(r.full_name) !== norm(s.name)) { skipped.push(`${label}: the name differs from the sample record (${s.name})`); continue; }
    if (norm(r.barangay) !== norm(s.barangay)) { skipped.push(`${label}: the barangay differs from the sample record`); continue; }
    if ((r.house_no || "").trim() || (r.street || "").trim()) continue;   // already has its own: left as is
    const p = seedAddressParts(s);
    if (!p.street) { skipped.push(`${label}: the sample address line cannot be split safely (${s.address})`); continue; }
    const set = { house_no: p.house_no, street: p.street };
    if (p.subdivision && !(r.subdivision || "").trim()) set.subdivision = p.subdivision;
    changes.push({ id: r.id, label, before: r.address || "", after: s.address, set });
  }
  return { changes, skipped };
}

module.exports = { splitSeedAddress, seedAddressParts, planAddressFill };
