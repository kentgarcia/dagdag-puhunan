"use strict";
// T2 held-out help questions (written 25 Nov 2026 before the help wordings in
// src/lib/kausapHelpQA.js, and kept out of them; a test checks). Each lists the
// help sections that count as a right answer.
module.exports = [
  ["what documents does a new client need", ["requirements"]], ["who releases the money", ["step-release"]], ["sino ang nagre-release ng loan", ["step-release"]],
  ["who does the credit investigation", ["step-ci", "term:CI (credit investigation)"]], ["paano i-verify ang application", ["step-verify", "page:verification"]],
  ["what is an edit request", ["term:Edit request", "edit-window"]], ["how long does an approved edit request stay open", ["edit-window"]],
  ["ano ang routing slip", ["term:Routing slip"]], ["what does assisted application mean", ["term:Assisted application"]],
  ["what is the poverty scorecard for", ["poverty", "term:Poverty scorecard"]], ["who can reject an application", ["step-approve"]],
  ["what are the stages of an application", ["process"]], ["where do I record a payment", ["step-pay", "page:collections"]],
  ["what does the borrower map page show", ["page:map"]], ["ano-ano ang dapat dalhin ng bagong borrower", ["requirements"]],
  // 25 more
  ["anong papeles ang hinihingi sa nag-aapply", ["requirements"]], ["is a voter's certificate required", ["requirements"]],
  ["sino ang nag-aapruba ng pautang", ["step-approve"]], ["after CI, what happens", ["step-approve", "process"]],
  ["paano malalaman kung saan na ang application", ["process", "page:applications"]], ["who handles the house visit", ["step-ci", "term:CI (credit investigation)"]],
  ["ano ang ginagawa sa credit investigation", ["step-ci", "term:CI (credit investigation)"]], ["what is in the BI/CI checklist", ["term:BI/CI checklist (MU-2)"]],
  ["paano kung may mali sa approved na file", ["edit-window", "term:Edit request"]], ["can I still edit an approved application", ["edit-window", "term:Edit request"]],
  ["ilang oras bukas ang file kapag na-approve ang edit request", ["edit-window"]], ["sino ang nagre-record ng bayad", ["step-pay"]],
  ["kailan nagiging overdue ang loan", ["term:Overdue", "process"]], ["what does Program Monitoring show", ["page:monitoring"]],
  ["what can I see in Activity Logs", ["page:logs"]], ["para saan ang Reports page", ["page:reports"]],
  ["what is the Loan Accounts page", ["page:accounts"]], ["ano ang laman ng dashboard", ["page:dashboard"]],
  ["sino ang pumipirma sa routing slip", ["term:Routing slip"]], ["what happens once the loan is released", ["step-release", "process"]],
  ["ilan ang tanong sa poverty scorecard", ["poverty", "term:Poverty scorecard"]], ["who verifies documents", ["step-verify"]],
  ["ano ang mangyayari kung hindi nakabayad", ["term:Overdue", "process"]], ["where do I manage user accounts", ["page:settings"]],
  ["paano mag-encode para sa borrower na walang cellphone", ["term:Assisted application"]],
];
