// Pictures for the borrower dashboard's panels. Nothing in here is logic.
//
// A slot that is null stays blank and the panel keeps its shape, so nothing jumps when the art
// arrives. Files live in ./art/ and are imported below (Vite fingerprints them).
//
//   program   the illustration in the corner of the Program Overview panel (the shop-and-arrow
//             picture, art/program-overview.webp). A transparent WebP/PNG, about 1000 px wide.
//             Alt text is "" because it is decoration.
//   noApp     the shop-and-clipboard picture on the "You don't have a loan application yet" card
//             (art/no-application.webp). A transparent WebP/PNG, about 1100 px wide.
import programArt from "./art/program-overview.webp";
import noAppArt from "./art/no-application.webp";

export const PANEL_ART = {
  program: programArt,
  noApp: noAppArt,
};
