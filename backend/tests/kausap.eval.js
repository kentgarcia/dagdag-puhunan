"use strict";
// Held-out evaluation set for Kausap's question classifier: none of these
// sentences is in the training examples. Used by tests/kausap.test.js and
// printed as the ISO 25010 functional-correctness figure.
module.exports = [
  ["overdue_count", "Ilan ang overdue sa Landayan?"], ["overdue_count", "how many are late in paying"], ["overdue_count", "may mga overdue ba ngayon"],
  ["overdue_count", "show overdue accounts"], ["overdue_count", "overdue sa food"], ["overdue_count", "count of past due loans"],
  ["collected", "How much did we collect last month?"], ["collected", "magkano ang nakolekta ngayong buwan"], ["collected", "collections in October"],
  ["collected", "total payments this year"], ["collected", "magkano ang koleksyon sa Narra"],
  ["disbursed", "magkano ang na-release ngayong taon"], ["disbursed", "how many loans did we release in September"], ["disbursed", "total amount disbursed this quarter"], ["disbursed", "average na loan"],
  ["repayment_rate", "What is the repayment rate in Food & Beverage?"], ["repayment_rate", "repayment rate ngayon"], ["repayment_rate", "how good is repayment in Pacita 1"],
  ["collection_rate", "what is the collection rate this month"], ["collection_rate", "ilang porsyento ng due ang nakolekta"],
  ["applications", "how many applications did we get this month"], ["applications", "ilang aplikante noong Oktubre"], ["applications", "applications received last month"],
  ["needs_decision", "ano ang naghihintay sa aking desisyon"], ["needs_decision", "which ones need approval"], ["needs_decision", "pending for my approval"],
  ["pending_verification", "which applications are still for verification"], ["pending_verification", "ilan ang pending verification"],
  ["compare", "compare this month with last month"], ["compare", "ano ang nagbago ngayong buwan"], ["compare", "better or worse than last month?"],
  ["worst_barangay", "saang barangay pinakamaraming overdue"], ["worst_barangay", "which barangay is worst in paying"], ["worst_barangay", "barangay with the most late payers"],
  ["sector", "which type of business pays the best"], ["sector", "anong negosyo ang may pinakamaraming overdue"], ["sector", "repayment per business category"],
  ["visit_first", "who should I visit first?"], ["visit_first", "sino ang uunahin kong bisitahin"], ["visit_first", "who is at risk of not paying"],
  ["plan_route", "plan a collection round from Narra"], ["plan_route", "gawan mo ako ng ruta para bukas"], ["plan_route", "collection route for tomorrow"],
  ["make_report", "Make the collection report for October"], ["make_report", "gumawa ng overdue report"], ["make_report", "generate the portfolio report this year"], ["make_report", "print report for the council"],
  ["borrower", "Magkano ang utang ni Imelda Mendiola?"], ["borrower", "status of Efren Mendiola's loan"], ["borrower", "kailan magbabayad si Josefina Yabut"],
  ["due_soon", "sino ang due bukas"], ["due_soon", "who has payments due this week"], ["due_soon", "due today"],
  ["define", "what does repayment rate mean"], ["define", "ano ang outstanding principal"], ["define", "how do you compute the collection rate"],
  ["why", "bakit tumaas ang overdue ngayong buwan"], ["why", "why did our collections go down"], ["why", "ano ang dahilan ng pagbaba ng repayment"], ["why", "what explains the drop in releases"],
  ["todo", "ano ang uunahin ko ngayon"], ["todo", "what do i need to do today"], ["todo", "ano ang kailangan kong asikasuhin ngayong araw"], ["todo", "give me my priorities"],
  ["overdue_count", "ilan ang overdeu sa Landyan"], ["collected", "how much did we colect last month"], ["repayment_rate", "repayment rate sa Pacitta 1"], ["borrower", "magkano ang utang ni Imelda Mendiolla"],
  ["greet", "hi"], ["greet", "magandang gabi po"], ["help", "ano ang pwede kong itanong"], ["help", "how do i use this"],
];
// Follow-ups (K3): [first question, follow-up, expected question type, expected detail]
module.exports.FOLLOWUPS = [
  ["Ilan ang overdue?", "eh sa Narra?", "overdue_count", { barangay: "Narra" }],
  ["How much did we collect last month?", "sa Landayan naman", "collected", { barangay: "Landayan", period: "lastMonth" }],
  ["Ilan ang overdue sa Narra?", "how about Landayan?", "overdue_count", { barangay: "Landayan" }],
  ["What is our repayment rate?", "last month naman?", "repayment_rate", { period: "lastMonth" }],
  ["magkano ang nakolekta ngayong buwan", "para sa transport", "collected", { category: "Transport Services" }],
  ["Ilan ang overdue sa Landayan?", "bakit?", "why", { barangay: "Landayan" }],
  ["How much did we release this year?", "eh noong Oktubre?", "disbursed", { month: "2026-10" }],
  ["Ilan ang overdue?", "who should I visit first?", "visit_first", {}],
];
