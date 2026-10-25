# UPLINKO Nursery — «الحضانة» (M21)

A nursery is sold as its own product. The owner of a nursery must open it and feel it was built for nurseries:
its own home screen, its own words (طفل، ولي أمر، فصل، مدرّسة، مصروفات), its own roles, its own printouts and
its own app for parents. Underneath it is the same engine as every UPLINKO Retail OS store: the till takes the
money, the outbox sends WhatsApp, the audit log records every sensitive act, RLS keeps each nursery apart.

## Who uses it

| Person | Device | What they do all day |
|---|---|---|
| Owner / director (المديرة) | laptop, phone | the morning picture, fees, incidents, staff ratio, enrolment |
| Admin / reception (الإدارية) | desk PC | enrolment, guardians, fees and receipts, the gate when busy |
| Gate officer (موظف البوابة) | tablet at the door | check in, check out — only to an authorised person |
| Teacher (المدرّسة) | tablet in the room | the day book: meals, nap, toilet, mood, activities, photos; medicine given |
| Bus supervisor (مشرفة الباص) | phone | today's trip: stop by stop, «الباص قرّب», who got on and off |
| Parent (ولي الأمر) | phone, WhatsApp | the child's day with photos, the pickup pass, bills, absence notice, incident sign-off |

## The rules that make it a nursery and not a shop

1. **A child is never released to someone who is not on the child's list.** Check-out needs an authorised
   person — scanned from their pickup pass or picked from the child's list with their photo shown. Anyone else
   is refused, the refusal is written down, and the director is told on WhatsApp. Only a manager may override,
   with a reason, and the override is in the audit log.
2. **Photos of a child are private.** They are stored like every image (re-encoded, EXIF/GPS stripped) but never
   public: staff of that nursery see them through the staff API, and a parent sees only photos attached to
   their own child. A group photo is attached to every child in it, so each parent sees it from their child.
3. **Allergies follow the child everywhere** — the gate, the room, the day book, the child card — in red.
4. **Medicine is given only with the parent's consent on record**, and every dose is a line that cannot be
   edited (who, when, how much).
5. **An incident is told to the parent the moment it is recorded**, and the parent acknowledges it in the app.
6. **Money is the till's.** Fees are billed monthly as a statement (مطالبة); paying a bill — in full or in part —
   is an ordinary invoice at a till inside a shift, so cash, receipts and the shift close all agree.

## Data (migration 027_nursery.sql)

| Table | What it holds |
|---|---|
| `nursery_rooms` | the classes: name, age band (months), capacity, colour, branch, status |
| `nursery_room_staff` | which teachers belong to which room (lead / assistant) |
| `nursery_children` | the child: code `K-123456`, names, birthdate, gender, photo, room, status (enquiry → waitlist → enrolled → withdrawn / graduated), program, days, allergies, medical notes, doctor, blood type, diet, start/leave dates |
| `nursery_guardians` | people on a child's list: a customer (has a phone, can log into the app, can pay) or a plain person (name, phone, photo, ID last digits); relation; `is_payer`; `can_pickup`; a pickup pass (`P-123456` + token, hash + sealed like member cards) |
| `nursery_attendance` | one row per child per day: in at / by / dropped by, out at / by / picked by, status present · absent · excused, late minutes |
| `nursery_gate_log` | append-only: every check-in, check-out, refused pickup and override |
| `nursery_entries` | the day book: kind (meal · nap · toilet · mood · activity · health · note · photo), payload, photo media, by, at |
| `nursery_day_reports` | one per child per day: compiled text, sent at |
| `nursery_medications` | a course of medicine with the parent's consent: name, dose, times, from–to |
| `nursery_med_doses` | append-only: each dose given |
| `nursery_incidents` | what happened, what was done, witness, parent told at, parent acknowledged at |
| `nursery_vaccines` | vaccine, given on, next due |
| `nursery_fees` | the fee list: tuition (per program), registration, bus, activity, uniform/books, late pickup |
| `nursery_child_fees` | which fees a child is on, with an optional own amount or discount |
| `nursery_bills` | the monthly statement per child: lines, sibling discount, total, paid, due date, status |
| `nursery_bill_payments` | each payment: amount, the sale that took the money |
| `nursery_charges` | pending one-off charges (a late pickup) that join the next bill |
| `nursery_bus_routes`, `nursery_bus_stops`, `nursery_bus_riders` | routes with driver and supervisor, ordered stops, which child rides from which stop morning/afternoon |
| `nursery_bus_trips` | one row per route per run (morning/afternoon) with stop progress |
| `nursery_staff_days` | teachers clocking in and out (ratio = children present ÷ teachers in) |
| `nursery_enquiries` | enquiries from the public form or the phone: child, age, parent, phone, source, status |

## Modules, permissions, roles

Modules (group «الحضانات والتعليم»): `nursery` (children, rooms, gate, day book, health), `nursery_fees`
(monthly billing, sibling discount, late fees), `nursery_bus` (routes and trips).

Permissions: `nursery.view`, `nursery.gate`, `nursery.daybook`, `nursery.health`, `nursery.children`,
`nursery.fees`, `nursery.bus`, `nursery.manage`.

Roles seeded by the NURSERY template: owner, manager, `nursery_admin` (الإدارية), `teacher` (مدرّسة),
`gate_officer` (موظف بوابة), `bus_supervisor` (مشرفة باص), accountant, cashier.

## Screens

Staff (nav group «الحضانة», first in the sidebar; «العملاء» reads «أولياء الأمور»):
`/` the nursery home · `/gate` the door · `/room` the classroom · `/children` + `/children/:id` ·
`/enquiries` · `/nursery-fees` · `/bus` · `/nursery-setup`. Prints: child card, pickup pass, enrolment form.

Parent app (the store's own app, `/s/:slug`, signed in with a WhatsApp code): my children → a child's day
(timeline with photos), attendance, health (medicine, incidents to acknowledge), fees, my pickup pass,
«مش جاي النهارده». A public «سجّل ابنك» enquiry form for visitors.

## WhatsApp events

`nursery_checked_in`, `nursery_checked_out`, `nursery_absent`, `nursery_day_report`, `nursery_incident`,
`nursery_medicine`, `nursery_bill`, `nursery_bill_overdue`, `nursery_bus_near`, `nursery_pickup_pass`,
and to the owner `nursery_pickup_refused`. Text only (UPLINKO WA sends no media); photos are behind the app link.

## The clock (`nurseryTick`)

Absence alert at the set hour (default 10:00) for expected children not in and not excused, once a day ·
day reports sent at the set hour (default 15:30) for children who were in · late-pickup charges after closing +
grace · bills overdue reminder 3 days after due, once · vaccine due reminder.
