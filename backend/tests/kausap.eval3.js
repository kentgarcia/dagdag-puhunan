"use strict";
// Held-out questions for the question types added in R2 slice 2 (terms, aging, promises, comaker, credit_history, insights):
// none is in the training bank. tests/kausap.new.test.js reads the classifier's accuracy on them. [type, question].
module.exports = [
  ["terms", "bakit zero ang interes ng dagdag puhunan"], ["terms", "ano ang parusa kapag late magbayad"], ["terms", "do we charge any interest on the loans"],
  ["terms", "paano ipaliwanag sa borrower na walang collateral"], ["terms", "how much is the late fee per week"], ["terms", "may kolateral bang hinihingi"],
  ["terms", "explain the penalty rule"], ["terms", "ano ang binabayaran ng borrower bukod sa inutang"],
  ["aging", "gaano katagal na ang mga overdue na loan"], ["aging", "how many loans are over 30 days past due"], ["aging", "overdue accounts grouped by days late"],
  ["aging", "ilan ang lampas na ng 90 araw"], ["aging", "which overdue loans are the oldest"], ["aging", "hatiin ang overdue ayon sa tagal"],
  ["aging", "how many are in the for review stage"], ["aging", "gaano na katagal ang pinakamatagal na late"],
  ["promises", "sino ang nangako na magbabayad ngayong araw"], ["promises", "which borrowers did not keep their promise"], ["promises", "listahan ng mga sirang pangako"],
  ["promises", "who is expected to pay today after a promise"], ["promises", "anong mga account ang kailangang tawagan ulit"], ["promises", "overdue borrowers who made a promise to pay"],
  ["promises", "sino ang hindi tumupad sa sinabi nilang bayad"], ["promises", "how many promises to pay are still open"],
  ["comaker", "sino ang nagpapatunay para kay Imelda Mendiola"], ["comaker", "who is the co-maker for Efren Mendiola"], ["comaker", "may kasamang magpapatunay ba si Josefina Yabut"],
  ["comaker", "which co-makers have their own overdue loan"], ["comaker", "mga co-maker na nahuhuli rin sa bayad"], ["comaker", "who vouched for Imelda Mendiola's application"],
  ["comaker", "show me the trusted contact of Efren Mendiola"], ["comaker", "sino ang sinasabing kakilala ni Josefina Yabut"],
  ["credit_history", "nagbayad ba nang maayos noon si Imelda Mendiola"], ["credit_history", "what is the payment record of Efren Mendiola"], ["credit_history", "may utang na ba dati si Josefina Yabut"],
  ["credit_history", "has Imelda Mendiola ever been late before"], ["credit_history", "ilang loan na ang nakuha ni Efren Mendiola"], ["credit_history", "how did Josefina Yabut pay her earlier loan"],
  ["credit_history", "ano ang kasaysayan ng pagbabayad ni Imelda Mendiola"], ["credit_history", "is Efren Mendiola a good payer"],
  ["insights", "ano ang mga napansin mo sa programa ngayong buwan"], ["insights", "what are the main points I should know this month"], ["insights", "may babala ba sa mga numero"],
  ["insights", "give me a quick read on how the programme is doing"], ["insights", "ano ang mahalagang nagbago sa portfolio"], ["insights", "any early warning signs in the portfolio"],
  ["insights", "ano ang masasabi mo sa takbo ng programa"], ["insights", "what should the LGU Admin look at first this month"],
];

// A second set, written after the training questions were final and never used to adjust them: the honest figure for these question types.
module.exports.NEXT = [
  ["terms", "ano ang nangyayari kung hindi makabayad sa takdang oras"], ["terms", "is the loan really interest free"], ["terms", "why does the programme not take collateral"],
  ["aging", "show the overdue loans by how many days late"], ["aging", "alin ang pinakamatagal nang hindi nagbabayad na loan"], ["aging", "how many overdue loans are past 30 days"],
  ["promises", "who gave a promise to pay and has not kept it"], ["promises", "sino ang sasagot ng bayad ngayon ayon sa pangako"], ["promises", "which overdue accounts need another call"],
  ["comaker", "sino ang nag-vouch kay Efren Mendiola"], ["comaker", "who is Josefina Yabut's co-maker"], ["comaker", "list the co-makers who are behind on payments"],
  ["credit_history", "dati na bang nangutang si Josefina Yabut"], ["credit_history", "does Efren Mendiola usually pay on time"], ["credit_history", "how many loans did Imelda Mendiola have before this one"],
  ["insights", "ano ang dapat kong malaman tungkol sa programa ngayong buwan"], ["insights", "anything the admin should worry about this month"], ["insights", "mga bagay na dapat bantayan sa portfolio"],
];
