#!/usr/bin/env python3
"""
Builds Kausap's training bank (T1) → src/lib/kausapBank.js and data/kausap-train.json.

Each question type has questions written by hand (source "hand"), in Filipino,
Taglish and English. A seeded pattern step then adds variants (source
"pattern"): courtesy words ("po", "pakisabi", "can you tell me") and details in
the place-holder form the assistant reads them in (<brgy>, <cat>, <period>,
<month>, <name>). Details are place-holders because the assistant replaces real
barangay, business-type, month and borrower names with them before the model
sees a question, so the model learns the question, not the place.

None of the held-out questions (tests/kausap.eval.js, tests/kausap.eval2.js) is
in the bank; the build stops if one is.
"""
import json, random, re, subprocess, sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
random.seed(25)

HAND = {
 "greet": ["hello", "hi kausap", "kumusta", "magandang umaga", "good afternoon", "hey there", "magandang hapon po", "good evening", "hi po", "hello kausap",
   "kamusta ka", "magandang tanghali", "yo", "good day", "hey kausap", "magandang araw po", "hi again", "hello ulit", "uy kausap", "morning"],
 "help": ["ano ang kaya mong gawin", "what can you do", "paano ka gamitin", "help", "tulong", "what can i ask you", "anong pwede kong itanong sayo", "how do i use kausap",
   "ano ang mga tanong na alam mo", "what are you for", "paano kita magagamit", "pakitulungan ako", "i need help", "what questions do you understand", "ano ang silbi mo",
   "can you help me", "ano ang alam mo", "show me examples of questions", "mga halimbawa ng tanong", "saan ka magaling", "tulungan mo ako dito", "how does kausap work"],
 "overdue_count": ["ilan ang overdue", "how many loans are overdue", "ilan ang late magbayad sa <brgy>", "overdue accounts in <brgy>", "sino ang hindi nakabayad",
   "list of overdue borrowers", "may overdue ba sa <cat>", "how much is past due", "magkano ang overdue", "delinquent accounts", "ilang borrower ang lampas sa due date",
   "overdue amount <brgy>", "ilan ang may atraso", "number of late accounts", "mga hindi nakapagbayad sa oras", "past due loans", "ilan ang delayed ang bayad",
   "how many missed their instalment", "sino ang late sa bayad", "total overdue", "loans in arrears", "ilan ang hindi pa nakakabayad kahit lampas na", "may late ba",
   "check overdue accounts", "overdue sa <cat>", "ilan ang overdue ngayon sa <brgy>", "who missed payments", "count of borrowers behind schedule"],
 "collected": ["magkano ang nakolekta", "how much did we collect <period>", "total collections <period>", "magkano ang naibayad ngayong <period>", "payments received <period>",
   "koleksyon sa <brgy>", "how much was paid in <month>", "collected amount", "magkano ang nabayaran <period>", "total payments from borrowers", "kabuuang koleksyon",
   "how much came in from repayments", "magkano ang pumasok na hulog", "repayments received in <brgy>", "nakolektang bayad noong <month>", "collections from <cat>",
   "magkano na ang bayad na natanggap", "money collected <period>", "sum of payments <period>", "magkano ang hulog na pumasok <period>", "how much have borrowers paid",
   "koleksyon noong <month>", "magkano ang nakuha sa koleksyon", "payments collected so far", "bayad na nakolekta sa <brgy> <period>"],
 "disbursed": ["magkano ang nailabas na pautang", "how much did we release <period>", "total disbursed", "ilang loan ang na-release", "loans released in <month>",
   "disbursement <period>", "average loan amount", "magkano ang average na utang", "magkano ang naipautang", "how many loans were given out", "total amount lent",
   "ilang borrower ang nabigyan ng puhunan", "releases <period>", "magkano ang na-release sa <brgy>", "loans released to <cat>", "how much money went out as loans",
   "pautang na nailabas noong <month>", "number of loans disbursed", "magkano ang nailabas na puhunan <period>", "total releases this year", "average na halaga ng loan",
   "ilang pautang ang naibigay", "disbursed amount in <brgy>", "how much capital did we give"],
 "repayment_rate": ["ano ang repayment rate", "what is our repayment rate", "repayment rate ng <brgy>", "gaano kahusay magbayad ang mga borrower", "repayment rate <period>",
   "how well are borrowers paying", "repayment performance <cat>", "porsyento ng nagbabayad", "repayment rate sa <cat>", "ilang porsyento ang nababayaran",
   "how good is our repayment", "rate ng pagbabayad", "maayos ba ang bayad ng mga borrower", "repayment percentage", "what percent of dues are paid",
   "repayment rate as of <month>", "paid versus due overall", "repayment rate natin ngayon", "how is repayment in <brgy>", "gaano kalaki ang nababayaran",
   "repayment ratio", "kumusta ang bayaran", "overall repayment"],
 "collection_rate": ["collection rate <period>", "ilang porsyento ang nakolekta sa dapat bayaran", "collected versus due", "collection efficiency",
   "how much of what was due did we collect", "nakolekta kumpara sa due", "collection rate sa <brgy>", "ilang porsyento ng due ang nabayaran <period>",
   "collection rate noong <month>", "rate of collection", "porsyento ng nakolekta", "collection percentage <period>", "collected over amount due",
   "gaano kahusay ang koleksyon <period>", "collection efficiency in <brgy>", "how efficient are our collectors", "nakolekta laban sa dapat",
   "collection performance <period>", "ratio of collected to due", "porsyento ng koleksyon"],
 "applications": ["ilang application ang dumating", "how many applications <period>", "bagong aplikante <period>", "applications received", "number of applicants in <brgy>",
   "ilan ang nag-apply", "new loan applications", "applications by status", "ilan ang aplikasyon <period>", "how many applied in <month>", "applicants from <cat>",
   "ilan ang bagong nag-file", "count of applications", "mga bagong aplikasyon sa <brgy>", "applications submitted <period>", "ilang tao ang nag-apply ng loan",
   "how many new applicants", "dami ng aplikante", "applications filed in <brgy>", "loan requests received", "ilang loan application ang pumasok"],
 "needs_decision": ["ano ang kailangan kong aprubahan", "what needs my decision", "pending approval", "awaiting decision", "mga naghihintay ng approval",
   "which applications are waiting for me", "for approval", "ano ang aaprubahan ko", "for my decision", "applications waiting for the admin", "ilan ang for approval",
   "ano ang naghihintay sa approval ko", "pending decisions", "loans awaiting approval", "kailangan ng desisyon", "ready for decision", "approve queue",
   "mga application na under ci na", "which ones can i approve", "anong mga loan ang dapat kong i-approve", "decision queue", "naghihintay na aprubahan"],
 "pending_verification": ["pending verification", "ilan ang hindi pa na-verify", "applications waiting for document checking", "under verification",
   "sino ang kailangang i-verify", "kulang na requirements", "mga hindi pa nasusuring papeles", "documents to check", "pending na papeles", "for verification",
   "ilan ang pending pa", "applications with incomplete documents", "kulang ang dokumento", "verification queue", "unchecked applications", "ilan ang naghihintay ng verification",
   "papers not yet verified", "ano ang ive-verify ko", "pending sa <brgy>", "mga pending na aplikasyon"],
 "compare": ["compare <period> and <period>", "ikumpara ngayong buwan sa nakaraang buwan", "what changed this month", "ano ang nagbago", "are we doing better than last month",
   "mas maganda ba ngayon kaysa noong nakaraan", "month over month", "trend this month vs last month", "kumpara sa nakaraang buwan", "how are we doing versus last month",
   "this month versus last month", "pagkakaiba ngayon at noong isang buwan", "comparison with <month>", "ikumpara ang <month> at <month>", "better or worse this month",
   "anong improvement ngayong buwan", "month comparison", "changes from last month", "ano ang lagay natin ngayon kumpara dati", "difference between this month and the last"],
 "worst_barangay": ["aling barangay ang may pinakamaraming overdue", "which barangay has the most overdue", "worst barangay", "saang barangay mahina ang bayad",
   "barangay with highest delinquency", "top barangays by overdue", "problem areas", "saan pinakamaraming late", "barangay ranking by overdue",
   "aling barangay ang may problema sa bayaran", "which area has the most late payers", "barangay na mahina magbayad", "highest overdue share by barangay",
   "saang lugar pinakamaraming hindi nakabayad", "worst performing barangays", "rank the barangays", "barangay na may pinakamataas na atraso", "where is repayment weakest"],
 "sector": ["aling negosyo ang pinakamahusay magbayad", "which business type pays best", "repayment by business type", "anong klase ng negosyo ang mahina",
   "sector performance", "which sector has the most overdue", "business category performance", "food versus transport", "repayment per sector",
   "anong negosyo ang madalas late", "best sector", "worst sector", "uri ng negosyo at repayment", "which industry pays worst", "performance by category",
   "sari-sari versus food", "anong negosyo ang maaasahan", "repayment rate by industry", "compare business types"],
 "visit_first": ["sino ang dapat kong bisitahin", "who should i visit first", "sino ang uunahin ko bukas", "high risk borrowers", "who is likely to miss a payment",
   "bantay bayad", "early warning list", "sino ang delikado", "sino ang posibleng hindi makabayad", "at risk borrowers", "who to follow up", "sino ang kailangang puntahan",
   "risk list", "borrowers likely to default", "sino ang may mataas na risk", "priority visits", "who needs a home visit", "delikadong borrower sa <brgy>",
   "watch list", "risk scores", "sino ang babantayan", "borrowers to watch in <brgy>"],
 "plan_route": ["plan a collection round", "gumawa ng ruta ng koleksyon", "route for collection <brgy>", "saan ako dadaan bukas", "collection route", "ayusin ang lakad singil",
   "map the visits", "shortest route for collecting", "lakad singil", "plan my route", "ruta para sa mga babayaran", "best route to collect", "gawan mo ng ruta",
   "field collection plan", "plano ng pag-iikot", "collection itinerary", "route from <brgy>", "ikot para sa koleksyon", "plan the field route", "saan magsisimula ang ikot"],
 "make_report": ["gumawa ng report", "make the collection report for <month>", "generate overdue report", "print the disbursement report <period>",
   "gawan mo ako ng portfolio report", "prepare the barangay performance report", "report para sa council", "pdf of the application status report",
   "create a report", "pakigawa ng ulat", "export report", "report ng koleksyon <period>", "sector report", "kailangan ko ng report para sa <month>",
   "print report", "monthly report", "generate a pdf", "download report for excel", "report sa <brgy>", "ulat para sa meeting", "make a formal report"],
 "borrower": ["magkano ang utang ni <name>", "loan of <name>", "status ng loan ni <name>", "how much does <name> owe", "kailan ang due ni <name>", "show <name>",
   "balance ni <name>", "account of <name>", "magkano pa ang babayaran ni <name>", "nakabayad na ba si <name>", "late na ba si <name>", "hulog ni <name>",
   "remaining balance of <name>", "loan details <name>", "kumusta ang loan ni <name>", "<name> payment status", "may utang pa ba si <name>", "when does <name> pay",
   "susunod na bayad ni <name>", "next due date of <name>"],
 "due_soon": ["sino ang due ngayon", "who is due today", "due this week", "upcoming payments", "mga babayaran ngayong linggo", "who pays tomorrow", "due in seven days",
   "sino ang magbabayad bukas", "sino ang susunod na maghuhulog", "which borrower pays after this", "next na magbabayad", "kasunod na due", "sino ang sunod", "next instalment coming up",
   "mga hulog na parating", "sino ang may due bukas", "instalments coming up", "due sa <brgy>", "who is due next", "sino ang malapit na ang due", "instalments due soon",
   "listahan ng due ngayong linggo", "earliest due", "kailan ang susunod na hulog"],
 "define": ["ano ang ibig sabihin ng repayment rate", "what does collection rate mean", "define outstanding principal", "paano kinukuwenta ang overdue",
   "how is average loan computed", "meaning of disbursed", "explain the repayment rate", "ano ang collection rate", "ano ba ang outstanding",
   "what is meant by overdue amount", "paano kinukuha ang repayment rate", "definition of collection rate", "ano ang total disbursed", "how is overdue defined",
   "ano ang amount due", "what does outstanding mean", "paano binibilang ang overdue account", "how do you compute repayment rate"],
 "why": ["bakit", "why", "bakit tumaas ang overdue", "why did collections drop", "ano ang dahilan", "explain the change", "bakit bumaba ang koleksyon",
   "why is the repayment rate lower", "what caused the increase", "bakit dumami ang late", "reason for the drop", "saan galing ang pagtaas", "bakit ganun",
   "what explains this", "bakit mas mababa", "why higher", "ano ang sanhi", "bakit kumonti ang releases", "why so many overdue", "explain the drop"],
 "todo": ["ano ang dapat kong gawin ngayon", "what should i do today", "anong uunahin ko ngayong araw", "my tasks", "to do list", "ano ang trabaho ko ngayon",
   "daily briefing", "what needs attention", "ano ang kailangang asikasuhin", "where do i start today", "priorities for today", "anong gagawin ko",
   "briefing", "ano ang agenda ko", "what's on my plate", "mga gawain ngayon", "what is urgent", "ano ang urgent", "start of day summary", "ano ang dapat unahin"],
 "howto": ["ano ang requirements", "what documents are needed to apply", "paano mag apply ng loan", "how do i release a loan", "what is a routing slip", "ano ang ci",
   "paano gumawa ng edit request", "what is an assisted application", "how does verification work", "ano ang poverty scorecard", "how to record a payment",
   "what happens after approval", "paano i confirm ang pin sa mapa", "ano ang proseso", "how does the loan process work", "sino ang pwedeng mag reject",
   "sino ang nagre-release", "who checks the documents", "paano ang credit investigation", "ano ang mga hakbang", "how do i unlock a file",
   "what does this page do", "ano ang laman ng page na ito", "who approves loans", "ano ang bi ci checklist", "how long is the edit window"],
}

# Pattern step: courtesy words and details, only where they make sense for the question type.
PRE = ["", "", "", "po ", "pakisabi ", "paki-check ", "can you tell me ", "tanong lang, ", "kausap, ", "please show "]
POST = ["", "", "", " po", " please", " nga", " ba", " ngayon"]
DETAIL = {
 "overdue_count": [" sa <brgy>", " sa <cat>", " ngayon"], "collected": [" <period>", " sa <brgy>", " noong <month>"], "disbursed": [" <period>", " noong <month>", " sa <brgy>"],
 "repayment_rate": [" sa <brgy>", " <period>", " sa <cat>"], "collection_rate": [" <period>", " noong <month>", " sa <brgy>"], "applications": [" <period>", " sa <brgy>", " noong <month>"],
 "pending_verification": [" sa <brgy>"], "visit_first": [" sa <brgy>", " ngayong linggo"], "plan_route": [" mula <brgy>", " bukas"], "make_report": [" para <month>", " <period>"],
 "due_soon": [" sa <brgy>", " ngayong linggo"], "compare": [""], "worst_barangay": [""], "sector": [""], "needs_decision": [""], "borrower": [""], "define": [""], "why": [" ngayong buwan", ""],
 "todo": [""], "howto": [""], "greet": [""], "help": [""],
}
TARGET = 36

def heldout():
    src = "const a=require('../tests/kausap.eval.js'),b=require('../tests/kausap.eval2.js');console.log(JSON.stringify([...a,...b,...b.NEXT].map(x=>x[1].toLowerCase())))"
    out = subprocess.run(["node", "-e", src], cwd=HERE, capture_output=True, text=True, check=True).stdout
    return set(json.loads(out))
HELD = heldout()
norm = lambda t: re.sub(r"\s+", " ", t.strip().lower())

bank, seen = [], set()
def add(intent, text, source):
    t = norm(text)
    if not t or t in seen: return False
    if t in HELD: raise SystemExit(f"held-out question would leak into training: {t}")
    seen.add(t); bank.append({"intent": intent, "text": t, "source": source}); return True

for intent, qs in HAND.items():
    for q in qs: add(intent, q, "hand")
for intent, qs in HAND.items():
    tries = 0
    while sum(1 for b in bank if b["intent"] == intent) < TARGET and tries < 400:
        tries += 1
        q = random.choice(qs)
        d = random.choice(DETAIL[intent]) if "<" not in q else ""
        add(intent, f"{random.choice(PRE)}{q}{d}{random.choice(POST)}", "pattern")

counts = {}
for b in bank: counts.setdefault(b["intent"], {"hand": 0, "pattern": 0})[b["source"]] += 1
json.dump({"built": "2026-11-25", "seed": 25, "size": len(bank), "counts": counts, "examples": bank}, open(os.path.join(HERE, "kausap-train.json"), "w"), ensure_ascii=False, indent=0)
js = ('"use strict";\n// Kausap training bank (T1). Generated by data/build_kausap_bank.py — edit that file, not this one.\n'
      "// [question type, question] — details appear as <brgy>, <cat>, <period>, <month>, <name>.\n"
      "module.exports = " + json.dumps([[b["intent"], b["text"]] for b in bank], ensure_ascii=False) + ";\n")
open(os.path.join(HERE, "..", "src", "lib", "kausapBank.js"), "w").write(js)
hand = sum(c["hand"] for c in counts.values())
print(f"{len(bank)} questions ({hand} by hand, {len(bank) - hand} from patterns) across {len(counts)} question types")
