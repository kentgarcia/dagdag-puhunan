"use strict";
// L1 · messages labelled by the language they are written in (written for this check; not
// taken from users — question text is never stored). "mixed" is Taglish: Filipino and English
// function words in about equal measure. Kausap answers "fil" and "mixed" in Filipino.
// [label, message, prevLang (the conversation so far, or null)]
module.exports = [
  // Filipino
  ["fil", "Ilan ang overdue?", null], ["fil", "Ilan ang overdue sa Landayan?", null], ["fil", "Magkano ang nakolekta noong nakaraang buwan?", null],
  ["fil", "Sino ang dapat kong unahing bisitahin?", null], ["fil", "Ano ang dapat kong gawin ngayon?", null], ["fil", "Bakit tumaas ang overdue?", null],
  ["fil", "Magkano ang utang ni Imelda Mendiola?", null], ["fil", "Sino ang due ngayong linggo?", null], ["fil", "Aling barangay ang pinakamaraming overdue?", null],
  ["fil", "Ilan ang application ngayong buwan?", null], ["fil", "Ano ang kailangan ng desisyon ko?", null], ["fil", "Ilan ang naghihintay ng verification?", null],
  ["fil", "Gawin ang collection report para sa Oktubre", null], ["fil", "Magplano ng collection round mula Narra", null], ["fil", "Ano ang nagbago ngayong buwan?", null],
  ["fil", "Ano ang repayment rate natin?", null], ["fil", "Ano ang collection rate?", null], ["fil", "Kumusta ka?", null], ["fil", "Magandang umaga po", null],
  ["fil", "Ilan po ang overdue sa Pacita 1?", null], ["fil", "Pakita mo nga ang mga overdue", null], ["fil", "may overdue ba sa Cuyab?", null],
  ["fil", "pano mag release ng loan", null], ["fil", "paano ba mag-apply ng loan dito", null], ["fil", "ano ang mga kailangan na papeles", null],
  ["fil", "sino na sunod na magbabayad?", null], ["fil", "sino ang susunod sa Narra", null], ["fil", "ilang loan ang nailabas ngayong taon", null],
  ["fil", "wala bang overdue sa Poblacion?", null], ["fil", "di ko maintindihan", null], ["fil", "mali yan", null], ["fil", "hindi tama ang bilang", null],
  ["fil", "pakigawa ng overdue report", null], ["fil", "salamat po", null], ["fil", "ano ba ang ibig sabihin ng repayment rate", null],
  ["fil", "bakit bumaba ang koleksyon", null], ["fil", "sino ang mga hindi pa nagbabayad", null], ["fil", "eh sa Narra naman?", null],
  ["fil", "kailan ang susunod na bayad ni Josefina Yabut", null], ["fil", "magkano lahat ng utang sa Landayan", null], ["fil", "ilan ang na-approve kahapon", null],
  ["fil", "pwede mo bang ipakita ang mga due bukas", null], ["fil", "sino ang uunahin ko", null], ["fil", "ano ang lagay ng mga loan sa Cuyab", null],
  ["fil", "ilan ang mga borrower na late", null], ["fil", "gaano karami ang nakolekta ngayong linggo", null], ["fil", "nasaan ang mga overdue", null],
  ["fil", "tingnan natin ang overdue sa Pacita 2", null], ["fil", "kamusta ang koleksyon natin", null], ["fil", "ano ang gagawin ko sa mga edit request", null],
  ["fil", "opo", "fil"], ["fil", "sige", "fil"], ["fil", "Bakit?", null], ["fil", "Bakit?", "fil"], ["fil", "eh sa Narra?", null], ["fil", "noong Oktubre naman", null],
  ["fil", "musta", null], ["fil", "wag mo nang isama ang Narra", null], ["fil", "ilan ang mga overdue na account po", null], ["fil", "ganito ba talaga kababa", null],
  // English
  ["en", "How many loans are overdue?", null], ["en", "How much did we collect last month?", null], ["en", "Who should I visit first?", null],
  ["en", "What should I do today?", null], ["en", "Why did overdue go up?", null], ["en", "How much does Imelda Mendiola owe?", null],
  ["en", "Who is due this week?", null], ["en", "Which barangay has the most overdue?", null], ["en", "How many applications this month?", null],
  ["en", "What needs my decision?", null], ["en", "Make the collection report for October", null], ["en", "Plan a collection round from Narra", null],
  ["en", "What changed this month?", null], ["en", "What is our repayment rate?", null], ["en", "What is the collection rate?", null], ["en", "Hello", null],
  ["en", "Good morning", null], ["en", "Show me the overdue loans in Cuyab", null], ["en", "how do I release a loan", null], ["en", "what documents does a new borrower need", null],
  ["en", "who pays next?", null], ["en", "how many loans were released this year", null], ["en", "is there anything overdue in Poblacion?", null],
  ["en", "I don't understand", null], ["en", "that's wrong", null], ["en", "thanks", "en"], ["en", "ok", "en"], ["en", "ok", null], ["en", "Why?", null],
  ["en", "Why?", "en"], ["en", "what about Narra?", null], ["en", "and last month?", null], ["en", "what does repayment rate mean", null],
  ["en", "why did collections drop", null], ["en", "who has not paid yet", null], ["en", "when is Josefina Yabut's next payment", null],
  ["en", "how much is owed in Landayan in total", null], ["en", "show the loans due tomorrow", null], ["en", "which business type repays best", null],
  ["en", "compare this month with last month", null], ["en", "give me the overdue report for this quarter", null], ["en", "what is pending verification", null],
  ["en", "list the borrowers with a high score", null], ["en", "how are collections doing this week", null], ["en", "help", null], ["en", "Narra", "en"],
  ["en", "Pending verification", null], ["en", "how about transport?", null], ["en", "can you open the approved applications", null], ["en", "hi", null],
  ["en", "thank you", null], ["en", "this is confusing", null],
  // Taglish
  ["mixed", "Ilan ang overdue this month?", null], ["mixed", "How many ang overdue sa Narra?", null], ["mixed", "Magkano ang collected last month?", null],
  ["mixed", "Who should I visit muna sa Cuyab?", null], ["mixed", "pa-check naman yung overdue for this week", null], ["mixed", "Ano ang status ng loan ni Imelda Mendiola?", null],
  ["mixed", "can you show me ang mga due bukas", null], ["mixed", "sino ang next to pay?", null], ["mixed", "ano na ang repayment rate natin as of today", null],
  ["mixed", "pakigawa ng report for October", null], ["mixed", "bakit up ang overdue this month", null], ["mixed", "What is the collection rate natin?", null],
  ["mixed", "ilan ang applications na pending?", null], ["mixed", "Ok lang ba if I plan the round from Narra?", null], ["mixed", "how much ang na-collect ngayong week", null],
  ["mixed", "may overdue ba in Pacita 1?", null],
];
