# Staff & attendance («الموظفين والحضور», module `hr`)

For every kind of shop. Migrations 056 (staff, punches, leave, advances), 057 (payroll), 058 (devices). Code in `src/modules/hr`,
pages `web/src/app/views/Hr*.vue` and `StaffApp.vue`.

## People and PINs
- An employee is not a login (`hr_employees`, code `E-0001`); a login can be linked (`user_id`) but is never needed.
- Shift start/end (an end earlier than the start = past midnight), days off (0 Sunday … 6 Saturday), grace (null = the shop's),
  yearly leave days, salary and pay type (monthly / daily — seen and changed only with `hr.pay`), fingerprint-device number, face photo.
- PIN: 4–6 digits, easy ones refused (`weakPin`), unique among active staff, stored as `sha256(hr-pin:<shop salt>:<pin>)` only.
  The manager sets one or lets the program pick one (shown once); the employee can choose their own on the phone page the first time.

## Clocking in
- **Shop screen** `/hr/clock` (perm `hr.clock`, given to cashier/sales/captain presets): PIN pad + camera. The photo is taken at confirm
  and stored private (`media_assets.kind = attendance`). Five wrong PINs on one signed-in screen → one minute wait. No list of names.
- **Phone** `/e/<link>` (public; the link is the key, `link_hash` stored; a new link closes the old one; leaving closes it):
  PIN + selfie (when photos are on) and only at the shop — `phone_check`:
  - `place`: the phone's location within `radius_m` of the branch (`branches.location`, set from Settings on a phone in the shop);
    a reading less exact than 250 m is not trusted;
  - `network`: the request came from the shop's own LAN to the Windows program (private address, not through the internet gateway),
    or from an internet address marked «ده نت الفرع» (`hr_networks`; home routers often change it);
  - `either`.
  A web page cannot clock in by itself on arrival; that needs a native Android app (later).
- **Fingerprint device** (see below), **typed by a manager** (`hr.attendance`, reason required, marked `typed`).
- In/out follows the last punch of the working day unless given; a second screen/phone/device read within 2 minutes is the same punch.
- Working day: `hr_work_day(at, tz, start, end)` — a night shift's morning (up to end + 4 h) belongs to the evening before.
- Nothing is edited or deleted: wrong punches are voided with a reason.

## A day
`summarizeDay`: first in, last out, late (minutes past the shift start, counted only past the grace), left early, worked (in→out
pairs), overtime (past the shift's length), status (in, late_in, out, absent, not_yet, off, holiday, leave, off_worked, missing_out).

## Leave
Annual, casual (both from the yearly balance), sick, unpaid, other. Days = working days in the range (days off and `hr_holidays`
skipped). Overlaps refused. From a manager: approved at once; from the phone: waits for a decision.

## Advances («السلف»)
From the cashier's own open shift (a `cash_movements` «out» row, so the drawer still counts) or from outside; instalments per month
from a start month; paid back in cash (into the drawer or outside) or by payroll; cancelled only before anything was paid back.

## Payroll (057)
- Pay rules (`hr.pay`): a day = monthly salary ÷ `month_days` (30); a minute = a day ÷ the shift's minutes; an absent day costs
  `absence_rate` days; a late minute costs `late_rate` minutes; overtime paid only when `overtime_pay`, × `overtime_rate`.
- Monthly salary is paid in proportion to the calendar days employed in the month; a daily wage pays days present + paid leave.
- Bonuses and penalties per month (`hr_adjustments`). Advance instalments come off what is left, never past zero.
- Draft (`/hr/payroll`, worked out again as often as needed) → close (worked out once more, instalments taken, adjustments tied) →
  pay each payslip (drawer or outside) → send on WhatsApp (event `hr_payslip`, every line in `{{details}}`) → A4 payslip.
  A closed month reopens only while nothing in it was paid.

## Fingerprint devices (058)
- **Push (ADMS / «Cloud Server»)**: on the device set the server address and port (Windows program: the PC's shop-network address,
  port 7420, «شبكة المحل» on; online: the shop's domain, port 80) and register the device's serial number in Settings. The device
  calls `GET /iclock/cdata?SN=…` (handshake) and `POST /iclock/cdata?SN=…&table=ATTLOG` (readings: number, local time, key). A
  serial belongs to one store; unknown or switched-off devices get 404. Readings are matched by the employee's device number;
  numbers with no employee are listed in Settings. The same reading sent again is one punch.
- **USB file**: the attlog export imported in Settings (up to 5,000 readings per file; repeats skipped).
- In/out: by turn (default) or by the key pressed on the device (`kinds = status`: 0/3/4 in, 1/2/5 out).
- **Not tested with a real device yet.** Devices that only speak the TCP 4370 protocol (no ADMS) need the USB file for now; a LAN
  pull from the Windows program can be added. Many devices cannot do HTTPS: online, port 80 must reach the app (Cloudflare «Always
  Use HTTPS» would block them).

## Permissions
`hr.view`, `hr.clock`, `hr.manage`, `hr.attendance`, `hr.leaves`, `hr.advances`, `hr.pay`.

## Tests
`tests/hr-db.test.ts` (15), browser checks `deploy/qa/hr-shots.js` (phase 1, fake camera, phone page) and `deploy/qa/hr2-shots.js`
(payroll, devices with a simulated push, USB import).
