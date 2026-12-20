"use strict";
// Second held-out set (T3, written 25 Nov 2026 BEFORE the larger training bank,
// and never added to it; a test checks that none of these is in the training).
// Written by the developer's assistant, so it shares its phrasing habits; the
// questions written by real people (people sheet) are the stronger check.
// [question type, question, expected details (optional)]
module.exports = [
  // overdue_count
  ["overdue_count", "Ilan na po ang hindi nakakabayad sa tamang araw?"], ["overdue_count", "how many borrowers are behind on payments", {}],
  ["overdue_count", "may atraso ba sa Riverside?", { barangay: "Riverside" }], ["overdue_count", "count the delinquent loans in San Antonio", { barangay: "San Antonio" }],
  ["overdue_count", "lagpas na sa due date, ilan?"], ["overdue_count", "total past due amount right now"],
  ["overdue_count", "ilang loan ang delayed ngayon sa Magsaysay", { barangay: "Magsaysay" }], ["overdue_count", "overdue po sa sari-sari stores"],
  ["overdue_count", "any late payers in Rosario?", { barangay: "Rosario" }],
  // collected
  ["collected", "magkano na ang pumasok na bayad ngayong buwan"], ["collected", "how much money did borrowers pay us in September", { month: "2026-09" }],
  ["collected", "kabuuang nakolektang bayad noong Agosto", { month: "2026-08" }], ["collected", "total repayments received this quarter"],
  ["collected", "magkano ang naibayad sa Cuyab", { barangay: "Cuyab" }], ["collected", "payments collected from transport borrowers"],
  ["collected", "how much did we get from collections last month"], ["collected", "magkano ang koleksyon natin ngayong taon"],
  ["collected", "collections so far this month po"],
  // disbursed
  ["disbursed", "ilang pautang ang nailabas noong Oktubre", { month: "2026-10" }], ["disbursed", "how much money was lent out this year"],
  ["disbursed", "total loans given in Landayan", { barangay: "Landayan" }], ["disbursed", "magkano ang naipautang ngayong quarter"],
  ["disbursed", "what is the average amount we release per borrower"], ["disbursed", "releases last month"],
  ["disbursed", "ilang borrower ang nabigyan ng loan ngayong buwan"], ["disbursed", "amount disbursed to food businesses"],
  ["disbursed", "how many loans were released in July", { month: "2026-07" }],
  // repayment_rate
  ["repayment_rate", "gaano kataas ang repayment rate natin"], ["repayment_rate", "what percent of what's due has been paid overall"],
  ["repayment_rate", "repayment rate ng Pacita 2", { barangay: "Pacita 2" }], ["repayment_rate", "how is the repayment in Estrella", { barangay: "Estrella" }],
  ["repayment_rate", "maayos ba ang bayaran ng mga borrower"], ["repayment_rate", "repayment rate as of last month"],
  ["repayment_rate", "porsyento ng nabayaran sa agri borrowers"], ["repayment_rate", "is our repayment rate going up or down"],
  ["repayment_rate", "repayment performance overall"],
  // collection_rate
  ["collection_rate", "ilang porsyento ng dapat bayaran ngayong buwan ang nabayaran"], ["collection_rate", "collection rate for October", { month: "2026-10" }],
  ["collection_rate", "nakolekta versus due this quarter"], ["collection_rate", "what share of the amount due did we actually collect"],
  ["collection_rate", "collection efficiency sa Narra", { barangay: "Narra" }], ["collection_rate", "rate ng koleksyon ngayong buwan"],
  ["collection_rate", "collected over due last month"], ["collection_rate", "how efficient were collections this year"],
  // applications
  ["applications", "ilan ang bagong nag-apply ngayong buwan"], ["applications", "number of loan applications in October", { month: "2026-10" }],
  ["applications", "may bagong aplikasyon ba sa Bagong Silang", { barangay: "Bagong Silang" }], ["applications", "how many people applied this year"],
  ["applications", "applications filed last month"], ["applications", "ilang aplikante ang galing sa tricycle"],
  ["applications", "count of new applicants this quarter"], ["applications", "ilan ang nag-file ng loan noong Setyembre", { month: "2026-09" }],
  // needs_decision
  ["needs_decision", "may naghihintay bang aprubahan ko"], ["needs_decision", "which loans are waiting for my approval"],
  ["needs_decision", "ilan ang for decision na"], ["needs_decision", "pending sa akin para i-approve"],
  ["needs_decision", "list applications awaiting final decision"], ["needs_decision", "anong mga application ang kailangan ng desisyon ko ngayon"],
  ["needs_decision", "waiting for approval by the admin"], ["needs_decision", "ready for approval"],
  // pending_verification
  ["pending_verification", "ilan ang hindi pa nache-check ang papeles"], ["pending_verification", "applications that still need document checking"],
  ["pending_verification", "sino pa ang kulang ang requirements"], ["pending_verification", "pending verification sa Laram", { barangay: "Laram" }],
  ["pending_verification", "ilan ang naka-pending pa"], ["pending_verification", "unverified applications"],
  ["pending_verification", "for checking of documents"], ["pending_verification", "ano ang mga pending na hindi pa na-verify"],
  // compare
  ["compare", "kumusta tayo ngayong buwan kumpara noong nakaraan"], ["compare", "how does this month compare to last month"],
  ["compare", "mas marami ba ang nakolekta ngayon kaysa noong isang buwan"], ["compare", "month on month comparison"],
  ["compare", "what is different from last month"], ["compare", "ikumpara ang Oktubre at Nobyembre"],
  ["compare", "progress this month versus previous"], ["compare", "ano ang pagbabago mula noong nakaraang buwan"],
  // worst_barangay
  ["worst_barangay", "saang barangay pinakamataas ang overdue"], ["worst_barangay", "which barangays have the worst repayment"],
  ["worst_barangay", "barangay na may pinakamaraming delayed"], ["worst_barangay", "rank barangays by overdue"],
  ["worst_barangay", "aling lugar ang pinakamaraming atraso"], ["worst_barangay", "top 3 barangays with late payers"],
  ["worst_barangay", "where are most overdue borrowers located"], ["worst_barangay", "barangay na problema sa bayad"],
  // sector
  ["sector", "aling uri ng negosyo ang pinakamaayos magbayad"], ["sector", "compare repayment across business types"],
  ["sector", "which industry has the highest overdue"], ["sector", "repayment ng sari-sari kumpara sa transport"],
  ["sector", "best paying business category"], ["sector", "anong klase ng negosyo ang madalas ma-late"],
  ["sector", "sector with lowest repayment rate"], ["sector", "performance per type ng negosyo"],
  // visit_first
  ["visit_first", "sino ang malamang hindi makabayad"], ["visit_first", "who needs a visit before they miss a payment"],
  ["visit_first", "sino ang dapat puntahan ngayong linggo"], ["visit_first", "high risk na borrowers sa Narra", { barangay: "Narra" }],
  ["visit_first", "who is most at risk right now"], ["visit_first", "listahan ng delikadong borrower"],
  ["visit_first", "early warning sa Landayan", { barangay: "Landayan" }], ["visit_first", "which borrowers should I prioritize for follow up"],
  // plan_route
  ["plan_route", "gawan mo ako ng ruta para sa koleksyon bukas"], ["plan_route", "plan my collection trip starting at Cuyab", { barangay: "Cuyab" }],
  ["plan_route", "anong ruta ang pinakamaikli para sa mga babayaran"], ["plan_route", "map out today's collection visits"],
  ["plan_route", "ayusin ang daan ng kolektor"], ["plan_route", "route for visiting overdue borrowers"],
  ["plan_route", "collection round mula San Vicente", { barangay: "San Vicente" }], ["plan_route", "plan the field visits for this week"],
  // make_report
  ["make_report", "pakigawa ng disbursement report para Oktubre", { month: "2026-10" }], ["make_report", "prepare the overdue accounts report"],
  ["make_report", "generate a report on collections this quarter"], ["make_report", "kailangan ko ng portfolio report"],
  ["make_report", "print the sector performance report"], ["make_report", "gawa ka ng barangay report"],
  ["make_report", "export the application status report"], ["make_report", "report para sa city council meeting"],
  // borrower
  ["borrower", "magkano pa ang balanse ni Josefina Yabut", { name: "Josefina A. Yabut" }], ["borrower", "what is Efren Mendiola's remaining balance", { name: "Efren E. Mendiola" }],
  ["borrower", "status ni Imelda Mendiola", { name: "Imelda V. Mendiola" }], ["borrower", "late na ba si Josefina Yabut", { name: "Josefina A. Yabut" }],
  ["borrower", "show me the loan of Imelda Mendiola", { name: "Imelda V. Mendiola" }], ["borrower", "magkano ang hulog ni Efren Mendiola", { name: "Efren E. Mendiola" }],
  ["borrower", "nakabayad na ba si Imelda Mendiola", { name: "Imelda V. Mendiola" }], ["borrower", "loan details for Josefina Yabut", { name: "Josefina A. Yabut" }],
  // due_soon
  ["due_soon", "sino ang may bayarin ngayong araw"], ["due_soon", "which instalments fall due this week"],
  ["due_soon", "mga dapat magbayad bukas"], ["due_soon", "payments expected in the next 7 days"],
  ["due_soon", "due ngayong linggo sa Narra", { barangay: "Narra" }], ["due_soon", "who has a due date tomorrow"],
  ["due_soon", "listahan ng babayaran ngayong linggo"], ["due_soon", "upcoming instalments"],
  // define
  ["define", "ano ba ang ibig sabihin ng collection rate"], ["define", "explain outstanding principal"],
  ["define", "what counts as an overdue account"], ["define", "paano kinukuha ang average loan"],
  ["define", "definition of total disbursed"], ["define", "ano ang repayment rate at paano kinukuwenta"],
  ["define", "how do you compute the amount due"], ["define", "meaning of overdue amount"],
  // why
  ["why", "bakit tumaas ang bilang ng overdue"], ["why", "why did collections go up"],
  ["why", "ano ang dahilan ng pagbaba ng releases"], ["why", "explain why the repayment rate dropped"],
  ["why", "bakit kaunti ang nakolekta ngayong buwan"], ["why", "what caused more late payments"],
  ["why", "saan nanggaling ang pagtaas ng overdue"], ["why", "why are we collecting less"],
  // todo
  ["todo", "ano ang uunahin ko ngayong umaga"], ["todo", "what should I work on first today"],
  ["todo", "anong mga gawain ko ngayon"], ["todo", "show my to do for today"],
  ["todo", "ano ang mga naka-pending sa akin ngayong araw"], ["todo", "what needs my attention right now"],
  ["todo", "daily tasks"], ["todo", "ano ang trabaho natin ngayon"],
  // howto
  ["howto", "ano-ano ang kailangang dokumento para mag-loan"], ["howto", "how does a loan application move from start to release"],
  ["howto", "sino ang gumagawa ng credit investigation"], ["howto", "paano ko mababago ang naka-lock na application"],
  ["howto", "what is the routing slip used for"], ["howto", "paano mag-record ng bayad"],
  ["howto", "who can approve a loan"], ["howto", "ano ang assisted application"],
  ["howto", "what is the BI/CI checklist"],
  // greet / help
  ["greet", "hello po"], ["greet", "good morning kausap"], ["greet", "musta"], ["greet", "hi there"],
  ["help", "ano ang kaya mong sagutin"], ["help", "what kinds of questions can you answer"], ["help", "paano ka makakatulong"], ["help", "tulungan mo ako"],
];

// R3: "who pays next / when is the next payment", written before the new training examples.
module.exports.NEXT = [
  ["due_soon", "Sino na sunod na magbabayad?", { next: true }], ["due_soon", "sino ang susunod na magbabayad", { next: true }],
  ["due_soon", "who pays next", { next: true }], ["due_soon", "sino ang kasunod na due", { next: true }],
  ["due_soon", "next na magbabayad sa Narra", { next: true, barangay: "Narra" }], ["due_soon", "who is the next borrower due", { next: true }],
  ["due_soon", "kailan ang susunod na bayad", { next: true }], ["due_soon", "sino ang pinakamalapit na due", { next: true }],
  ["due_soon", "susunod na hulog sino", { next: true }], ["due_soon", "next payment due", { next: true }],
  ["due_soon", "sino ang sunod sa listahan ng babayaran", { next: true }], ["due_soon", "who comes next for collection", { next: true }],
  ["borrower", "kailan ang susunod na bayad ni Imelda Mendiola", { name: "Imelda V. Mendiola" }],
  ["borrower", "when is Efren Mendiola's next payment", { name: "Efren E. Mendiola" }],
  ["borrower", "sunod na hulog ni Josefina Yabut", { name: "Josefina A. Yabut" }],
];
