# Steadfast Ticket Watch (Chrome Extension)

Support panel (`dash.packzy.com`) er **sob ticket** ekbar scan kore bole dey —
**customer ki last reply diyeche naki apni (agent) reply diyechen**, ar **last reply kobe
hoyeche** seta row-er upore badge hisebe dekhaay.

---

## Ki kaj kore

- **Sudhu apnar "Mine" section** scan kore. Scan chaplei extension nijei
  **Mine** queue select kore ney — Unassigned / Assigned (26k) / All open
  kokhono scan kore na.
- Mine section-er **sob ticket** check kore — list ta scroll kore ebong
  **"Load older tickets"** button automatic click kore sob row load kore,
  tarpor protiti ticket check kore. Sudhu 20 ta na.
- Last message **customer** er hole row-e lal badge:
  `● Customer replied · 2m ago`
- Last message **apnar (agent)** hole sobuj badge:
  `✓ You replied · 21h ago`
- Right-bottom-e ekta **floating quick panel** thake:
  - `NEEDS REPLY` / `YOU REPLIED` / `CHECKED` count
  - Ticket list + last reply preview + time
  - `All` / `Needs reply` / `Replied` filter
- **Full details dashboard** (`src/dashboard.html`):
  - Sob ticket table ak sathe: customer, #id, section, subject, last message,
    last sender, last activity, checked time, `Open` ticket link.
  - Search, filter (Needs / Replied / Unknown), section filter, sort.
  - Premium UI: icon stat cards, customer avatar, color status pill,
    sticky topbar, hover effect, mobile responsive.
  - Scan sesh hole dashboard auto-open hoy (setting off korle hobe na).
- Apni reply dile **live watch** seta auto-update kore (page reload chara).
- Popup (toolbar icon) **shudhu progress** — professional progress bar:
  `Scan all Mine tickets` / `Stop scan` + `Open dashboard`. Baki sob option
  (search, filter, sort, settings) **dashboard**-e.

---

## Install korar niyom (unpacked)

1. Chrome khulun → address bar-e likhun: `chrome://extensions`
2. Upore dan dike **Developer mode** ON korun.
3. **Load unpacked** e click korun.
4. Ei folder ta select korun:
   `C:\Users\mdswa\Downloads\steadfast-ticket-watch`
5. Extension list-e **Steadfast Ticket Watch** dekha jabe.

> Update korar por `chrome://extensions` e extension-er **Reload** button chapun,
> tarpor support panel tab ta refresh korun.

---

## Babohar korar niyom

1. Support panel khulun:
   `https://dash.packzy.com/admin/support`
   (ba direct ticket link: `.../admin/support?ticket_id=3885447`)
2. Page refresh din. Ticket list-er upore/niche **Ticket Watch** panel ashbe.
3. **Scan all tickets** chapun — extension nijei **Mine** section select korbe.
   - Panel-er `Load all rows first (slow)` tick thakle age **pura list scroll**
     kore sob row load hobe — list-e **"Load older tickets"** button thakle
     automatic click hobe, **infinite scroll** holeo niche porjonto scroll hobe.
     Tai 20/40 na, **sob ticket** dhora pore.
   - URL scan hole protiti ticket page reload hoye last message check kore.
   - **297 ticket** hole koyek minute lagte pare. Scan cholakalin abar
     **Scan all tickets** (ekhon `Stop scan`) chaple theme jabe.
4. Scan sesh hole:
   - Je ticket-e customer reply diyeche → lal `● Customer replied` badge.
   - Je ticket-e apni reply diyechen → sobuj `✓ You replied` badge.
   - **Full dashboard** auto khulbe — sekhane sob ticket-er details table.
5. Badge-er upore mouse rakhle tooltip-e subject + last message preview pabe.
6. Panel-er **Dashboard** button ba popup-er **Open dashboard** theke
   dashboard jekono somoy khulte parben.

> Note: extension **sudhu Mine section** scan kore. Unassigned / Assigned (26k)
> / All open er moto onno section kokhono auto scan korbe na — apnar kaj
> sudhu Mine-e.

### Live watch

Panel khola thakle je ticket open ache seta protiti ~2.5 second-e check hoy.
Apni reply pathanor sathe sathe badge `✓ You replied` hoye jabe.

---

## Settings (Options)

`chrome://extensions` → **Steadfast Ticket Watch** → **Details** → **Extension options**
(ba panel-er gear icon).

- **Scan mode**
  - `Auto (recommended)` — packzy panel-e URL scan, onno site-e click scan.
  - `URL scan` — protiti ticket page reload kore check (sobcheye reliable).
  - `Click scan` — page reload chara row click kore check (fast, but site
    structure bodlale vul hote pare).
- **Load all rows first** — list pura scroll kore **ebong "Load more"/infinite
  scroll** dhore sob ticket load kore. **Eta ON rak hun**, nahole sudhu
  visible ~20 ticket scan hobe.
- **Scan delay** — protiti ticket-er moddhe koto ms wait.
- **Load timeout** — ticket page load-er max wait.
- **Open dashboard after scan** — scan sesh hole full dashboard auto open.
- **Custom list / thread selector** — advanced (site structure na mille).
- **Custom domain** — onno domain add korle permission chabe.

---

## Limitation / shabdho bishoy

- **Scan ticket khole / page reload kore.** Ei karone ticket "read" mark hote pare
  ba unread count reset hote pare. Eta panel-er normal behavior.
- **Onek ticket = onek reload** — 297 ticket-e koyek minute lagbe. Tab ta
  background-e rakhte hobe, bondho korle scan theme jabe.
- Site-er HTML structure bodlale row/thread detect vul korte pare. Tokhon
  Options-e **Custom list selector** / **Custom thread selector** diye thik kora
  jete pare.
- Sender detect kora hoy text label (`Agent` / `Customer`) + bubble position
  diye. Khub atypical layout hole `last sender` `Unknown` dekhte pare.
- Ei extension **read-only** — kono ticket reply/pathay na, sudhu pore.

---

## File structure

```
steadfast-ticket-watch/
├─ manifest.json          # MV3 manifest (permission, content script)
├─ src/
│  ├─ content.js          # main scan / badge / panel logic
│  ├─ content.css         # panel, badge, fab style
│  ├─ background.js       # dashboard tab + desktop notification
│  ├─ popup.html/js/css   # toolbar popup (scan trigger)
│  ├─ dashboard.html/js/css # full details dashboard
│  └─ options.html/js/css # settings page
├─ icons/                 # extension icons
├─ test.html              # local demo fixture (dev test)
└─ test-many.html         # 60-ticket virtualized list test (dev)
```

---

## Dev test (optional)

`test.html` ekta local fixture — extension chara browser-e khule scan test kora jay.
Eta real panel na, sudhu logic check er jonno.
