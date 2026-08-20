# Design Plan — Digital Twin for Public Transport Disruptions

### Project: SOA / ITER Campus Twin & Bhubaneswar Mo-Bus Lite Twin
### Ports: Backend `8015` • Frontend `3015`

---

## 1. Design Philosophy

**Vibe:** **Mission Control meets Apple Maps** — a real-time operations cockpit that feels calm under pressure, not like a noisy admin panel.

**Principles**
- **GlanceableOps:** Any operator should understand network health in <5 seconds from color + motion alone.
- **Glass & Depth:** Layered glassmorphism + soft shadows to separate live twin from controls without clutter.
- **Motion with Meaning:** Only vehicles, pulses, and prediction curves animate. Static UI stays still so live data pops.
- **Accessible by Default:** Every disruption → an accessible reroute is offered, not hidden. WCAG AA contrast on all text.
- **Dark-Ops / Light-Passenger Duality:** Operator dashboard is dark (low eye-strain for 24/7 ops room), Passenger view is light (phone-friendly, high legibility outdoors).

---

## 2. Colour Plan (Single Source of Truth)

Inspired by **midnight transit + neon wayfinding**: obsidian base, electric cyan wayfinding, amber alert, emerald safe.

### 2.1 Core Palette — Tailwind Tokens

| Token | Hex | Usage |
|---|---|---|
| `obsidian` | `#070A14` | App background (operator) |
| `surface-900` | `#0F172A` | Sidebar, header |
| `surface-800` | `#1E293B` | Cards, panels |
| `surface-700` | `#334155` | Borders, dividers, hovers |
| `surface-600` | `#475569` | Disabled outlines |
| `cyan-400` | `#00D9FF` | **Primary** — live vehicle, active route, CTA, focus ring |
| `cyan-500` | `#06B6D4` | Primary hover / gradient start |
| `violet-500` | `#7C3AED` | **Secondary** — prediction, AI, what-if, reroute paths |
| `violet-400` | `#A78BFA` | Secondary accent, graph edges |
| `emerald-400` | `#10B981` | Safe / On-time / Low crowd / Energy saved |
| `emerald-500` | `#059669` | Success deep |
| `amber-400` | `#F59E0B` | Warning / Crowded / Disruption risk med |
| `amber-500` | `#D97706` | Warning deep |
| `rose-500` | `#EF4444` | Danger / Disrupted / Overcrowded / Delay |
| `rose-400` | `#F43F5E` | Danger accent |
| `slate-50` | `#F8FAFC` | Primary text (dark bg) |
| `slate-300` | `#CBD5E1` | Secondary text |
| `slate-400` | `#94A3B8` | Muted / timestamps |
| `light-bg` | `#F8FAFC` | Passenger view bg |
| `light-card` | `#FFFFFF` | Passenger cards |
| `light-border` | `#E2E8F0` | Light separators |

### 2.2 Semantic Mapping (Applied, not just decorative)

| State | Color | Where |
|---|---|---|
| On-time / Lo | `emerald-400` | Vehicle dot, stop pulse, KPI |
| Moderate crowd | `amber-400` | Occupancy bar 60-85% |
| Overcrowded | `rose-500` | Occupancy >85%, alert badge |
| Disrupted segment | `rose-500` dashed + pulse | Map polyline, alert panel |
| Predicted risk | `violet-500` → `amber-400` gradient | Risk heatmap, prediction chart |
| Reroute alt | `cyan-400` solid + `violet-500` dashed alt | Map comparison |
| Energy delta + | `emerald-400` | Impact bars (saved) |
| Energy delta – | `rose-400` | Impact bars (cost) |

### 2.3 Gradients (only 3, restrained)

- `g-cyan-violet`: `linear-gradient(135deg, #00D9FF 0%, #7C3AED 100%)` — hero KPIs, primary buttons, active tab indicator
- `g-obsidian`: `linear-gradient(180deg, #0F172A 0%, #070A14 100%)` — app shell
- `g-risk`: `linear-gradient(90deg, #10B981 0%, #F59E0B 50%, #EF4444 100%)` — occupancy scale legend

### 2.4 Typography

- **Display/Heading:** `Geist Sans` / `Inter` 600–700, letter-spacing -0.02em, line-height 1.1
- **Body/UI:** `Inter` 400–500, 14px base, line-height 1.5
- **Mono/Data:** `JetBrains Mono` 400, 12–13px for IDs, timestamps, KPI values (tabular-nums)
- Scale: 12 / 13 / 14 / 16 / 20 / 24 / 30 / 36

### 2.5 Elevation & Glass

- Card: `bg-surface-800/80 backdrop-blur-xl border border-white/[0.06] shadow-[0_8px_32px_rgba(0,0,0,0.4)]`
- Modal/What-if: `bg-surface-800 border border-white/10 shadow-[0_24px_64px_rgba(0,0,0,0.5)]`
- Map overlay: `backdrop-blur-md bg-obsidian/60`

### 2.6 Radius & Motion

- Radius: `12px` cards, `999px` pills, `8px` inputs
- Transition: `200ms cubic-bezier(0.2,0.8,0.2,1)` for hover/focus; `400ms` for map pans
- Vehicle: `1.2s linear` position interpolation; pulse `2s ease-in-out infinite`

---

## 3. Information Architecture

```
Header [ Twin Status • Clock • Live Toggle • Passenger/Operator Switch ]

Operator View (default)
├── Left: Map (68%)  — Leaflet + custom dark tiles
│   ├── Moving buses (cyan dot + trail), stops (rings), route lines, disruption halo
│   └── Overlay: Legend + Risk toggle + Zoom
├── Right: Stack (32%)
│   ├── KPIs Row: On-Time %, Avg Occupancy, Active Disruptions, Energy Today
│   ├── Alerts (collapsible) — predicted disruptions, crowding spikes, accessibility
│   ├── What-If Lab — scenario builder (add bus / reroute / headway / close stop)
│   └── Impact Comparator — Before vs After [Delay • Safety • Energy] bars + verdict
└── Bottom: Timeline Scrubber — simulation clock, speed, play/pause, inject disruption

Passenger View
├── Stop selector + crowding thermometers per upcoming bus (green/amber/red)
├── Accessible reroute card (when disruption near user stop)
└── Trip planner mini (From → To → 2 options ranked)
```

---

## 4. Page-by-Page UI Spec

### 4.1 Shell (Both Views)

- **Header:** 64px, `surface-900` with bottom hairline `white/5`. Left: logo (orbit + bus icon, "TwinTransit • SOA Campus") + live dot (emerald pulse). Center: simulation clock `HH:MM` mono + date + `×1 / ×2 / ×5` speed. Right: View toggle (segmented control, `g-cyan-violet` for active) + `Inject Disruption` button (amber outline) + `Reset Twin` ghost.
- **Background:** `g-obsidian` fixed, subtle grid dot pattern `white/[0.015]` at 24px.

### 4.2 Operator Map

- Dark tiles: `CartoDB DarkMatter` (free) — no API key needed for hackathon.
- **Routes:** base `slate-600 3px` with `slate-400 1px` inner; active `cyan-400 4px` + glow. Disrupted segment `rose-500 4px dashed + outer blur`.
- **Stops:** 10px ring `white` + inner `surface-800`, label 11px `slate-300` on hover. Accessible stops have ♿ 8px badge `emerald` dot.
- **Vehicles:** 18px rounded square, `cyan-400` with `white` bus icon, `emerald/amber/rose` occupancy ring (6px arc), delay badge `−2m` if late. Trail = 4 previous positions faded 20–60%. Selected vehicle = `violet-500` halo.
- **Controls:** zoom bottom-right, layer toggle (routes / crowding heatmap / risk).

### 4.3 KPI Strip (4 cards, glass)

Each KPI: icon 28px circle with tint, value 24px mono bold, label 11px uppercase `slate-400` tracking 0.08em, delta pill `+2.1%` emerald or `−4%` rose. Hover lifts 2px.

### 4.4 Alerts Panel

- Header: `Alerts (3) • 2 predicted` + filter chips `All / Disruption / Crowding / Accessible` (pill, active `g-cyan-violet`).
- Alert row: left 4px accent bar (amber/rose/violet), title 13px semibold, meta 11px `slate-400` (`Route B • Stop 7 • in 12 min`), action `View reroute →` cyan. Dismissible. Max 4 visible, scroll.
- Empty state: illustration + "All clear — twin is stable ✓" emerald.

### 4.5 What-If Lab (The hero)

- Title: `What-If Lab` + `Test before you act.` 11px `violet-400`.
- Scenario chips: `+ Add Bus` `↻ Reroute` `⇄ Headway` `✕ Close Stop` — selecting reveals controls.
- Controls: slider headway `2–15 min`, select route/stop, bus count stepper. All inputs `surface-700` bg, `cyan` focus.
- Actions: `Simulate` (`g-cyan-violet` solid) + `Apply to Twin` (emerald, disabled until simulated) + `Discard`.
- Result banner after sim: `Scenario #2 — reroute saves 14.2 min avg delay` with mini sparkline.

### 4.6 Impact Comparator (Before / After)

- Three rows: **Passenger Delay** (person-min), **Safety Score** (0–100), **Energy** (kWh). Each row: label 12px, two bars side-by-side (`slate-600` baseline vs `cyan` or `rose/emerald` scenario), delta pill `−18%` with arrow. Verdict footer: `✓ Recommended — saves 142 min & keeps safety >85` emerald card.
- Charts: `Chart.js` with `cyan/violet` lines, grid `white/5`, tooltip dark glass.

### 4.7 Timeline Scrubber

- Full-width 56px bar, `surface-900` with `white/5` top border. Play/pause 32px circle `g-cyan-violet`. Time rail with ticks per hour, progress `cyan-400` 3px, handle 14px `white` with shadow. Speed `×1 ×5 ×30` chips. Right: `Inject: Festival | Road Block | Breakdown` dropdown.

### 4.8 Passenger View (Light)

- Bg `light-bg`, cards `light-card` with `light-border` + `shadow-sm`. Header switches to `white` with `obsidian` text.
- Stop header: 36px `obsidian` stop name + `♿ Accessible` emerald pill if true.
- Bus cards: left arrival `3 min` 20px bold `cyan-600`, middle route badge `Route A` `violet-100` text `violet-700`, right crowding thermometer vertical 32px (green→amber→red fill + `42%` label). `Track live →` text button cyan.
- Reroute alert (when active): `amber-50` border `amber-300` with `⚠ Reroute suggested — 2 min faster, wheelchair friendly` + `Use this route` CTA `obsidian` solid.
- Map mini 180px height, light tiles `CartoDB Positron`.

---

## 5. Component Inventory (Build Order)

1. **Shell + ThemeProvider** (dark/light CSS variables)
2. **MapView** (Leaflet, vehicle interpolation)
3. **KpiStrip**
4. **AlertFeed**
5. **PredictionChart** (Chart.js — occupancy 60-min forecast)
6. **WhatIfLab**
7. **ImpactBars**
8. **TimelineScrubber**
9. **PassengerView**
10. **RerouteModal**

---

## 6. Data & Interaction Contract (Frontend ↔ Backend 8015)

- Poll or WS: `GET /api/state` every 1.5s (or `WS /ws/live`).
- Predictions: `GET /api/predict/crowding?horizon=60` → `{ stopId, t+15, t+30, t+60 }`
- Disruption: `GET /api/predict/disruption` → `{ segmentId, risk 0-1, reason }`
- What-if: `POST /api/simulation/what-if { scenario }` → `{ before, after, delta, recommendation }`
- Reroute: `POST /api/reroute { from, to, accessibility }` → `{ alternatives: [{ path, eta, accessible, load }] }`
- Impact: `POST /api/impact { baseline, scenario }` merged into what-if response.

---

## 7. Responsive & Accessibility

- Breakpoints: `1280` operator (map 68/32), `1024` stacks vertically, `640` passenger single column.
- Keyboard: all controls reachable, `focus-visible: 2px cyan ring`.
- Contrast: text `4.5:1` min, ensure `cyan-400` never used as sole text on white.
- Motion: `prefers-reduced-motion` disables vehicle trails/pulses.

---

## 8. Build Checklist for CODING

- [ ] Tailwind via CDN + config with tokens above (fastest hackathon path, no build fragility)
- [ ] Leaflet `1.9.x` + Carto tiles (no key)
- [ ] Chart.js `4.x` for all charts (single dep)
- [ ] Inter via Google Fonts, JetBrains Mono via Google Fonts
- [ ] Lucide/icons via CDN or inline SVG

---

## 9. Demo Story Overlay on UI

UI must support the 7-step demo: (1) live twin moving → (2) inject festival/block → (3) alert fires amber→rose → (4) open What-If, test two scenarios → (5) impact bars flip to emerald savings → (6) Apply → passenger view shows reroute card instantly → (7) header KPI turns emerald "delay −18%".

All of the above is achievable in a single-page app with no auth, no heavy build.

