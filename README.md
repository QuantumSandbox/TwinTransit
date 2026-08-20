# TwinTransit — Digital Twin for Public Transport Disruptions

> Hackathon PS: **Digital Twin for Public Transport Disruptions, Crowd Flow and Emergency Rerouting**  
> Campus chosen: **SOA / ITER Campus + Bhubaneswar Mo Bus Lite** (simulated but GTFS-structured)

Live services:
- **Backend (FastAPI)** → `http://localhost:8015` — docs at `/docs`
- **Frontend (Vite + React)** → `http://localhost:3015`

Design system, colour plan and UX spec: see [`design.md`](./design.md)  
Full execution plan: see [`plan.md`](./plan.md)

---

## Working Demo

### Operator View — Live Network Twin (Dark Ops Cockpit)
Real-time map with 7 buses moving on 3 routes (Campus Loop cyan, City Express violet, Tech Corridor emerald), crowding heat, disruption halos, and KPI strip.

![Operator Dashboard - Map & KPIs](assets/operator1.png)

### Operator View — What-If Lab & Impact Quantifier
Test scenarios before operators act: Add Bus / Reroute / Headway / Close Stop. Impact bars quantify passenger delay, safety and energy.

![Operator What-If Lab](assets/operator2.png)

### Passenger View — Mobile Light Mode
From/To trip planner, next-bus crowding thermometers, accessible reroute alternatives (Dijkstra, wheelchair-friendly), and crowding forecast.

![Passenger View](assets/passenger.png)

---

## Run Instructions

### Prerequisites
- **Python 3.10+** (tested on 3.12) + `pip`
- **Node.js 18+** + `npm` (tested on 22)
- **Git** (optional)
- Ports **8015** (backend) and **3015** (frontend) must be free. Check with `netstat -ano | findstr "8015 3015"` (Windows) or `lsof -i :8015 -i :3015` (Mac/Linux).

### 1. Clone & Setup

```bash
git clone <your-repo-url>
cd SOAIDEATHON-S15
```

### 2. Backend (port 8015)

**Windows (recommended):**
```bat
start_backend.bat
:: or manually:
cd backend
pip install -r requirements.txt
python -m uvicorn app:app --host 0.0.0.0 --port 8015
```

**Mac / Linux:**
```bash
cd backend
pip3 install -r requirements.txt
python3 -m uvicorn app:app --host 0.0.0.0 --port 8015
```

Verify: `http://localhost:8015/api/health` → `{"status":"ok","vehicles":7}` and docs at `http://localhost:8015/docs`

> **Troubleshoot backend `not reachable / Failed to fetch`:**
> - Kill stale processes on wrong ports: `taskkill /F /IM python.exe` (Windows) or `pkill -f uvicorn`
> - Ensure you use `app:app` (not `main:app`) and `--port 8015`
> - Check CORS: backend allows `*` (see `backend/app.py:15`), frontend must be on `http://localhost:3015` (not 3016/5173)

### 3. Frontend (port 3015)

**Windows:**
```bat
start_frontend.bat
:: or manually:
cd frontend
npm install
npm run dev   # vite --port 3015 --host
```

**Mac / Linux:**
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3015` — you should see the Operator dashboard with moving buses. If you see `http://localhost:5173`, you started without `--port 3015`; restart with `npm run dev -- --port 3015 --host`.

Both must run **simultaneously**. Frontend polls `http://localhost:8015/api/state` every 1.4s and also listens on `ws://localhost:8015/ws/live`.

### 4. Quick Test (after both are up)

```bash
curl http://localhost:8015/api/health
curl http://localhost:8015/api/state | jq .metrics

# inject a disruption
curl -X POST http://localhost:8015/api/simulation/inject -H "Content-Type: application/json" -d '{"type":"road_block","affectedStops":["S03","S04"],"durationMin":22,"severity":"medium"}'

# what-if
curl -X POST http://localhost:8015/api/simulation/what-if -H "Content-Type: application/json" -d '{"type":"reroute","routeId":"R-A"}'

# reroute (what Find route → does)
curl -X POST http://localhost:8015/api/reroute -H "Content-Type: application/json" -d '{"fromStop":"S01","toStop":"S03","accessibleOnly":false,"avoidDisrupted":true}'
```

Frontend `Find route →` in Passenger view should now return `2 alts S01->S11->S02->S04->S03 15min`.

### 5. Stop Services
- Close the terminal windows or `Ctrl+C` in each
- Or `taskkill /F /IM python.exe & taskkill /F /IM node.exe` (Windows)

---

## Architecture at a glance

```
[Static GTFS-like data: 12 stops, 3 routes, 14 edges]
        ↓
[Digital Twin Core — NetworkX graph + live vehicle state (7 buses)]
        ↓  sim_tick() every 1.5s (sim clock 07:00→21:00)
┌──────────────┬───────────────────┬────────────────┐
│ Prediction   │ What-If Simulator │ Rerouting      │
│ crowd 15/30/60  + risk 0-1     │ before vs after │ Dijkstra + accessibility │
└──────────────┴───────────────────┴────────────────┘
        ↓
[Impact Quantifier: delay (person-min), safety (0-100), energy (kWh)]
        ↓
[Operator Dashboard (dark) + Passenger View (light) — Leaflet + Chart.js]
```

---

## API (backend `app.py:200+`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | liveness |
| GET | `/api/network` | stops, routes, edges |
| GET | `/api/state` | simTime, vehicles, disruptions, metrics, crowdHistory |
| POST | `/api/simulation/tick?steps=1` | manual tick |
| POST | `/api/simulation/speed?speed=5` | 1/2/5/10/30× |
| POST | `/api/simulation/toggle` | pause/resume |
| POST | `/api/simulation/reset` | reset clock & clear disruptions |
| POST | `/api/simulation/inject` | `{type, affectedStops, durationMin}` |
| POST | `/api/simulation/clear` | clear all disruptions |
| GET | `/api/predict/crowding?horizon=60` | p15/p30/p60 per stop |
| GET | `/api/predict/disruption` | risk 0-1 per segment |
| POST | `/api/simulation/what-if` | `{type: add_bus|reroute|headway|close_stop, routeId, value}` |
| POST | `/api/reroute` | `{fromStop, toStop, accessibleOnly, avoidDisrupted}` |
| GET | `/api/impact` | current vs ideal |
| WS | `/ws/live` | push state 1.2s |

---

## Frontend Features ( `frontend/src/App.jsx` )

- **Shell:** 64px header with live dot, mono clock (`JetBrains Mono`), speed ×1/×2/×5/×10, Operator/Passenger segmented toggle, `Inject disruption` (amber) + `Reset twin`
- **Operator:**
  - Map (Leaflet + Carto DarkMatter) — buses (`#00D9FF→#7C3AED` gradient) with occupancy ring (`#10B981/#F59E0B/#EF4444`), stops (accessible ♿ badge), route lines, red dashed risk halo
  - KPI strip (4 glass cards) — On-Time, Avg Occupancy, Disruptions, Energy
  - Crowd forecast chart (Chart.js, cyan→violet fill)
  - Alerts feed with filters (All/Disruption/Crowding/Accessible)
  - **What-If Lab** — 4 scenarios, Simulate → Impact → Apply to Twin (clears disruption)
  - **Impact Comparator** — delay/safety/energy bars before vs after + verdict
  - Timeline scrubber with progress + quick inject buttons
- **Passenger (light `#F8FAFC`):** From/To selector, next buses with vertical thermometer, crowding forecast 3 cards, accessible banner, reroute alternatives (ranked), mini schematic

Colours per `design.md:18` — obsidian `#070A14`, cyan `#00D9FF`, violet `#7C3AED`, emerald `#10B981`, amber `#F59E0B`, rose `#EF4444`.

---

## Demo Script (7 steps, judges love this)

1. Show twin running normally (buses moving, KPIs green)
2. Click **Inject disruption → Road Block** (or Festival)
3. Alerts fire amber→red, map shows red dashed halo, risks spike
4. Open **What-If Lab** → try **Add Bus** then **Reroute** → `Simulate` each
5. **Impact** bars show emerald savings (`−18% delay`, safety `+8`)
6. `Apply to Twin → Push to Passenger` → switch to **Passenger** view
7. Passenger clicks **Find route →** → sees reroute card instantly — close with KPI `delay −18%`

---

## Verification

Backend health:
```bash
curl http://localhost:8015/api/health
curl http://localhost:8015/api/state | jq .metrics
```

What-if:
```bash
curl -X POST http://localhost:8015/api/simulation/what-if -H "Content-Type: application/json" -d '{"type":"reroute","routeId":"R-A"}'
```

---

## Ports

- `8015` backend — change in `backend/app.py` + `frontend/src/App.jsx` `API` const
- `3015` frontend — change in `frontend/vite.config.js` + `frontend/package.json`

---

## Tech Stack

Python 3.12, FastAPI, NetworkX, Uvicorn, React 18, Vite 5, Leaflet 1.9, Chart.js 4, Tailwind CDN, Inter + JetBrains Mono

No database — in-memory twin (resets on restart) keeps hackathon setup zero-friction. Swap to Postgres/PostGIS by persisting `vehicles/disruptions/crowdHistory`.
