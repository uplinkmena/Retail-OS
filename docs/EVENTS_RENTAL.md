# UPLINKO — قاعة المناسبات (M22) والتأجير (M23)

Two products sold on their own, built on one engine: **a thing booked for a time, a deposit held against it,
and one invoice that settles it.** Like the nursery, each opens on its own home screen, speaks its own plain
Egyptian Arabic, and hides everything a hall or a rental shop does not need.

## The money rule (shared)

A deposit is not a sale: the event has not happened, the dress has not left. It is cash **held** against the
booking (a drawer movement «in» when it is cash), shown as «اتدفع» on the booking. The invoice is made once —
when the event is closed, or when the rental is handed over — and spends what was held through the existing
`deposit` payment method, so the till, the shift and the receipt all agree. A refund is a drawer movement
«out». What the place keeps from a cancelled booking becomes revenue through an invoice paid from the deposit.
The invoice code gains one small, checked hook (`deposit_doc`) so a deposit can only be spent once, only up to
what was held, and only on its own booking.

## M22 — قاعة المناسبات

| Who | What they do |
|---|---|
| المالك | the calendar, the money held, upcoming events, cancellations |
| موظف الحجوزات | checks a date, books (hold or confirm), takes payments, prints the contract |
| المنسّق | the event's checklist on the day |

Data (migration 028): `event_spaces` (halls with capacity and their sessions — «صباحي/مسائي» or custom
hours), `event_packages` (per guest or fixed, what they include), `event_extras`, `event_bookings`
(status: request → hold → confirmed → done / cancelled; a hold expires by itself), `event_payments`
(append-only), `event_tasks` (the checklist). **No two live bookings of one hall overlap** — an exclusion
constraint, not a check in code.

Screens: الرئيسية · التقويم (month view per hall, free/held/booked) · الحجوزات · حجز (one form: date and
session, hall, guests, package, extras, price, deposit) · ملف الحجز (payments, checklist, contract, close,
cancel) · إعداد القاعة. Customer app: free dates by month and «اطلب حجز».

WhatsApp: حجز مبدئي (with its expiry), تأكيد الحجز, استلام دفعة (with what is left), تذكير قبل المناسبة
(a week and a day), تذكير بالباقي, إلغاء.

## M23 — التأجير (فساتين، بدل، معدات، أي حاجة بتتأجّر)

Every piece is tracked on its own: the item (a model of dress, a camera) has pieces (`rental_units`), each with
its own code, size, colour and state. A rental books pieces for days; **no piece is out twice on overlapping
days**, including the cleaning days after a return (exclusion constraint again).

Flow: طلب/حجز (with an optional fitting date and a deposit) → تسليم (the fee invoice spends the deposit;
the security «تأمين» is taken in cash) → استلام (late days and damage are charged from the security by an
invoice; the rest goes back from the drawer) → مقفول.

Data: `rental_items`, `rental_units`, `rental_orders`, `rental_order_units` (the booked days per piece),
`rental_payments` (append-only).

Screens: الرئيسية (out today, back today, late, fittings) · التأجيرات · تأجير جديد (pick dates → only free
pieces are offered) · ملف التأجير (handover, return, money) · الأصناف والقطع · إعداد. Customer app: the
catalogue with photos and free dates, «اطلب تأجير».

WhatsApp: تأكيد الحجز, تذكير بالبروفة, تذكير بالاستلام, تذكير بالرجوع, متأخر, رجوع التأمين.
