# Sim Companies Reference Screenshots — Complete UI & Implementation Instructions (Images 1–47)

> **Purpose**: Single master reference file giving a coding AI pixel-level layout, component, state, button-behavior, and sliced-icon mappings for implementing exact Sim Companies mobile UI parity in **Apex Supply Tycoon** (`https://github.com/AmohamedAr123/Apex-tycoon`).
> **Screenshots folder**: `assets/refrences/` (47 screenshots)
> **Sliced transparent PNG icons**: `assets/ui_icons/<name>.png` (64 icons, 128×128 RGBA)
> **Source 4×4 sprite sheets**: `assets/ui_icons/sheets/sheet_{1..4}_*.jpg`

---

## Global Shared Chrome Reference (Applies Across All Screenshots)

### 1. Mobile Top Bar (`src/ui/mobile.ts` → `renderMobileTopbarHtml`)
- **Style**: Sticky dark charcoal bar (`#1F2224` / `#22252A`) with `env(safe-area-inset-top)` padding (`viewport-fit=cover` safe-area fix).
- **Left cluster**:
  - Hamburger menu button (`assets/ui_icons/menu_hamburger.png`) — opens/closes the slide-down navigation drawer (Images 2–3).
  - Circular company logo/avatar (shown post-tutorial, Images 3–47) — tapping opens Company Profile / HQ Overview.
- **Right cluster (post-tutorial)**:
  - **Trophy pill** (`#4A4E52`, `assets/ui_icons/trophy_outline.png`) — opens Achievements view (Images 28–32).
  - **Bell pill** (`assets/ui_icons/bell_notification.png` + unread count below) — opens Notifications feed.
  - **Cash pill** (lime green `#7AB800`, e.g., `$12,545`) — opens HQ → Cash Receipts & Disbursements.
  - **Sim Boosts pill** (sky blue `#6CA6CD`, blue star + count `0`) — opens Boosts / Exchange Boosts.
  - **Level/XP pill** (purple `#4B2E54`, e.g., `0 (60%)` or `TUTORIAL` during onboarding) — opens Encyclopedia → Levels (Image 36).
  - **Far-right pixel brand mark**: Optional Apex Supply Tycoon lime-green mark.

### 2. Mobile Bottom Navigation Bar (`src/ui/mobile.ts` → `renderMobileNavbarHtml`)
- Sticky dark charcoal (`#1F2224`), 5 equal columns with `env(safe-area-inset-bottom)` padding:
  1. `Map` — `assets/ui_icons/nav_map.png` → `activeTab = 'map'`
  2. `Warehouse` — `assets/ui_icons/nav_warehouse.png` → `activeTab = 'warehouse'`
  3. `Search` — `assets/ui_icons/nav_search.png` → Encyclopedia / quick item picker
  4. `Chat` — `assets/ui_icons/nav_chat.png` → Chat / AI Rival DMs *(supports red dot badge for unread mentions, Image 41, and red numeric badge e.g. `1`, Images 42–46)*
  5. `Exchange` — `assets/ui_icons/nav_exchange.png` → `activeTab = 'market'`
- Active tab: crisp white `#FFFFFF` icon & label. Inactive tab: muted gray `#8C9296`.

### 3. Contextual White Sub-Nav Strips (Directly Above Bottom Navbar)
- Light bar (`#F0F2F3` / `#FFFFFF`) with diagonal trapezoid highlight on active icon.
- **HQ Sub-Nav** (`renderMobileHqSubNavHtml`, Images 4–7, 46):
  1. Charts/Overview (`hq_charts.png`) · 2. Statements/Cash Ledger (`hq_statements.png`) · 3. Board Room/Executives (`hq_executives.png`) · 4. Bonds (`hq_bonds.png`) · 5. Sim Boosts (`star_outline.png`) · 6. Inventory Total (`nav_warehouse.png`)
- **Warehouse Sub-Nav** (`renderMobileWarehouseSubNavHtml`, Images 8–10, 45):
  1. Overview Chart (`hq_charts.png`) · 2. Inventory (`nav_warehouse.png`) · 3. Incoming Contracts (`wh_incoming.png`) · 4. Outgoing Contracts (`hq_statements.png`) · 5. Summary/Valuation (`wh_summary_bars.png`) · 6. Research (`wh_research_flask.png`)
- **Exchange Sub-Nav** (`renderMobileExchangeSubNavHtml`, Images 11–22, 41–44):
  1. Market/Resources (`ex_cart.png`) · 2. Cash/Orders (`ex_banknote.png`) · 3. Sim Boosts/Collectibles (`ex_diamond.png`) · 4. Bonds (`hq_statements.png`) · 5. Government Orders (`ex_gov_orders.png`) · 6. Building Auctions (`ex_gavel.png`)
- **Encyclopedia Sub-Nav** (Images 33–39):
  1. Resources (`enc_resources.png`) · 2. Buildings (`enc_buildings.png`) · 3. Miscellaneous (`enc_misc.png`)

### 4. Horizontal Market Ticker Bar (Top of Exchange Views, Images 11–22, 41–44)
- Dark slate bar (`#3A3E40`) scrolling directly under the Top Bar.
- Each entry: `[tiny item icon] $price [↑ or ↓ arrow]`, showing live Exchange ask prices and tick direction.

---

## Images 1–10: Map Tutorial, Drawer, HQ & Warehouse Core

### Image 1: `Screenshot_20261230_220045_Sim Companies.jpg`
- **Target**: **Map Tab — Tutorial Step ("Sell apples")** (`src/ui/mobile.ts` → `renderMobileMapTabShell`).
- **Layout**:
  - Tutorial Top Bar: Hamburger (`menu_hamburger.png`), `$500` lime cash pill, purple `TUTORIAL` pill (no trophy/bell/avatar).
  - Full-width white **Tutorial Banner**: circular Personal Assistant portrait, `→` **`Sell apples`**, isometric green bill-stack icon.
  - Isometric campus canvas (`#5B7678` background, optional falling snow dots), asphalt roads with yellow dashed centerlines, crosswalks, houses, swing set, central fountain, pine trees.
  - `FARM` / `LVL 1` pill badge on plot; `EXCHANGE` building wrapped in **sky-blue rounded border (`#4AA3DF`)** with floating blue button **`↑ Go to the exchange`**.
- **Actions**: `EXCHANGE` / **`↑ Go to the exchange`** → switches to `market` tab and advances tutorial. `FARM LVL 1` → opens Mobile Building Inspector. `TUTORIAL` pill → opens tutorial status.

### Image 2: `Screenshot_20261230_220056_Sim Companies.jpg`
- **Target**: **Global Hamburger Drawer — Tutorial Variant** (`src/ui/mobile.ts` → `renderMobileDrawerHtml`).
- **Layout**: Dark charcoal (`#1F2224`) slide-down overlay covering ~62% height over dimmed map. Cyan uppercase section headers (`#5CB3E6`):
  - `GAME`: `About` (`drawer_about.png`), `Realms` (`drawer_realms.png`), `Achievements` (`drawer_achievements.png`), `Library` (`drawer_library.png`), `Encyclopedia` (`drawer_encyclopedia.png`).
  - `ACCOUNT`: `Settings` (`drawer_settings.png`), `Stop tutorial` (`drawer_logout.png`).
- **Actions**: Tapping any row navigates to its view/modal; tapping dimmed map below closes drawer; `Stop tutorial` confirms exit from guided onboarding.

### Image 3: `Screenshot_20261230_220317_Sim Companies.jpg`
- **Target**: **Global Hamburger Drawer — Full Post-Tutorial Variant** (`renderMobileDrawerHtml`).
- **Layout**: Full-height dark charcoal drawer with full post-tutorial Top Bar. Three sections with thin dark dividers (`#34383C`):
  - `GAME`: `About`, `Realms`, `Achievements`, `Library`, `Encyclopedia`.
  - `COMMUNITY`: `Creators Club` (`drawer_creators.png`), `Skin shop` (`drawer_skin_shop.png`), `Referral program` (`drawer_referral.png`), `Redeem Code` (`drawer_redeem.png`).
  - `ACCOUNT`: `Notes` (`drawer_notes.png`), `Settings` (`drawer_settings.png`), `Log out` (`drawer_logout.png`).
- **Actions**: `Notes` opens persistent player scratchpad; `COMMUNITY` items map to local modals (Themes/Promo Codes/Community Info); `Log out` prompts save/reset confirmation.

### Image 4: `Screenshot_20261230_220334_Sim Companies.jpg`
- **Target**: **HQ Tab → Statements / Cash Ledger (Top Scroll)** (`src/ui/mobileViews.ts` → `renderMobileHqStatementsHtml` / `renderMobileHqTransactionsHtml`).
- **Layout**: Translucent light-gray card over dimmed map. Header **`CASH RECEIPTS AND DISBURSEMENTS`** (`#BFC4C6`). Alternating zebra rows (`#E6EAEB`/`#D6DBDC`): chevron `>` (`util_chevron_right.png`), date (`12/30`), description, right-aligned amount (positive dark charcoal `$12,000`; negative crimson in parentheses `(-) $18`). Below: **`INCOME STATEMENT`** header + `No data yet, check back tomorrow!`. HQ Sub-Nav Icon 2 (`hq_statements.png`) active.
- **Actions**: Tapping any row/chevron expands full metadata (see Image 46).

### Image 5: `Screenshot_20261230_220338_Sim Companies.jpg`
- **Target**: **HQ Tab → Financial Statements (Scrolled View)** (`renderMobileHqStatementsHtml`).
- **Layout**: 4 stacked gray-header cards with ~14px gaps: **`INCOME STATEMENT`**, **`BALANCE SHEET`**, **`CASHFLOW STATEMENT`**, **`FINANCIAL RATIOS`**. Day-1 empty state: `No data yet, check back tomorrow!`. Day 2+: multi-column day-over-day comparison rows.
- **Actions**: Sub-nav switching; optional expand/collapse per statement block.

### Image 6: `Screenshot_20261230_220346_Sim Companies.jpg`
- **Target**: **HQ Tab → Board Room / Executives** (`renderMobileExecutivesTabHtml`).
- **Layout**:
  - **`BOARD ROOM`**: Locked notice for level < 15 + blue link **`Executives guide`**.
  - **`TEAM IMPACT`**: 2-column table (`Administration overhead` `0.59% -0.00%`, `Accounting fees starting at` `$3M +$0.0M`, `Sales speed` `0% +0%`, `Restaurant rating` `+0 +0.000`, `Patent probability` `6.25% +0.00%`, `Research production speed increase` `0.0%`, `Salaries` `$0`).
  - **`PERSONAL ASSISTANT`**: PA portrait + `util_mail.png` + *`no new messages`*.
  - **`FORMER EXECUTIVES`** header banner above sub-nav. HQ Sub-Nav Icon 3 (`hq_executives.png`) active.
- **Actions**: `Executives guide` opens Wiki/Library guide; PA row opens advisor inbox; level 15+ unlocks Hire/Train/Fire controls.

### Image 7: `Screenshot_20261230_220353_Sim Companies.jpg`
- **Target**: **HQ Tab → Bonds / Financing** (`renderMobileHqBondsHtml`).
- **Layout**:
  - Top summary grid: `Bonds Payable` `(-) $0`, `Interest expense` `(-) $0/day`, `Rating` **`C`**, `Investment in bonds` `$0`, `Interest income` `$0/day`, note on Accounting Overhead, `Interest Coverage` `n/a`, `Debt to Building Ratio` *(parity fix: display `0%` or `n/a` instead of Sim Companies' real `NaN%` bug!)*, blue link with `util_guide_news.png` **`Bonds guide`**.
  - Level-gate card: **`Your company is too small to issue bonds`** (level 10 unlock).
  - **`Bonds sold`** header with sort toggles (`Time` active + `util_sort_desc.png`, `Interest` inactive) → `(none)`.
  - **`Bonds owned`** header with **`INVEST IN BONDS`** button + sort toggles (`Rating` active, `Value` inactive) → `(none)`.
- **Actions**: `INVEST IN BONDS` switches to Exchange → Bonds (Image 17); sort toggles reorder lists.

### Image 8: `Screenshot_20261230_220413_Sim Companies.jpg`
- **Target**: **Warehouse Tab → Incoming Contracts** (`renderMobileWhContractsHtml(s, draft, 'in')`).
- **Layout**: `Warehouse` bottom tab active; Sub-Nav Icon 3 (`wh_incoming.png`) active. Two sections: **`Incoming contracts`** (sort `Date` + `util_sort_desc.png` / `Price`) and **`Inflow summary`**. Empty state: **`Wow! Such empty`**.
- **Actions**: Sort toggles; contract rows (when populated) show Accept / Reject buttons.

### Image 9: `Screenshot_20261230_220417_Sim Companies.jpg`
- **Target**: **Warehouse Tab → Outgoing Contracts** (`renderMobileWhContractsHtml(s, draft, 'out')`).
- **Layout**: Sub-Nav Icon 4 (`hq_statements.png`) active. Sections: **`Outgoing contracts`** (`Date`/`Price` sort), **`Recent contracts`**, **`Outflow summary`** matrix (*`Pending`* | `Today` | `Yesterday` | `2 days ago`). Expandable item row (`util_chevron_right.png`, uppercase **`APPLES`**, thumbnail, qty row `0 | 35 | 0 | 0`, value row `$86 | $0 | $0`).
- **Actions**: Tapping chevron expands per-shipment/order detail rows.

### Image 10: `Screenshot_20261230_220423_Sim Companies.jpg`
- **Target**: **Warehouse Tab → Inventory Total / Valuation** (`renderMobileWhTotalHtml`).
- **Layout**: Sub-Nav Icon 5 (`wh_summary_bars.png`) active. Top bar **`Grand Total`** **`$7,128`**. Collapsible category accordions with cost-basis totals: `Resources` (`$4,750`: Water Q0 `10,000` `$3,000`, Transport Q0 `5,000` `$1,750`), `Energy` (`$2,300`: Power Q0 `10,000` `$2,300`), `Agriculture` (`$78`: Apples Q0 `35` `$60`, Seeds Q0 `115` `$18`). Below: **`Resources on the exchange`** and **`Outgoing contracts`** (`Wow! Such empty`).
- **Actions**: Tapping category headers expands/collapses rows; tapping an item opens its detail card.

---

## Images 11–16: Exchange → Market / Resource Catalog Grid

- **Shared Target**: **Exchange Tab → Market Grid** (`src/ui/mobileViews.ts` → `renderMobileExchangeGridHtml`).
- **Shared Layout**: `Exchange` bottom tab active; Exchange Sub-Nav Icon 1 (`ex_cart.png`) active; scrolling dark Ticker Bar on top. **5-column square icon-tile grid** (`#CFD3D5` tile background, clean product icon centered, zero text clutter on tiles). Sticky bottom **`Recent`** strip showing recently tapped items (e.g., Apples).
- **Actions**: Tapping any item tile opens its live **Exchange Orderbook / Item Detail** (Images 41–42). Tapping a `Recent` tile jumps straight back to that item.

| Image # | Filename | Categories Displayed in Scroll Position |
|---|---|---|
| **11** | `Screenshot_20261230_220437_Sim Companies.jpg` | **Agriculture** (13 tiles: Seeds, Apples, Oranges, Grapes, Grain, Sugarcane, Cotton, Cows, Pigs, Coffee Beans, Cocoa, Vegetables, Fodder) + **Food** (top 25 tiles: Toast/Bread/Sausage/Eggs/Milk/Flour/Pie/Juice/Pizza/Burger/Butter/Cheese/Chocolate/Salad/etc.) |
| **12** | `Screenshot_20261230_220443_Sim Companies.jpg` | **Food** (bottom 2 tiles: Samosa/Soup) + **Construction** (11 tiles: Wood, Reinforced Concrete, Bricks, Cement, Clay, Stone/Sand, Steel Beams, Planks, Windows, Tools, Construction Units) + **Fashion** (10 tiles: Fabric, Leather, Swimwear/Underwear, Gloves, Dress, Heels, Handbag, Sneakers, Watch, Necklace) |
| **13** | `Screenshot_20261230_220447_Sim Companies.jpg` | **Energy** (7 tiles: Crude Oil, Petrol, Diesel, Power, Rocket Fuel/Chemicals, Methane, Nuclear/Fuel Cell) + **Electronics** (12 tiles: Processors, Electronic Components, Batteries, Displays, Smartphones, Tablets, Laptops, Monitors, TVs, On-board Computer, Drones, Robots) + **Automotive** (first 10 tiles: Car Body, Engine, Chassis/Carbon, Seats, Race Car, Combustion Engine, Economy Car, Luxury Car, etc.) |
| **14** | `Screenshot_20261230_220454_Sim Companies.jpg` | **Automotive** (all 12 tiles incl. Truck, Bulldozer) + **Aerospace** (11 tiles: Fuselage, Wing, Flight Computer, Cockpit, Attitude Control, Propellant Tank, Solid Fuel Booster, Rocket Engine, Satellite, Ion Drive, Jet Engine) + top of **Resources** |
| **15** | `Screenshot_20261230_220458_Sim Companies.jpg` | **Resources** (16 tiles: Water, Transport, Minerals, Bauxite/Ore, Silicon, Chemicals, Aluminium/Corrugated, Fabric/Roll, Iron Ore, Steel, Sand/Clay, Glass/Sheet, Gold Ore, Gold Bars, Carbon Fiber, Carbon Composite) + **Research** (12 research-book tiles) |
| **16** | `Screenshot_20261230_220501_Sim Companies.jpg` | **Research** (bottom) + **Seasonal** (11 tiles: Pumpkin, Crackers, Ornament, Jack-o'-lantern, Witch, Tree, Bunny, Candy Bowl, Ice Cream ×2, Chocolate Egg) *(Note: In Apex-tycoon, map only to items in `src/data/catalog.ts`; omit rejected mechanics)* |

---

## Image 17: Exchange → Bonds Market

- **Filename**: `Screenshot_20261230_220517_Sim Companies.jpg`
- **Target**: **Exchange Tab → Bonds** (`src/ui/mobileViews.ts` → `renderMobileExchangeBondsHtml`).
- **Layout**: Exchange Sub-Nav Icon 4 (`hq_statements.png`) active.
  - Header bar: `hq_statements.png` + **`Bonds`**; right-aligned blue link `util_guide_news.png` + **`Bonds guide`**.
  - Quick toggle links: **`SET ALL`** / **`CLEAR ALL`** (blue text).
  - 2-column rating filter checkboxes (dark rounded checked box `#2B2E30`, gray circular count pill on right): `AAA to AA (0)`, `AA- to A (0)`, `A- to BBB (0)`, `BBB- to BB (0)`, `BB- to B (0)`, `B- to C (0)`, `D (0)`.
  - Empty state centered: **`Sorry, there are no bonds`**.
  - Sort bar at bottom right: `order by:` **`Rating`** | **`Interest`**.
- **Actions**: `SET ALL`/`CLEAR ALL` toggles all rating filters; checkboxes filter active bond offerings; `order by:` switches sort key; `Bonds guide` opens Wiki/Library Bonds article.

---

## Images 18–20: Exchange → Government Orders

- **Shared Target**: **Exchange Tab → Government Orders** (`src/ui/mobileViews.ts` → `renderMobileExchangeGovOrdersHtml`).
- **Shared Layout**: Exchange Sub-Nav Icon 5 (`ex_gov_orders.png`) active.
  - **Image 18 (`Screenshot_20261230_220524_Sim Companies.jpg`)**:
    - Two yellow warning banners (`#F7D98A`, dark text + `util_warning.png`):
      1. *`Your company is too small to participate in Government Orders.`* + blue **`Levels`** link.
      2. *`Your company was not assigned a tier, you cannot bid and participate. Try again next week.`*
    - Section header: `ex_gov_orders.png` + **`Government orders`** + blue link `util_guide_news.png` + **`Government orders guide`**.
    - Live countdown: **`Accepting Bids 112:54:36`**.
    - **Order Card 1 — `TOWN HALL` / `Soup Kitchen`**: Square emblem on left, **`Time to fulfill: 3 days`**, required goods list with yellow quality stars (`Pumpkin soup`, `Bread Q2+`, `Salad Q3+`).
  - **Image 19 (`Screenshot_20261230_220529_Sim Companies.jpg`)**:
    - **Order Card 2 — `CITY PUBLIC TRANSPORT` / `Digital Payment System`** (`Time to fulfill: 10 days`): `Software`, `Electronic components`.
    - **Order Card 3 — `ENERGY DEPARTMENT` / `Nuclear Power Plant`** (`Time to fulfill: 10 days`): `Reinforced concrete Q3+`, `Chemicals`, `Energy research`.
  - **Image 20 (`Screenshot_20261230_220534_Sim Companies.jpg`)**:
    - **Order Card 4 — `PUBLIC HEALTH DEPARTMENT` / `Telemedicine Infrastructure`** (`Time to fulfill: 3 days`): `Tablets Q2+`, `Displays Q1+`, `Monitors Q2+`, `Televisions`.
    - Divider heading: **`Orders being fulfilled at the moment`**.
    - Active order card with remaining timer **`184:54:48`** (`TOWN HALL` / `Soup Kitchen` — `Pumpkin soup Q4+`).
- **Actions**: `Levels` opens Encyclopedia → Levels (Image 36); `Government orders guide` opens Wiki/Library; tapping cards (when eligible at level 20+) opens bid submission.

---

## Images 21–22: Exchange → Building Auctions

- **Shared Target**: **Exchange Tab → Building Auctions** (`src/ui/mobileViews.ts` → `renderMobileExchangeAuctionsHtml` & `renderMobileAuctionCardHtml`).
- **Shared Layout**: Exchange Sub-Nav Icon 6 (`ex_gavel.png`) active.
  - **Image 21 (`Screenshot_20261230_220543_Sim Companies.jpg`)**:
    - Header: `ex_gavel.png` + **`Building auctions`** + blue link `util_guide_news.png` + **`Building auctions`**.
    - Yellow warning banner (`util_warning.png`): *`Your company is too small to participate in building auctions`* + outlined button **`ENCYCLOPEDIA LEVELS`**.
    - Segmented filter bar: **`ALL`** (active) | **`MY AUCTIONS`** | **`MY BIDS`**.
    - Outlined filter button: `ex_filter.png` + **`FILTER AUCTIONS`**.
    - **2-column Auction Card Grid**: Each card shows amber bookmark ribbon top-left (`ex_bookmark.png`), isometric building render, dark pill level badge (`LVL 5`, `LVL 23`), building name (`Mine`, `Aerospace electronics`), optional abundance badge (`91%+` overlaid on mineral icon), countdown **`Ends in: 01:53:17 (11:59 PM)`**, seller avatar + name (`Tiny Blue`, `Crynet Systems`).
  - **Image 22 (`Screenshot_20261230_220547_Sim Companies.jpg`)**:
    - Scrolled grid showing `Mine LVL 12` (`95%+` gold ore), `Oil rig LVL 7` (`95%+` crude oil), `Electronics factory LVL 16`, `Quarry LVL 1` (`98%+` sand/stone).
- **Actions**: `ALL` / `MY AUCTIONS` / `MY BIDS` switch dataset; `FILTER AUCTIONS` opens filter sheet (building type, level, abundance); bookmark icon stars auction; tapping card opens sealed-bid auction modal (`withdrawAuctionBid` supported in Apex-tycoon).

---

## Images 23–27: Mobile Building Inspector & Upgrade Modal

- **Shared Target**: **Map Tab → Building Inspector & Upgrade Modal** (`src/ui/mobile.ts` → `renderMobileBuildingInspectorHtml` & `renderMobileConstructionModalHtml`).

### Image 23: `Screenshot_20261230_220559_Sim Companies.jpg`
- **State**: Idle building overview (`FARM LEVEL 1`).
- **Layout**:
  - Top action toolbar (4 square buttons): `•••` (`bld_actions_dots.png`, active/openable menu), Upgrade (`bld_upgrade.png`), Downgrade (`bld_downgrade.png`, disabled at lvl 1), Scrap (`bld_scrap_shop.png`, disabled below lvl 5).
  - Blue `? Encyclopedia` link (`util_help_circle.png`), bold title **`FARM`** / **`LEVEL 1`**, right-aligned isometric building render.
  - Stats block: `Wages: $104/h`, `Workers: 100`, `Management and admin: 1`.
  - Recent output log (olive-green tint bars): `4 minutes ago` — **`35 Apples`**, **`150 Seeds`**.
  - Quick-jump link: **`Next idle: Grocery store (lvl 1) >>`**.
  - Below: **`SELECT A PRODUCT TO PRODUCE`** 2-column grid (Images 23–24). Green-tinted header strip shows current Warehouse stock (`nav_warehouse.png` `115`, `35`) and max producible (`+ 100k`, `+ 115`).
- **Actions**: `•••` opens full Actions list (Image 26); Upgrade opens modal (Image 27); `Next idle:` jumps to next idle plot; product tile opens Production Configurator (Image 25).

### Image 24: `Screenshot_20261230_220603_Sim Companies.jpg`
- **State**: Scrolled 2-column product picker grid for Farm (`SEEDS`, `APPLES`, `ORANGES`, `GRAPES`, `GRAIN`, `COTTON`, `SUGARCANE`, `WOOD`, `COFFEE BEANS`, `VEGETABLES`, `COCOA`).
- **Actions**: Tapping any card selects that product and opens the configurator view (Image 25).

### Image 25: `Screenshot_20261230_220614_Sim Companies.jpg`
- **State**: Production Configurator (`SEEDS`).
- **Layout**:
  - Header: Back `<` (`util_chevron_left.png`), centered bold **`SEEDS`**, right icons Pin (`util_pin.png`) & Help `?` (`util_help_circle.png`).
  - Large product artwork + input requirement badge (`0.1x` water drop).
  - 3-column KPI strip: **`889.63/h` `Production`** | **`$104/h` `Wages`** | **`115` `Current stock`**.
  - **`BY TIME`** preset buttons: **`1hr`** + edit button (`bld_rename_edit.png`), **`2hr`** + edit button, **`MAX`**.
  - **`QUANTITY`** input with `?` help icon, decrement `v`, numeric box, increment `^` *(note: Apex-tycoon uses `parseMobileSmartProdInput` supporting `30m`, `2hr`, `1h30m`, `max`!)*.
- **Actions**: `<` returns to product grid; `1hr`/`2hr`/`MAX` auto-fills quantity (using effective speed `effSpeed`); edit buttons customize preset durations; Pin pins product to top.

### Image 26: `Screenshot_20261230_220624_Sim Companies.jpg`
- **State**: Expanded Building Actions Panel (opened via `•••` button).
- **Layout**: Full-width stacked outlined action buttons:
  1. **`CONTROL`** (`bld_control_radio.png`) — opens production/queue controls
  2. **`INSTALL ROBOTS`** (`bld_robots.png`) — opens robot installation/upgrade panel
  3. **`RENAME`** (`bld_rename_edit.png`) — edits `plot.customName` (remember to HTML-escape on render!)
  4. **`UPGRADE`** (`bld_upgrade.png`) — opens Upgrade Modal (Image 27)
  5. **`DOWNGRADE`** (`bld_downgrade.png`, disabled at lvl 1)
  6. **`REPOSITION`** (`bld_reposition.png`) — moves building on campus map
  7. **`SEND TO AUCTION`** (`ex_gavel.png`) — lists building in Auctions
  8. **`SCRAP`** (`bld_scrap_shop.png`, disabled with helper text *`You can scrap buildings from level 5.`*)
- Below: Same stats & recent outputs block as Image 23.

### Image 27: `Screenshot_20261230_220640_Sim Companies.jpg`
- **State**: **Upgrade Building Modal** (`renderMobileConstructionModalHtml`).
- **Layout**:
  - Header bar: **`Upgrade building`** + close `×`.
  - Summary: **`Production increase by 100%`**, `downtime 5m, finishes: [timestamp]`, `You will hire: 100 more workers here / 2 more admins in your company`.
  - Material checklist table (`Required` | `Warehouse` | `Exchange`): `×8 Reinforced concrete`, `×110 Bricks`, `×32 Planks`, `×2 Construction units`. Missing warehouse counts & Exchange costs highlighted in **red**.
  - Cost breakdown: `Exchange purchase cost` **`$8,863`**, `Sourcing cost of warehouse resources` `$0`, subtotal `$8,863`, `Reference cost ?` `(-) $6,900`, `Cost inflation (savings) ?` `$1,963`.
  - Buttons: **`BUY MISSING`** (with `ex_swap_toggle.png`), **`UPGRADE NOW`** (disabled until materials owned), blue link **`I changed my mind`**.
- **Actions**: `BUY MISSING` buys shortfall from Exchange; `UPGRADE NOW` starts construction timer; `I changed my mind` / `×` closes modal.

---

## Images 28–32: Achievements List

- **Shared Target**: **Achievements Panel** (opened from Top Bar Trophy pill or Drawer → `Achievements`).
- **Shared Layout**: Header **`Achievements`** (`#BFC4C6`). Stacked white cards, each showing: category/title, yellow star rating icons (1–12 stars), requirement description, striped orange-yellow progress bar (`#F5A623` / `#E09619`) with centered fraction text (`2 out of 3`, `200 out of 400`, `$85 out of $100`, `1 out of 5`), right-aligned reward graphic (green bill stack with `$` cash reward OR blue star with Sim Boosts count). Completed cards show **`Put on display`** blue link + check circle (`util_check_circle.png`).
  - **Image 28 (`220659`)**: `Produce or sell today` (5 ★), `Tutorial Finished` (`Put on display`, `$12,000` ✓), `Builder` (`2 out of 3`, `$4,500`), `Employer` (`200 out of 400`, `$4,000`).
  - **Image 29 (`220704`)**: `Retailer` (`$0/$100`, `$50`), `Supplier` (`$85/$100`, `$100`), `Buyer` (`$0/$3,000`, `$500`), `Start-up` (`$0/$25,000`, `$5,000`).
  - **Image 30 (`220709`)**: `Scientist` (`0/1`, `$8,000`, 12 stars), `Architect` (`1/5`, `$100,000`), `Chairman` (`0/1`, `$12,000`), `Mentor` (`0/5`, `$20,000`).
  - **Image 31 (`220713`)**: `Mentor`, `Prospector` (`0/10`, `$5,000`), `Know-it-all` (`0/126`, `$290,000`), `Bureaucrat` (`0/1`, `$20,000`), `Over-achiever`.
  - **Image 32 (`220717`)**: Bottom scroll showing `Prospector`, `Know-it-all`, `Bureaucrat`, `Over-achiever` (`Rank top 6000`, blue star `5`).
- **Actions**: `Put on display` toggles badge shown on player's Company Profile card.

---

## Images 33–39: Encyclopedia (Resources, Buildings, Misc, Levels, Ratings)

- **Shared Target**: **Encyclopedia / Wiki Tab** (`src/ui/wiki.ts`).
- **Shared Chrome**: Top white search bar (`Search encyclopedia`) on main lists + 3-icon Encyclopedia Sub-Nav:
  1. Resources (`enc_resources.png`) · 2. Buildings (`enc_buildings.png`) · 3. Miscellaneous (`enc_misc.png`).

| Image # | Filename | Sub-Tab / View | Exact Contents & Actions |
|---|---|---|---|
| **33** | `220753` | **Resources** (`enc_resources.png` active) | 4-column card grid under category headers (`AGRICULTURE`, `FOOD`, …), white label banner at bottom of each tile (`SEEDS`, `APPLES`, `ORANGES`, …). Tapping any item opens its production chain & recipe Wiki page. |
| **34** | `220759` | **Buildings** (`enc_buildings.png` active) | 3-column isometric building grid grouped by category (`FOOD`: Slaughterhouse, Mill, Ranch, Grocery store, Farm, Food processing plant, Beverage factory, Bakery, Catering, Restaurant; `CONSTRUCTION` below). Tapping opens building stats, recipes & cost table. |
| **35** | `220803` | **Miscellaneous** (`enc_misc.png` active) | Vertical icon + uppercase label menu: `RANKING (CV)` (`wh_summary_bars.png`), `RANKING (EVA)` (`wh_summary_bars.png`), `LEVELS` (`bld_upgrade.png`), `RATINGS` (`star_outline.png`), `EVENTS` (`util_guide_news.png`), `SEASONS` (`enc_seasons.png`), `CERTIFICATES` (`enc_certificates.png`), `COLLECTORS` (`enc_collectors.png`), `SUPPORTERS` (`enc_supporters.png`). |
| **36** | `220817` | **Levels Table** | Columns: `Levels` · `Maximum buildings` (`4+4` → `14+4`) · `Order time limit` (`20min-5h`, `24h`, `48h`) · `Specialization` (`+1%` per 5 levels) · Unlocks with `util_lock.png` (`5`: Contracts, Seasonal; `10`: Bonds, Research; `15`: Executives; `20`: Government orders, Building auctions; `25`: Buy orders). Current level row highlighted in orange text. *(In Apex-tycoon, map to `BASE_STARTING_SLOTS = 6`, `MAX_BUILDING_PLOTS = 20`.)* |
| **37** | `220832` | **Company Investment Rating** (top) | Back pill `< BACK` (`util_chevron_left.png`). Header **`COMPANY INVESTMENT RATING`**, rating-agency explanatory text, table header `Rating | Description | Grade | Restructured value` (`AAA` 60%, `AA+` 56%, `AA` 52%). |
| **38** | `220838` | **Company Investment Rating** (mid) | `AA-` (48%), `A+` (44%), `A` (40%), `A-` (36%), `BBB+` (32%), `BBB` (28%), `BBB-` (24%), `BB+` (20%, Junk), `BB` (16%), `BB-` (12%), `B+` (4%). |
| **39** | `220842` | **Company Investment Rating** (bottom) | Bottom rows `B+`, `B`, `B-`, **`C`** (*Substantial risk*, highlighted amber-orange for current player), `D` (*In default*, 4%). |

---

## Images 40–47: Post-Tutorial Map, Exchange Orderbook, Price Chart, Warehouse Grid, Expanded Ledger & Retail Timer

### Image 40: `Screenshot_20261230_220931_Sim Companies.jpg`
- **Target**: **Map Tab — Post-Tutorial Campus** (`src/ui/mobile.ts` → `renderMobileMapTabShell`).
- **Layout**:
  - Unlocked plots show **`CONSTRUCTION SLOT`** pill badges over excavated construction-site graphics.
  - Locked plot shows **`UNLOCK 50 ★`** pill badge with blue star *(parity note: read actual unlock cost dynamically rather than hardcoding `50 ★` in `src/ui/campusMap.ts`!)*.
  - Bottom-right floating rounded square button: **`map_build_fab.png`** (hand + plus icon) — opens quick-build modal or jumps to next empty slot.
- **Actions**: Tapping `CONSTRUCTION SLOT` opens Build Building picker; tapping FAB triggers quick build/claim; tapping `UNLOCK` opens slot-unlock confirmation.

### Image 41: `Screenshot_20261230_222632_Sim Companies.jpg`
- **Target**: **Exchange Tab → Item Orderbook (Apples, Qty = 0)** (`src/ui/mobileViews.ts` → `renderMobileExchangeItemDetailHtml`).
- **Layout**:
  - Sub-header: blue **`< Resources`** (`util_chevron_left.png`), `<<` prev item, Apples thumbnail + name, `?` (`util_help_circle.png`), blue candlestick chart button (`ex_candlestick.png`), `>>` next item.
  - Scrollable orderbook with faint watermarked Apples icon centered behind rows. Each row: Seller logo, truncated name, rating medal/star badge, available qty (tabular), unit price (sorted ascending from bottom best-ask `$2.500` upward).
  - Sticky bottom **Order Entry Bar**: numeric quantity box (`0`), pin icon (`util_pin.png`), **`BUY`** button (disabled gray when qty = 0), red square swap button **`ex_swap_toggle.png`** (toggles between BUY / SELL mode).
- **Actions**: `< Resources` returns to grid; `<<`/`>>` cycles items; `ex_candlestick.png` opens Price Chart (Images 43–44); tapping red swap toggles BUY/SELL; `BUY` executes purchase at best available ask(s).

### Image 42: `Screenshot_20261230_225004_Sim Companies.jpg`
- **Target**: **Exchange Tab → Item Orderbook (Seeds, Qty = 120000 Filled)** (`renderMobileExchangeItemDetailHtml`).
- **Layout**: Bottom-most best-ask rows being consumed (`McDuck` `101,070 @ $0.275`, `Alessand...` `25,522 @ $0.276`) are **highlighted lime-green**. Numeric box shows `120000` with blue focus ring. **`BUY`** button dynamically displays total **`$33,019`** and weighted average **`$0.275 /unit`** (still muted gray if player cash `$12,486` < `$33,019`).
- **Actions**: Validate cash & transport (`computeMobileMarketAction` parity fix for Sell tab lot-lock/transport checks).

### Images 43–44: `Screenshot_20261230_225027` & `225034_Sim Companies.jpg`
- **Target**: **Exchange Tab → Item Price Chart** (`renderMobilePriceChartHtml`).
- **Layout**:
  - Header: blue **`< Exchange`** (`util_chevron_left.png`), item icon, **`Seeds - Price chart`**.
  - **`CHART RESOLUTION`** card: 6 pill buttons (`Month`, `Week`, `Day`, `4 hours`, `1 hour` active purple `#B8B3E6`, `5 minutes`) + quality dropdown **`ALL ▾`**.
  - **`VISIBLE PERIOD`** summary card (2×3 grid): `Open` `$0.276`, `Close` `$0.275`, `Change` `-0.36%` (red), `Range` `$0.250 - $0.545`, `VWAP` `$0.308`, `Volume` `1,599,745,706`.
  - Main high-low OHLC / bar price chart (teal = up, red = down, yellow = VWAP line) + Y-axis price labels (`$0.250`–`$0.550`).
  - Bottom **Volume histogram** (`0`–`60M`), timestamp axis, and draggable **overview range slider** highlighting visible window.
- **Actions**: Resolution pills & `ALL ▾` quality selector re-query chart series; range slider pans/zooms visible window.

### Image 45: `Screenshot_20261230_232017_Sim Companies.jpg`
- **Target**: **Warehouse Tab → Inventory Grid** (`renderMobileWhInventoryHtml`).
- **Layout**: Sub-Nav Icon 2 (`nav_warehouse.png`) active.
  - Top event banner (`Received Holiday Cards & Gift Baskets` — optional seasonal banner).
  - Categorized 3-column square cards (`AGRICULTURE` with blue **`Show all`** toggle link, `ENERGY`, `RESOURCES`).
  - Each card: product artwork centered left, top-right muted unit cost (`$1.72`, `$0.23`, `$0.30`, `$0.35`), bold quantity (`35`, `10k`, `9.7k`, `5k`), bottom uppercase item name (`APPLES`, `POWER`, `WATER`, `TRANSPORT`).
- **Actions**: `Show all` toggles showing zero-stock items; tapping a card opens item actions (Sell on Exchange, Send Contract, View Stats).

### Image 46: `Screenshot_20261230_232302_Sim Companies.jpg`
- **Target**: **HQ Tab → Cash Receipts & Disbursements (Expanded Rows)** (`renderMobileHqTransactionsHtml`).
- **Layout**: Expanded rows switch chevron from `>` to down `v`, revealing full uppercase key-value metadata (`TIME`, `PRICE`, `QUALITY`, `AMOUNT`, `BUILDING NAME` / `BUILDING`, `LEVEL`) plus right-aligned copy-to-clipboard icon (`util_copy.png`).
- **Actions**: Tapping header collapses row; tapping `util_copy.png` copies formatted transaction record to clipboard with toast confirmation.

### Image 47: `Screenshot_20261230_233120_Sim Companies.jpg`
- **Target**: **Map Tab → Active Building Timer Pill (Close-up)** (`src/ui/campusMap.ts`).
- **Layout**: Isometric **Grocery store** sprite on map showing animated shoppers/awnings and a semi-transparent white rounded pill badge overlaid across the building front: **`[product icon] 1h 59m`** (real-time countdown ticking every second without full map re-render).
- **Actions**: Tapping building opens Mobile Building Inspector showing live progress bar & Rush/Cancel controls.

---

## Complete Sliced Icon Inventory (`assets/ui_icons/`, 64 Transparent 128×128 PNGs)

| Sheet | Row 1 (C1–C4) | Row 2 (C1–C4) | Row 3 (C1–C4) | Row 4 (C1–C4) |
|---|---|---|---|---|
| **Sheet 1** (`sheet_1_nav_chrome.jpg`) | `menu_hamburger`, `trophy_outline`, `bell_notification`, `star_outline` | `nav_map`, `nav_warehouse`, `nav_search`, `nav_chat` | `nav_exchange`, `hq_charts`, `hq_statements`, `hq_executives` | `hq_bonds`, `wh_incoming`, `wh_summary_bars`, `wh_research_flask` |
| **Sheet 2** (`sheet_2_drawer_utility.jpg`) | `drawer_about`, `drawer_realms`, `drawer_achievements`, `drawer_library` | `drawer_encyclopedia`, `drawer_creators`, `drawer_skin_shop`, `drawer_referral` | `drawer_redeem`, `drawer_notes`, `drawer_settings`, `drawer_logout` | `util_mail`, `util_guide_news`, `util_sort_desc`, `util_chevron_right` |
| **Sheet 3** (`sheet_3_exchange_misc.jpg`) | `ex_cart`, `ex_banknote`, `ex_diamond`, `ex_gov_orders` | `ex_gavel`, `ex_bookmark`, `ex_filter`, `ex_candlestick` | `util_warning`, `util_lock`, `ex_swap_toggle`, `map_build_fab` | `util_check_circle`, `util_copy`, `util_help_circle`, `util_pin` |
| **Sheet 4** (`sheet_4_inspector_encyclopedia.jpg`) | `bld_actions_dots`, `bld_upgrade`, `bld_downgrade`, `bld_scrap_shop` | `bld_control_radio`, `bld_robots`, `bld_rename_edit`, `bld_reposition` | `enc_resources`, `enc_buildings`, `enc_misc`, `enc_seasons` | `enc_certificates`, `enc_collectors`, `enc_supporters`, `util_chevron_left` |
