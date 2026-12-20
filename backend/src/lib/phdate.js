"use strict";
// Item 5 (24 Nov): the programme runs on Philippine time (UTC+8, no daylight
// saving). toISOString() alone is UTC, so before 8:00 AM it named yesterday:
// a payment recorded at 7:00 AM "today" was refused as a future date.
const PH_OFFSET_MS = 8 * 3600000;
const phToday = (d = new Date()) => new Date(d.getTime() + PH_OFFSET_MS).toISOString().slice(0, 10);
module.exports = { phToday, PH_OFFSET_MS };
