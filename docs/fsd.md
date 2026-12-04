# Functional Specification – Property Care Platform

Version 1.0 · 2026-12-04 · Owner: Mladen

Admin portal, owner mobile app and field mobile app on one backend.

---

## 1. Purpose and scope

The platform is one backend service (with an API) used by three clients: a web admin portal for the office, a mobile app for property owners and a mobile app for field technicians. Subcontractors use a simple web link without an account. It is built in phase 2 of the business plan, after a successful pilot in Gradiška, and replaces the WhatsApp groups, forms and spreadsheets used in the pilot.

This document is for developers estimating scope, cost and time. The owner app design is in the mockup (Design canvas "Mockup aplikacije za lastnike"); requirements below refer to it.

**In scope**

- Customers, properties, contracts and packages.
- Visit planning, work orders, checklists, photos and reports.
- Issue reports, quotes and cost approval by the owner.
- Sensors, alarms and the response to them.
- Owner arrival announcements and property preparation.
- Key custody and handover.
- Subcontractors and their work.
- Monthly billing of subscriptions and extra services.
- Documents, messages, notifications and audit trail.

**Out of scope**

- Short-term rental management (Booking, Airbnb, guests): later phase or integration with an existing system.
- App-only package for owners without the service: phase 3, on the same platform.
- Multiple companies on one platform (licensing to partners): the architecture must allow it (`tenant_id` everywhere), features come in phase 3.
- Own sensor hardware: existing devices and gateways are used.
- Accounting: the platform prepares invoices; bookkeeping stays in the accounting program.

---

## 2. Architecture

One backend with one set of business rules and permissions serves all clients; no client holds business logic of its own. Alarm processing runs as a separate process so portal load or photo uploads never slow it down.

```
 Admin portal (web)   Owner app (iOS/Android)   Field app (iOS/Android, offline)   Subcontractor link (web)
          \                    |                          |                               /
           +------------------ Backend: REST API + realtime (WebSocket/SSE) -------------+
           |  Auth & roles · Work orders & schedule · Quotes & approvals · Notifications |
           |  Devices & alarms · Billing · Documents · Audit log                         |
           +------------------------------------------------------------------------------+
              |                 |                    ^                         |
          PostgreSQL     Object storage (EU)    Alarm worker  <-- Sensors/gateways      Integrations
                         photos, PDF                                                   (push, SMS, email, payments, maps)
```

Sensors send events to the alarm worker, which creates an alarm in the backend and triggers notifications. Photos are uploaded from the apps straight to storage through signed URLs; the backend keeps only a record of them. The API is described in OpenAPI and PostgreSQL is the database (see `docs/decisions.md` for the chosen stack).

---

## 3. Roles and permissions

Six roles. Permissions are checked in the backend for every API call (and with row-level security in the database), not only in the UI. Owners and family members see only their own properties, technicians only work orders assigned to them, subcontractors only their own work order via the link.

| Role | Client | What they do |
| --- | --- | --- |
| Administrator | Admin portal | Everything, including settings, users, price lists and deletion |
| Dispatcher (office) | Admin portal | Customers, properties, schedule, work orders, quotes, alarms, billing |
| Field technician | Field app | Assigned work orders, checklists, photos, keys, time and material used |
| Owner | Owner app | Own properties, reports, approvals, arrivals, invoices, messages, payments |
| Family member | Owner app | Same as owner except contract, payments and invitations; approvals only if the owner allows |
| Subcontractor | Web link, no login | Confirm appointment, mark work done, upload photos and invoice for one work order |

**Permission matrix (excerpt)**

| Action | Admin | Dispatcher | Technician | Owner | Member | Subcontractor |
| --- | --- | --- | --- | --- | --- | --- |
| Create customer and property | Yes | Yes | No | No | No | No |
| Change package and price | Yes | No | No | No | No | No |
| Plan visits, assign technician | Yes | Yes | No | No | No | No |
| Perform visit and submit report | No | No | Yes | No | No | No |
| Publish report to owner | Yes | Yes | No | No | No | No |
| Prepare quote | Yes | Yes | Suggest | No | No | No |
| Approve or reject cost | No | No | No | Yes | If allowed | No |
| Check out or return key | Yes | Yes | Yes | No | No | No |
| Acknowledge alarm | Yes | Yes | Yes | View | View | No |
| Announce arrival | No | On owner's behalf | No | Yes | Yes | No |
| Issue invoice | Yes | Yes | No | No | No | No |
| View audit log | Yes | No | No | No | No | No |

A dispatcher may record an approval the owner gave by phone; the record is flagged and stores who entered it.

---

## 4. Main processes

All field work runs through one object, the work order, with different types: visit, intervention, arrival preparation, final cleaning, seasonal work, sensor installation, initial inspection. Schedule, field app and billing therefore share one source of data.

### Work order statuses

| Status | Meaning | Set by |
| --- | --- | --- |
| Draft | Created, date or assignee missing | System or dispatcher |
| Awaiting approval | Has a quote above the owner's limit | System |
| Scheduled | Date and assignee set | Dispatcher |
| In progress | Technician started (check-in on site) | Technician |
| Completed | Technician submitted checklist and photos | Technician |
| Reviewed | Office checked and published the report to the owner | Dispatcher |
| Invoiced | Items included in monthly billing | System |
| Cancelled, Rejected | Owner rejected the quote or order cancelled | Owner, dispatcher |

### 4.1 Regular visit

1. Each month the system creates visits from each package (e.g. Comfort: 2 visits per month) as drafts for the next month.
2. The dispatcher assigns them to days and technicians in the schedule; the system suggests grouping nearby properties into one route.
3. The owner gets a notification of the appointment the day before.
4. The technician opens the order in the app, picks up the key (if the office holds it), checks in on arrival, completes the checklist with photos and reads the meters.
5. A finding becomes a proposed intervention linked to the visit.
6. After submission the dispatcher reviews and publishes the report; the owner is notified. Reports without findings may be published automatically (setting).

### 4.2 Intervention with approval

1. Source: visit finding, sensor alarm, owner report in the app, or phone call.
2. The dispatcher prepares a quote (lines: material, labour, call-out, subcontractor) or the technician proposes one.
3. A quote up to the owner's limit (e.g. 50 €) is carried out without approval and the owner is informed. Above the limit it goes to Awaiting approval.
4. The owner approves, rejects or asks a question in the app. The approval is stored with time, device and amount.
5. Without a response within the configured deadline (e.g. 48 hours) the system sends a reminder, then alerts the dispatcher.
6. Emergencies (flood, burglary): the dispatcher may act immediately up to the amount set in the contract and inform the owner afterwards.
7. After the work: photos before and after, actual cost; a difference of more than 10 % from the quote requires re-approval.

### 4.3 Sensor alarm

1. A sensor or gateway sends an event (water leak, temperature below 5 °C, door open, smoke, power loss, sensor offline).
2. The backend creates an alarm with a priority (critical, warning, info) according to the property's rules.
3. Critical alarm: immediate push to the owner and the on-call person; SMS to the on-call person if not acknowledged within 10 minutes.
4. The on-call person acknowledges, decides the action (remote valve shut-off, site visit, false alarm) and creates an intervention if needed.
5. Closing an alarm requires a cause; everything stays in the property history.

### 4.4 Owner arrival

1. The owner enters arrival and departure dates and chooses services from the price list (cleaning, heating in advance, bed linen, groceries).
2. The system creates preparation and final cleaning orders and pauses visits during the stay.
3. The dispatcher confirms the appointments; the owner receives confirmation and the total price.
4. The day before arrival the technician submits a "House is ready" report with photos.

---

## 5. Admin portal

Web application for the office (administrator, dispatcher). Priority M = mandatory for the first version, S = should have. Must work on desktop and tablet; on a phone, viewing alarms and the schedule is enough.

### A. Dashboard

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-01 | Open alarms by priority, work orders today and tomorrow, quotes awaiting approval, owner arrivals in the next 14 days. | M |
| AP-02 | KPIs: active properties by package, monthly recurring revenue, completed and overdue visits, average visit duration. | M |
| AP-03 | Filters by area (Gradiška, Laktaši, Banja Luka, Prijedor) and technician. | S |

### B. Customers (CRM)

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-10 | Customer: name, country of residence, language, phone, email, WhatsApp, billing address, tax details, notes. | M |
| AP-11 | Status: lead, active, paused, cancelled; source (Facebook, referral, agency). | M |
| AP-12 | Family members with app access and their approval right. | M |
| AP-13 | App invitation by email or SMS with an activation link. | M |
| AP-14 | Communication history (messages, calls, notes). | S |
| AP-15 | Referral programme: who referred the customer, reward. | S |

### C. Properties

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-20 | Property: address, GPS location, type, size, rooms, features (pool, garden, boiler room), access (key, code, neighbour). | M |
| AP-21 | Initial inspection: photos per room, state of installations, meters, risks; locked record with date. | M |
| AP-22 | Equipment list (boiler, AC, furnace) with year, services and warranties. | S |
| AP-23 | Property timeline: visits, alarms, interventions, arrivals, documents. | M |
| AP-24 | Property-specific checklist items in addition to the standard ones. | M |

### D. Contracts and packages

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-30 | Contract: package, price, start date, notice period, cost limit without approval, emergency limit, scope of authority. | M |
| AP-31 | Package catalogue (Basic, Comfort, Premium) with visits per month and included services; price changes do not affect existing contracts. | M |
| AP-32 | Price list of extra services with prices per area. | M |
| AP-33 | Contract PDF generated from a template and e-signature by the owner in the app. | S |
| AP-34 | Pause and upgrade mid-month with pro-rata billing. | S |

### E. Schedule and work orders

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-40 | Automatic creation of visits from packages for the next month. | M |
| AP-41 | Schedule: calendar per technician (day, week) with drag and drop. | M |
| AP-42 | Map of the day's orders; suggested visiting order for a technician. | S |
| AP-43 | Work order: type, property, date, technician or subcontractor, checklist, description, priority, status, linked quote. | M |
| AP-44 | Review of a submitted order: photos, answers, time, material; edit the note for the owner; publish the report. | M |
| AP-45 | Automatic publishing of reports without findings (setting). | S |

### F. Quotes and approvals

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-50 | Quote with lines from the price list or free lines, photos and proposed date. | M |
| AP-51 | Automatic routing: below limit carried out without approval, above limit sent to the owner app. | M |
| AP-52 | Approval status, reminders on no response, recording a phone approval with a flag. | M |
| AP-53 | Re-approval if the actual cost exceeds the quote by more than 10 %. | M |

### G. Sensors and alarms

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-60 | Register gateways and sensors per property, type, location in the house, battery, last signal. | M |
| AP-61 | Alarm rules per property (temperature and humidity thresholds, time without signal). | M |
| AP-62 | Alarm list with acknowledgement, action, creating an intervention and closing with a cause. | M |
| AP-63 | On-call schedule and notification escalation (owner, on-call, manager). | M |
| AP-64 | Remote commands where the device supports them (close valve, set thermostat), logged with who triggered them. | S |

### H. Keys

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-70 | Key register with label (code, no address on the tag), storage location and number of copies. | M |
| AP-71 | Check-out and return to a technician with time; warning if not returned the same day. | M |
| AP-72 | Smart lock codes and temporary codes for subcontractors where supported. | S |

### I. Arrivals

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-80 | Arrival list, confirmation and creation of preparation and final cleaning orders. | M |
| AP-81 | Pause visits during the owner's stay. | M |

### J. Subcontractors

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-90 | Subcontractor: services, area, contact, agreed prices, insurance, rating. | M |
| AP-91 | Assign a work order to a subcontractor, who gets a link (SMS, WhatsApp) to confirm and submit the work. | M |
| AP-92 | Received subcontractor invoice linked to the order, with margin. | M |

### K. Billing

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-100 | Monthly statement per customer: subscription and completed extra services with approvals. | M |
| AP-101 | Invoice issued in line with regulations in RS and FBiH (fiscalization, see open questions), PDF sent to the app and by email. | M |
| AP-102 | Payment records (bank transfer, card), reminders for overdue invoices. | M |
| AP-103 | Export for accounting (CSV or XML). | M |
| AP-104 | Currencies EUR and BAM at 1.95583. | M |

### L. Documents, reports, users, settings

| ID | Requirement | Priority |
| --- | --- | --- |
| AP-110 | Documents per customer and property (contracts, powers of attorney, insurance, warranties). | M |
| AP-111 | Reports: revenue by package and service, subcontractor margin, visit duration by technician, cancellations. | M |
| AP-112 | Portal users, roles, two-factor login. | M |
| AP-113 | Audit log of all changes, filterable by user, object and date. | M |
| AP-114 | Templates for checklists, messages and notifications in several languages. | M |
| AP-115 | Company settings: details, logo, working hours, approval deadline, default limits. | M |

---

## 6. Owner mobile app

iOS and Android, one codebase. Bottom navigation with four tabs (Home, Reports, Requests, Arrival) as in the mockup; profile, invoices and documents are in the profile menu. An owner with several properties picks one at the top of every screen.

### Screens

| Screen | Content | Requirements |
| --- | --- | --- |
| Activation and login | Invitation link, set password, login with email, Apple or Google, biometrics | MA-01–03 |
| Home | House status (all fine or open alarm), sensors, pending approvals banner, next visit, latest report, "Announce arrival" button | MA-10–14 |
| Reports | Reports by date; detail with photos, checklist, meters and note | MA-20–23 |
| Requests | Quotes to approve, open and closed interventions, new issue report | MA-30–36 |
| Cost approval | Description, photos, lines, total, limit, Approve / Ask / Reject | MA-31–33 |
| Arrival | Announce arrival and departure, choose services, confirmation, history | MA-40–43 |
| Alarm | Alarm detail, timeline of actions, call on-call number | MA-50–52 |
| Messages | Conversation with the office per property, with photos | MA-60 |
| Invoices and payments | Monthly invoices (PDF), status, card payment or transfer details | MA-70–72 |
| Profile | Details, language, notifications, family members, contract and package, documents, logout, delete account | MA-80–85 |

### Functional requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| MA-01 | Account activation from an invitation (one-time token link, valid 7 days). | M |
| MA-02 | Login with email and password, Apple ID, Google; biometric unlock. | M |
| MA-03 | Several properties on one account; selector at the top of the screen. | M |
| MA-10 | House status: green if no open alarms and all sensors online; otherwise orange or red with the reason. | M |
| MA-11 | Sensor cards with latest value and time; tap opens a 7-day chart. | M |
| MA-12 | Pending approvals banner linking to the request. | M |
| MA-13 | Next scheduled visit or order and the latest published report. | M |
| MA-14 | Remote commands (e.g. pre-heating) if the device and package allow. | S |
| MA-20 | Report list with date, type, number of photos and findings flag. | M |
| MA-21 | Photo gallery by room with zoom; comparison with the initial inspection for the same room. | M (comparison S) |
| MA-22 | Checklist with the result of each item and the technician's note. | M |
| MA-23 | Download report as PDF. | S |
| MA-30 | Report an issue: description, photos from the gallery, urgency. | M |
| MA-31 | Quote view with lines, total, limit and proposed date. | M |
| MA-32 | Approval with confirmation (biometrics or PIN); rejection with reason; question opens a message to the office. | M |
| MA-33 | A family member sees Approve only if they have the right. | M |
| MA-34 | Intervention status and before/after photos. | M |
| MA-35 | History of all approvals with time and amount. | M |
| MA-36 | Rating of completed work (1–5) and comment. | S |
| MA-40 | Arrival: dates, approximate time, number of people, services from the price list with prices, note. | M |
| MA-41 | Total price shown before sending; office confirmation as a notification. | M |
| MA-42 | Change or cancel an arrival up to the deadline set in settings. | M |
| MA-43 | "House is ready" report with photos before arrival. | M |
| MA-50 | Push notification on alarm with priority; critical alarms also in Do Not Disturb where the OS allows. | M |
| MA-51 | Alarm screen with value, time, office actions and status. | M |
| MA-52 | Button to call the on-call number. | M |
| MA-60 | Messages with the office per property, with read status and photos. | M |
| MA-70 | Invoice list with status, PDF. | M |
| MA-71 | Card payment through a payment provider, or transfer details with payment reference. | S (card), M (transfer) |
| MA-72 | Automatic monthly payment with a saved card. | S |
| MA-80 | Languages: Bosnian/Serbian/Croatian (Latin), German, English. | M |
| MA-81 | Notification settings by type (alarms, reports, approvals, invoices); alarms cannot be turned off. | M |
| MA-82 | Invite a family member and set their approval right. | M |
| MA-83 | Contract, package and cost limit (read-only); request a package change. | M |
| MA-84 | Property documents (read-only). | M |
| MA-85 | Account deletion on request in line with data protection law. | M |

---

## 7. Field mobile app

Android and iOS (can share the codebase with the owner app, with a different role). The technician must be able to work without signal, since houses are often rural and basements have no coverage: the day's orders, checklists and photos are stored on the device and synced when connection returns.

### Screens

| Screen | Content | Requirements |
| --- | --- | --- |
| My day | Today's orders in route order, status, keys to pick up, alarm warnings | FA-01–04 |
| Work order | Property, access, instructions, contacts, history of recent visits, Start button | FA-10–13 |
| Checklist | Items by room: OK, issue, could not check; photo and note per item | FA-20–25 |
| Meters | Electricity, water, gas readings with a photo of the meter | FA-26 |
| Finding | Proposed intervention: description, photos, urgency, suggested lines | FA-30–32 |
| Finish | Time spent, material, signature (if owner or relative present), submit | FA-40–42 |
| Keys | Keys I hold, check-out and return by scanning the QR code on the tag | FA-50–51 |
| Alarms (on-call) | Open alarms, acknowledge, action, navigation to the property | FA-60–62 |

### Functional requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| FA-01 | Orders for today and the next 7 days assigned to the technician. | M |
| FA-02 | Suggested visiting order and navigation via Google Maps or Apple Maps. | M |
| FA-03 | Warning about keys to pick up at the office before leaving. | M |
| FA-04 | Download all data for the day for offline work (orders, checklists, latest room photos). | M |
| FA-10 | Order detail: address, access, instructions, neighbour or relative contacts, features. | M |
| FA-11 | Start with time and GPS location; warning if more than 200 m from the property. | M |
| FA-12 | Photos from the last visit and initial inspection for comparison. | S |
| FA-13 | Quick call or message to the office from the order. | M |
| FA-20 | Checklist from the package template plus property-specific items. | M |
| FA-21 | Mandatory photos on selected items; the order cannot be submitted without them. | M |
| FA-22 | Photos with time and location, resized to max 1600 px before upload, original if needed. | M |
| FA-23 | Voice notes (on-device speech to text). | S |
| FA-24 | Resume an interrupted order without data loss. | M |
| FA-25 | Manual entry of measured humidity or temperature with units. | S |
| FA-26 | Meter readings with a photo; warning if consumption is unusual compared with the previous reading. | M |
| FA-30 | A finding with description, photos and urgency creates a proposed intervention for the office. | M |
| FA-31 | Suggested lines from the price list (material, labour). | S |
| FA-32 | An urgent finding (leak, burglary) notifies the dispatcher immediately, even before the order is submitted. | M |
| FA-40 | Time and material used. | M |
| FA-41 | On-screen signature of a person present (optional). | S |
| FA-42 | Submit the order; without connection it is queued and submitted automatically. | M |
| FA-50 | Key check-out and return by scanning the QR code on the tag. | M |
| FA-51 | List of keys the technician holds; reminder at the end of the day. | M |
| FA-60 | On-call person receives alarms by push with a sound that cannot be muted in the app. | M |
| FA-61 | Acknowledge alarm, choose action, create intervention. | M |
| FA-62 | Remote device commands if the platform supports them. | S |

**Offline sync**

- Every change on the device gets a local ID and timestamp; on sync the backend accepts it with the same ID (idempotent), so retries never create duplicates.
- Photos upload in the background, one by one, resuming after interruption.
- Conflicts (e.g. the office changed the date meanwhile): field data (answers, photos) wins; office data (date, assignment) wins; the technician is notified of the change.

---

## 8. Data model

Central entities are the property and the work order. Every table has `tenant_id` (company), `created_at`, `updated_at` and `deleted_at` (soft delete). Amounts are integer cents with a currency.

| Entity | Key fields | Relations |
| --- | --- | --- |
| tenant | name, tax details, logo, settings, currency | all |
| user | name, email, phone, language, role, 2FA, push tokens, last login | customer_member, technician |
| customer | name, country of residence, language, contacts, billing address, status, source, referred_by | user, property, contract, invoice |
| customer_member | customer_id, user_id, role (owner, member), can_approve | customer, user |
| property | customer_id, address, GPS, type, size, area, access, features, status | contract, work_order, device, key, document |
| room | property_id, name, sort order | checklist_answer, photo |
| asset | property_id, type (boiler, AC, furnace), year, warranty, last service | property |
| package | name, visits per month, included services, price, active | contract |
| contract | customer_id, property_id, package_id, price, start, end, notice period, limit_without_approval, emergency_limit, status, signed_pdf | property, invoice |
| service_catalog_item | name, unit, price per area, requires approval | quote_line |
| work_order | property_id, type, status, priority, window_from, window_to, technician_id or subcontractor_id, checklist_template_id, started_at, finished_at, start GPS, time spent, origin (package, alarm, owner, finding, arrival), parent_id | quote, checklist_answer, photo, meter_reading, alarm, arrival |
| checklist_template | name, work order type, items (room, text, photo required) | work_order |
| checklist_answer | work_order_id, item, result (ok, issue, not possible), note | photo |
| photo | work_order_id, room_id, answer_id, file, taken_at, GPS, size | work_order |
| meter_reading | property_id, work_order_id, meter type, value, unit, photo_id | property |
| quote | work_order_id, status (draft, sent, approved, rejected, expired), total, deadline, rejection reason | quote_line, approval |
| quote_line | quote_id, catalog_item_id or free text, quantity, price, cost price | quote |
| approval | quote_id, user_id, decision, amount, time, device, channel (app, phone), entered_by | quote |
| arrival | property_id, arrives_at, departs_at, people, selected services, status, note | work_order |
| device | property_id, room_id, type (leak, temperature, door, smoke, valve, thermostat, meter), vendor, external ID, battery, last signal | reading, alarm |
| reading | device_id, time, value, unit (time series) | device |
| alarm_rule | property_id or default, device type, condition, priority | alarm |
| alarm | property_id, device_id, type, priority, status (open, acknowledged, closed), acknowledged_by, action, cause, work_order_id | work_order |
| on_call_shift | user_id, from, to | alarm |
| key | property_id, label, QR code, location, copies | key_movement |
| key_movement | key_id, user_id, checked_out_at, returned_at, work_order_id | key |
| subcontractor | name, services, area, contact, prices, insurance, rating | work_order |
| invoice | customer_id, number, period, lines, total, currency, status, fiscal data, PDF | payment |
| payment | invoice_id, amount, method, date, external ID | invoice |
| message | property_id, author, text, attachments, read | property |
| document | customer_id or property_id, type, file, valid_until | |
| notification | user_id, event, channel, delivery status, time | user |
| audit_log | user, object, ID, action, old and new values, IP, time | all |

Files (photos, PDFs) are in object storage in the EU; the database holds only references. Access to a photo is through a signed URL with a limited lifetime.

---

## 9. API

All clients use the same REST API (JSON over HTTPS), versioned in the path (`/api/v1/...`). The specification is maintained in OpenAPI, from which clients for the mobile apps and the portal are generated. Real-time changes (alarms, order statuses, messages) go over WebSocket or Server-Sent Events; mobile apps in the background receive push notifications.

### Authentication and authorization

- Login returns a short-lived access token (JWT, 15 minutes) and a refresh token (30 days, bound to the device, revocable).
- Apple and Google login via OpenID Connect; mandatory two-factor login (TOTP) for the portal.
- Roles and scope (tenant, customer, property, assigned order) are checked in the backend on every request.
- Subcontractor links: signed token bound to one order, valid until the order is completed or at most 30 days.
- Rate limiting per user and IP; lockout after 10 failed logins.

### Main resources

| Resource | Endpoints (excerpt) | Who |
| --- | --- | --- |
| Auth | `POST /auth/login`, `/auth/refresh`, `/auth/oidc`, `/auth/invite/accept`, `/auth/logout` | all |
| Me | `GET /me`, `PATCH /me`, `POST /me/devices` (push token), `DELETE /me` | all |
| Customers | `GET/POST /customers`, `GET/PATCH /customers/{id}`, `POST /customers/{id}/invite` | portal |
| Properties | `GET /properties`, `GET /properties/{id}`, `GET /properties/{id}/timeline`, `GET /properties/{id}/status` | portal, owner |
| Contracts | `GET/POST /contracts`, `PATCH /contracts/{id}`, `POST /contracts/{id}/sign` | portal, owner (read, sign) |
| Work orders | `GET /work-orders?date=&technician=`, `POST /work-orders`, `PATCH /work-orders/{id}`, `POST /work-orders/{id}/start`, `/submit`, `/review`, `/publish` | portal, technician |
| Checklist | `PUT /work-orders/{id}/answers` (batch, idempotent) | technician |
| Photos | `POST /uploads` (signed URL for direct upload), `POST /work-orders/{id}/photos` | technician, owner |
| Reports | `GET /properties/{id}/reports`, `GET /reports/{id}`, `GET /reports/{id}/pdf` | owner |
| Quotes | `POST /quotes`, `GET /quotes/{id}`, `POST /quotes/{id}/send`, `POST /quotes/{id}/approve`, `/reject` | portal, owner |
| Issues | `POST /properties/{id}/issues` | owner |
| Arrivals | `GET/POST /properties/{id}/arrivals`, `PATCH /arrivals/{id}`, `POST /arrivals/{id}/confirm` | owner, portal |
| Devices | `GET/POST /properties/{id}/devices`, `GET /devices/{id}/readings?from=&to=`, `POST /devices/{id}/commands` | portal, owner (read) |
| Alarms | `GET /alarms?status=`, `POST /alarms/{id}/ack`, `/close` | portal, technician, owner (read) |
| Keys | `GET /keys`, `POST /keys/{id}/checkout`, `/return` | portal, technician |
| Invoices | `GET /invoices`, `GET /invoices/{id}/pdf`, `POST /invoices/{id}/pay` | owner, portal |
| Messages | `GET/POST /properties/{id}/messages` | owner, portal |
| Sync | `GET /sync?since=` (changes for the field app), `POST /sync` (batch of changes with local IDs) | technician |
| Webhooks (inbound) | `POST /hooks/iot/{provider}`, `POST /hooks/payments/{provider}`, `POST /hooks/messaging/{provider}` | external systems, signed |

### General rules

- Lists are paginated (`cursor`, `limit`) with filters and sorting.
- Write requests from mobile apps carry `Idempotency-Key`; a repeated request returns the same result.
- Optimistic locking with a `version` field; a conflict returns 409 with the current state.
- Errors in one format (code, user message in the user's language, details).
- All times in UTC (ISO 8601); displayed in the user's and the property's time zone (`Europe/Sarajevo`).

---

## 10. Notifications

All notifications go through one module that chooses the channel by event type and user settings and records delivery status. Texts are templates in the recipient's language. Push is the default channel; email for documents; SMS only for critical alarms and subcontractors.

| Event | Recipient | Channel | Can disable |
| --- | --- | --- | --- |
| Critical alarm (water, smoke, burglary, frost) | Owner, members, on-call | Push (critical), SMS to on-call after 10 min without acknowledgement | No |
| Warning (battery, sensor offline, humidity) | On-call, office | Push | No (office) |
| Visit tomorrow | Owner | Push | Yes |
| Report published | Owner, members | Push, email (summary) | Yes (email) |
| Quote awaiting approval | Owner, members with right | Push, email | No |
| Approval reminder (24 h, 48 h) | Owner; then dispatcher | Push; portal | No |
| Approved or rejected | Dispatcher, technician | Portal, push | No |
| Arrival submitted, confirmed | Dispatcher; owner | Portal; push | No |
| House is ready | Owner | Push | No |
| New order or date change | Technician | Push | No |
| Order for subcontractor | Subcontractor | SMS or WhatsApp with link | No |
| New message | Owner or office | Push; portal | Yes |
| Invoice issued, reminder | Owner | Push, email with PDF | No |
| Key not returned | Technician, dispatcher | Push, portal | No |

Quiet hours (e.g. 22:00–07:00 recipient's time) hold everything except critical alarms. Owners in Germany and properties in BiH share a time zone, but owners elsewhere (e.g. USA) do not, so quiet hours follow the device time.

---

## 11. Integrations

Each external service sits behind an adapter in the backend so a provider can be replaced without changing the apps. Providers listed are suggestions to be verified for BiH (availability, price, contracts).

| Integration | Purpose | Requirements | Possible providers (verify) |
| --- | --- | --- | --- |
| Sensors and gateways | Events and readings, remote commands | Inbound webhook or MQTT, mapping devices to properties and rooms, offline detection | Shelly Cloud API, Home Assistant on a gateway in the house, Tuya |
| Push notifications | Alarms, statuses, messages | iOS and Android, critical alerts | Expo Notifications / FCM / APNs |
| SMS and WhatsApp | Alarm escalation, subcontractors, invitations | Delivery in BiH and diaspora countries, approved WhatsApp templates | Infobip, Twilio |
| Email | Reports, invoices, invitations | Transactional email, delivery tracking | Postmark, Amazon SES |
| Maps | Property location, navigation, visit order | Geocoding, open navigation, route optimization (S) | Google Maps Platform |
| Card payments | Subscription and extra services | EU cards, saved card for monthly payment, 3-D Secure | A provider that accepts a BiH company (e.g. Monri); verify availability |
| Fiscalization and invoices | Legally compliant invoices | Compliance with RS regulations (and FBiH when expanding) | Per accountant's advice; invoicing may stay in the existing program |
| Accounting | Transfer of invoices and payments | CSV or XML export, later API | Existing accounting program |
| File storage | Photos, PDFs | EU object storage, signed URLs, lifecycle (archive after 2 years) | Supabase Storage / S3-compatible EU storage |
| E-signature (S) | Contracts | In-app signature with evidence (time, device, IP) | Own solution or an e-signature provider |

Payments in the first version: bank transfer with payment reference is mandatory (M); card payment is a should (S), since it depends on a provider that accepts a BiH company.

---

## 12. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Platforms | Admin portal: last two versions of Chrome, Edge, Safari, Firefox, from 1024 px width. Mobile apps: iOS 16+ and Android 10+, one codebase. |
| Languages | Owner app: Bosnian/Serbian/Croatian (Latin), German, English. Portal and field app: local language. All texts in translation files, none in code. |
| Performance | API response under 300 ms for 95 % of requests; Home screen loads under 2 s on 4G. |
| Alarms | From sensor event to push notification under 30 s. |
| Offline | Field app works a full day without signal; no data loss when the app is closed or the battery dies. |
| Availability | 99.5 % monthly; alarm processing isolated so portal overload never stops alarms. |
| Scale | First version: up to 500 properties, 20 technicians, 10 photos per visit (about 100–150 GB of photos in three years at 300 KB per photo); architecture ready for multiple tenants. |
| Security | TLS everywhere, encryption at rest, Argon2 passwords (or provider auth), 2FA for the portal, least privilege, daily backups with monthly restore test, penetration test before launch. |
| Keys and addresses | Key labels never reveal the address; addresses and access codes visible only to roles that need them. |
| Data protection | Compliance with the BiH personal data protection law and GDPR (customers are often in the EU); data in the EU; data processing agreements with providers; export and deletion on request. |
| Cameras | Recordings only with the owner's consent, retention rules, access logged in the audit log. |
| Audit log | Every change to approvals, amounts, statuses, keys and permissions is logged and cannot be deleted. |
| Monitoring | Error tracking (e.g. Sentry), metrics and alerts for alarm processing outages. |
| Accessibility | System font size, contrast at least 4.5:1, screen reader labels, touch targets at least 44 px. |
| Environments | Development, staging and production; automated tests and deployment (CI/CD); test devices and sensors for staging. |

---

## 13. First version scope and open questions

The first version contains all requirements marked M. S requirements follow in updates after launch, based on what owners and technicians miss most.

**First version (M)**

- Backend with API, roles, audit log and notifications.
- Admin portal: customers, properties, contracts, packages, schedule, work orders, quotes, alarms, keys, arrivals, subcontractors, billing, documents, reports.
- Owner app: house status, reports, approvals, issue reports, arrival, alarms, messages, invoices, profile.
- Field app: my day, checklists with photos, meters, findings, keys, alarms, offline work.
- Integrations: one sensor provider, push, SMS, email, maps, storage.

**Later (S)**

- Route optimization, photo comparison, PDF reports, remote device commands.
- Card payment and automatic monthly payment.
- Contract e-signature, work ratings, referral programme.
- App-only package and multiple companies on the platform (phase 3).

Open questions are tracked in `docs/open-questions.md`.
