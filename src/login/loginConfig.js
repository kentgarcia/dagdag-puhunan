// Content and art for the sign-in page. Nothing in here is logic.
//
// ART — every picture on the page is a slot. A slot that is null stays blank
// (the layout keeps its space so nothing jumps when art arrives). Files live in
// ./art/ and are imported below, so Vite fingerprints them and serves them from
// wherever the app is hosted. To fill a slot, drop the file in ./art/, import it,
// and set it here.
//
//   background  full-page photo of San Pedro (City Hall). It sits under a pale wash
//               in light mode and a dark one in dark mode, so the text stays readable.
//   waves       transparent PNG/WebP laid over the photo: the green hills along the foot
//               of the page, with the city skyline at the bottom right. 16:9, ≥ 1920 px wide.
//   crest       the city seal, left of the "CITY OF SAN PEDRO LAGUNA" lockup (square, ≥ 160 px)
//   hero        City Hall (or similar) picture, bottom-left of the brand panel
//   mascot      the mascot, bottom-right of the brand panel, overlapping the hero
//   alt text for each is below; keep it short, or "" if the picture is purely decorative.
//
// While neither background nor waves is set the page falls back to the plain two-panel look.
import cityHallPhoto from "./art/san-pedro-city-hall.jpg";
import wavesOverlay from "./art/waves-overlay.webp";
import citySeal from "./art/san-pedro-seal.webp";

export const LOGIN_ART = {
  background: cityHallPhoto,
  waves:      wavesOverlay,
  crest:  citySeal,
  hero:   null,
  mascot: null,
};

export const LOGIN_ART_ALT = {
  crest:  "Seal of the City of San Pedro, Laguna",
  hero:   "",
  mascot: "",
};

// COPY — the words on the brand panel.
export const LOGIN_COPY = {
  cityLines:   ["CITY OF", "SAN PEDRO", "LAGUNA"],
  headlineA:   "Dagdag Puhunan",
  headlineB:   "Zero Interest",
  subtitle:    "for Micro, Small and Medium Enterprises (MSMEs)",
  tagline:     "Grow your business. Build a better San Pedro.",
  taglineEm:   "Build a better San Pedro.",   // the part that carries the yellow underline
  // Each pill is two lines, as in the design; icon is "sprout", "handshake" or "growth".
  pills: [
    { icon: "sprout",    lines: ["Zero", "Interest Rate"] },
    { icon: "handshake", lines: ["Support for", "Local MSMEs"] },
    { icon: "growth",    lines: ["A Stronger", "San Pedro"] },
  ],
};
