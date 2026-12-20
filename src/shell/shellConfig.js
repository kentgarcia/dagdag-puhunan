// Pictures for the signed-in app's chrome. A slot set to null is left empty: the sidebar then shows its
// plain green panel (see .sb in sidebar.css), so a missing picture never leaves it unreadable.
import sidebarBg from "./art/sidebar-bg.webp";
import citySeal from "../login/art/san-pedro-seal.webp";
import pageHero from "./art/page-hero.webp";

export const SHELL_ART = {
  logo: citySeal,       // the City of San Pedro seal, at the top of the left menu (square, ≥ 120 px); null leaves it out
  hero: pageHero,       // wide City Hall picture behind the top bar on pages that use <PageHero> (transparent; ~6.5:1); null leaves the band plain
  sidebar: sidebarBg,   // tall picture behind the left menu; the dark top part sits under the menu, the church at the foot
  // Round picture on the account card at the foot of the menu, by role (e.g. msme_borrower: a shop front), or one for everybody (default).
  // Left empty, the card shows a plain person icon on a mint disc.
  avatars: {
    default: null,
    // msme_borrower: null,
  },
};
