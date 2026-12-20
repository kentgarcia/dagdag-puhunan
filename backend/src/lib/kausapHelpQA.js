"use strict";
// T2 · how officers may ask for each help section of the system (25 Nov 2026).
// [help section id, question]. Used two ways: the words are added to that
// section when searching the help, and the questions teach the model what a
// "how / what / who" question looks like. The answer is always the system's
// own help text; nothing here is an answer. None of these is a held-out
// question (tests/kausap.helpeval.js); a test checks.
module.exports = [
  // requirements
  ["requirements", "ano ang mga requirements sa pag-loan"], ["requirements", "what papers should an applicant bring"], ["requirements", "kailangan ba ng barangay clearance"],
  ["requirements", "list of documents for a new borrower"], ["requirements", "anong ID ang kailangan"], ["requirements", "do they need a certificate of indigency"],
  ["requirements", "mga kailangang ipasa ng aplikante"], ["requirements", "checklist of requirements"],
  // poverty scorecard
  ["poverty", "ilang katanungan ang nasa poverty scorecard"], ["poverty", "what questions are in the scorecard"], ["poverty", "para saan ang poverty scorecard"],
  ["term:Poverty scorecard", "ano ang household questionnaire"], ["term:Poverty scorecard", "what is the poverty questionnaire"],
  // process
  ["process", "ano ang daloy ng application"], ["process", "steps from application to release"], ["process", "anong status ang dinadaanan ng application"],
  ["process", "what are the loan statuses"], ["process", "saan napupunta ang application pagkatapos ma-submit"], ["process", "how does an application become active"],
  ["process", "when does a loan become overdue"], ["process", "kailan nagiging closed ang loan"],
  // verification step
  ["step-verify", "sino ang nagche-check ng papeles"], ["step-verify", "who checks the requirements"], ["step-verify", "paano ang verification ng dokumento"],
  ["step-verify", "what happens during verification"], ["step-verify", "sino ang nagfo-forward sa CI"],
  // CI step
  ["step-ci", "sino ang nag-iinvestigate ng borrower"], ["step-ci", "who visits the borrower's home"], ["step-ci", "paano ginagawa ang CI"],
  ["step-ci", "what is checked in the field investigation"], ["step-ci", "does the CI decide the loan"],
  // approval step
  ["step-approve", "sino ang may final na desisyon sa loan"], ["step-approve", "who decides on applications"], ["step-approve", "paano ma-approve ang loan"],
  ["step-approve", "who has authority to approve or reject"], ["step-approve", "saan inaaprubahan ang application"],
  // release step
  ["step-release", "sino ang naglalabas ng pera"], ["step-release", "who disburses approved loans"], ["step-release", "paano nare-release ang loan"],
  ["step-release", "what happens at release"], ["step-release", "kailan nagkakaroon ng payment schedule"],
  // payment step
  ["step-pay", "paano itala ang hulog ng borrower"], ["step-pay", "who records collections"], ["step-pay", "saan nilalagay ang bayad"],
  ["step-pay", "how do I enter a payment"], ["step-pay", "pag-record ng koleksyon sa field"],
  // edit window / request
  ["edit-window", "paano baguhin ang naaprubahang aplikasyon"], ["edit-window", "how do I change a locked file"], ["edit-window", "gaano katagal bukas ang edit"],
  ["edit-window", "why can't I edit this application"], ["edit-window", "who approves edit requests"],
  ["term:Edit request", "ano ang edit request"], ["term:Edit request", "what is a request to edit"],
  // glossary terms
  ["term:CI (credit investigation)", "ano ang credit investigation"], ["term:CI (credit investigation)", "what does CI stand for"], ["term:CI (credit investigation)", "meaning of CI"],
  ["term:BI/CI checklist (MU-2)", "ano ang MU-2"], ["term:BI/CI checklist (MU-2)", "what is the background investigation checklist"], ["term:BI/CI checklist (MU-2)", "BI CI form"],
  ["term:Routing slip", "ano ba ang ibig sabihin ng routing slip"], ["term:Routing slip", "para saan ang routing slip"], ["term:Routing slip", "who signs the routing form"],
  ["term:Assisted application", "ano yung assisted na aplikasyon"], ["term:Assisted application", "application encoded for the borrower"], ["term:Assisted application", "thumbmark sa application"],
  ["term:Overdue", "ano ang ibig sabihin ng overdue"], ["term:Overdue", "when is a loan considered late"],
  ["term:Repayment rate", "ano ang repayment rate sa glossary"],
  // pages
  ["page:dashboard", "ano ang makikita sa dashboard"], ["page:dashboard", "what is on the home page"], ["page:dashboard", "para saan ang dashboard"],
  ["page:applications", "ano ang applications page"], ["page:applications", "where are all the applications listed"], ["page:applications", "saan makikita ang mga aplikasyon"],
  ["page:ci_reports", "ano ang CI reports page"], ["page:ci_reports", "where are the investigation reports"],
  ["page:borrowers", "ano ang borrowers page"], ["page:borrowers", "where is the list of borrowers"],
  ["page:collections", "ano ang collections page"], ["page:collections", "where do collectors record payments"], ["page:collections", "saan nagre-record ng bayad"],
  ["page:accounts", "ano ang loan accounts"], ["page:accounts", "where can I see each loan's balance"], ["page:accounts", "saan makikita ang balanse ng loan"],
  ["page:map", "ano ang borrower map"], ["page:map", "where can I see borrowers on a map"], ["page:map", "para saan ang mapa"],
  ["page:monitoring", "ano ang program monitoring"], ["page:monitoring", "where are the program charts"], ["page:monitoring", "saan makikita ang trend ng programa"],
  ["page:reports", "ano ang reports page"], ["page:reports", "where do I generate reports"], ["page:reports", "saan gumagawa ng ulat"],
  ["page:logs", "ano ang activity logs"], ["page:logs", "where can I see who changed what"], ["page:logs", "saan makikita ang history ng ginawa ng users"],
  ["page:settings", "ano ang user management"], ["page:settings", "where do I add a user"], ["page:settings", "saan nagre-reset ng password ng user"],
  ["page:ocr", "ano ang digitization"], ["page:ocr", "where do I scan a paper form"], ["page:ocr", "paano i-scan ang form"],
  ["page:verification", "ano ang verification page"], ["page:verification", "saan ang checklist ng requirements"],
  ["page:ci", "ano ang credit investigation page"], ["page:ci", "where do I fill in the CI report"],
  ["page:councilor_dashboard", "ano ang makikita ng konsehal"], ["page:councilor_dashboard", "councilor overview page"],
  // NAV1 (28 Nov): where things are, and everyday account tasks.
  ["menu", "how do I move around the system"], ["menu", "how do I use this system"], ["menu", "paano ko gagamitin ang system na ito"],
  ["menu", "where are the pages"],
  ["menu", "show me the menu"],
  ["menu", "paano mag-navigate sa system"],
  ["menu", "saan ang mga page"],
  ["menu", "anong mga page ang meron ako"],
  ["menu", "how do I get around"],
  ["menu", "nasaan ang menu"],
  ["signout", "how do I sign out"],
  ["signout", "paano mag-sign out"],
  ["signout", "paano lumabas sa account"],
  ["signout", "where is the logout button"],
  ["signout", "exit my account"],
  ["add-user", "how do I create an account for a coop officer"],
  ["add-user", "paano gumawa ng account ng staff"],
  ["add-user", "register a new staff member"],
  ["add-user", "saan magdadagdag ng user"],
  ["add-user", "new admin account"],
  ["edit-window", "where is the list of edit requests"], ["edit-window", "saan makikita ang edit request"], ["edit-window", "how do I send an edit request"], ["edit-window", "nasaan ang mga request na baguhin ang file"],
  ["attach", "how do I attach a file"],
  ["attach", "paano mag-upload ng dokumento"],
  ["attach", "saan ilalagay ang scan"],
  ["attach", "attach evidence to an investigation"],
  ["attach", "where do I put the signed CI report"],
  ["attach", "upload a scan of the requirements"],
  ["page:reports", "where are the reports"], ["page:reports", "open the reports page"], ["page:reports", "saan ang reports page"], ["page:reports", "where do I make or export a report"], ["page:reports", "reports menu"],
  ["page:reports", "paano buksan ang reports"],
  ["page:logs", "where is the audit trail"],
  ["page:logs", "paano buksan ang activity logs"],
  ["page:dashboard", "how do I open the dashboard"],
  ["page:dashboard", "saan ang dashboard"],
  ["page:collections", "paano buksan ang collections"],
  ["page:collections", "where is the to collect list"],
  ["page:settings", "where is the accounts page"],
  ["page:settings", "paano buksan ang user management"],
  ["page:map", "how do I open the map"],
  ["page:ocr", "saan ang ledger digitizer"],
  ["page:ocr", "how do I open the ledger digitizer"]
];
