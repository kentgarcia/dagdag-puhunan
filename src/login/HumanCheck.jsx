// The tick box for the sign-in, registration and recovery forms.
//
// It is ALTCHA (altcha.org), served by our own API: no outside service. The
// visitor ticks one box; their own browser does a small calculation (a fraction
// of a second) and the form sends the result. There are no pictures to read.
// Big box, big print, readable by a screen reader, and it works by keyboard.
import React, { useEffect, useRef, useState } from "react";
import { humanCheck } from "./humanCheck.js";

const STRINGS = {
  "dp-en": {
    ariaLinkLabel: "ALTCHA", audioError: "The sound could not be played.", cancel: "Cancel", close: "Close",
    codeImageAlt: "Picture of the code to type", enterCode: "Type the code", enterCodeAria: "Type the code from the picture.",
    enterCodeFromImage: "Type the code you see in the picture.", footer: "", getAudioChallenge: "Play the code as sound",
    label: "I am not a robot", loading: "Please wait…", reload: "Get a new code", verify: "Check",
    verificationRequired: "Please tick the box first.", verified: "Done. Thank you.", verifying: "Checking… one moment.",
    waitAlert: "Checking… please wait.", error: "The check did not work. Tap the box to try again.",
    expired: "The check ran out of time. Tap the box again.",
  },
  "dp-fil": {
    ariaLinkLabel: "ALTCHA", audioError: "Hindi na-play ang tunog.", cancel: "Kanselahin", close: "Isara",
    codeImageAlt: "Larawan ng code na itatype", enterCode: "I-type ang code", enterCodeAria: "I-type ang code mula sa larawan.",
    enterCodeFromImage: "I-type ang code na nakikita sa larawan.", footer: "", getAudioChallenge: "I-play ang code bilang tunog",
    label: "Hindi ako robot", loading: "Sandali lang po…", reload: "Kumuha ng bagong code", verify: "I-check",
    verificationRequired: "Pakitik muna ang kahon.", verified: "Tapos na. Salamat po.", verifying: "Chine-check… sandali lang po.",
    waitAlert: "Chine-check… sandali lang po.", error: "Hindi gumana. I-tap ang kahon para subukan ulit.",
    expired: "Naubos ang oras. I-tap ulit ang kahon.",
  },
};

let loading = null;
function loadWidget() {
  if (!loading) loading = import("altcha").then(() => {
    const store = globalThis.$altcha && globalThis.$altcha.i18n;
    if (store && store.set) Object.entries(STRINGS).forEach(([k, v]) => store.set(k, v));
  });
  return loading;
}

export default function HumanCheck({ challengeUrl, lang = "en", testId = "human-check" }) {
  const ref = useRef(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState(humanCheck.state());

  useEffect(() => {
    let on = true;
    humanCheck.reset();                       // a new form starts unticked
    loadWidget().then(() => { if (on) setReady(true); }).catch(() => {});
    const off = humanCheck.subscribe(setState);
    return () => { on = false; off(); humanCheck.reset(); };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!ready || !el) return undefined;
    humanCheck.attach(el);
    const onState = (e) => {
      const d = e.detail || {};
      humanCheck.onState(d.state, d.payload);
      // A tick that ran out of time ticks itself again, so a form left open stays usable.
      if (d.state === "expired") setTimeout(() => { try { el.reset(); el.verify(); } catch {} }, 100);
    };
    el.addEventListener("statechange", onState);
    return () => { el.removeEventListener("statechange", onState); humanCheck.detach(el); };
  }, [ready]);

  return (
    <div className="lg-human" data-testid={testId} data-state={state}>
      {ready ? (
        <altcha-widget ref={ref} challenge={challengeUrl} type="checkbox" language={lang === "fil" ? "dp-fil" : "dp-en"}
          configuration={JSON.stringify({ hideFooter: true, hideLogo: true, humanInteractionSignature: false })} />
      ) : (
        <div className="lg-human-wait" role="status">{lang === "fil" ? "Sandali lang po…" : "Loading the check…"}</div>
      )}
    </div>
  );
}
