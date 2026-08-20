"""
Digital Twin for Public Transport - FastAPI backend on port 8015
Covers: network, live twin, prediction, disruption, what-if, reroute, impact, websocket
"""
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional, List, Dict, Any
import asyncio, random, math, time
from datetime import datetime, timedelta
import networkx as nx

app = FastAPI(title="TwinTransit API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Static Network - ITER/SOA Campus inspired + MoBus trim ─────────────────
# Real Bhubaneswar coordinates verified via OSM/Mapcarta/LatLong (Aug 2026)
# Cluster: ITER/Jagamara campus (southwest), City core (Master Canteen, Rajmahal, Kalpana) centre,
#           Khandagiri west, SUM Hospital west-central, Infocity/Patia far north (IT corridor)
STOPS = [
    {"id": "S01", "name": "SOA Main Gate", "lat": 20.2530, "lng": 85.8015, "accessible": True, "zone": "campus"},
    {"id": "S02", "name": "ITER Campus", "lat": 20.2503, "lng": 85.8000, "accessible": True, "zone": "campus"},  # Mapcarta 20.2503,85.80003
    {"id": "S03", "name": "SUM Hospital", "lat": 20.2829, "lng": 85.7696, "accessible": True, "zone": "west"},  # Covistan 20.2829,85.7696 Kalinga Nagar
    {"id": "S04", "name": "Khandagiri Square", "lat": 20.2625, "lng": 85.7820, "accessible": False, "zone": "west"},  # IndiaMapia 20.26248,85.78203
    {"id": "S05", "name": "Campus Hostel Block", "lat": 20.2525, "lng": 85.8025, "accessible": True, "zone": "campus"},
    {"id": "S06", "name": "Infocity Square", "lat": 20.3447, "lng": 85.8038, "accessible": True, "zone": "north"},  # LatLong 20.344744,85.803818
    {"id": "S07", "name": "Patia Station", "lat": 20.3588, "lng": 85.8333, "accessible": False, "zone": "north"},  # LatLong 20.3588,85.8332
    {"id": "S08", "name": "Master Canteen", "lat": 20.2683, "lng": 85.8408, "accessible": True, "zone": "central"},  # Wikimapia 20°16'6N 85°50'27E
    {"id": "S09", "name": "Rajmahal Square", "lat": 20.2617, "lng": 85.8366, "accessible": True, "zone": "central"},  # Mapcarta 20.261668,85.83664
    {"id": "S10", "name": "Kalpana Square", "lat": 20.2395, "lng": 85.8430, "accessible": False, "zone": "south"},  # south of Rajmahal - Odisha centre
    {"id": "S11", "name": "ITER Workshop", "lat": 20.2495, "lng": 85.7975, "accessible": True, "zone": "campus"},
    {"id": "S12", "name": "Library Junction", "lat": 20.2518, "lng": 85.8030, "accessible": True, "zone": "campus"},
]

ROUTES = [
    {"id": "R-A", "name": "Campus Loop", "color": "#00D9FF", "stops": ["S01","S11","S02","S12","S05","S01"], "headway": 8, "capacity": 40},
    {"id": "R-B", "name": "City Express", "color": "#7C3AED", "stops": ["S02","S04","S03","S08","S09","S10","S09","S08","S03","S04","S02"], "headway": 12, "capacity": 50},
    {"id": "R-C", "name": "Tech Corridor", "color": "#10B981", "stops": ["S08","S01","S06","S07","S06","S01","S08"], "headway": 15, "capacity": 35},
]

# Build graph
G = nx.Graph()
for s in STOPS:
    G.add_node(s["id"], **s)
# edges with distance (haversine approx) + travel time
def hav_km(a,b):
    R=6371
    dlat=math.radians(b["lat"]-a["lat"]); dlng=math.radians(b["lng"]-a["lng"])
    x=math.sin(dlat/2)**2 + math.cos(math.radians(a["lat"]))*math.cos(math.radians(b["lat"]))*math.sin(dlng/2)**2
    return 2*R*math.asin(math.sqrt(x))

STOP_MAP={s["id"]:s for s in STOPS}
EDGES=[]
for r in ROUTES:
    for i in range(len(r["stops"])-1):
        u=r["stops"][i]; v=r["stops"][i+1]
        if G.has_edge(u,v): continue
        km=hav_km(STOP_MAP[u], STOP_MAP[v])
        # avg speed 22 km/h campus, 28 city
        speed=22 if r["id"]=="R-A" else 26
        minutes=max(2, round(km/speed*60))
        G.add_edge(u,v, distance=round(km,2), time=minutes, route=r["id"])
        EDGES.append({"from":u,"to":v,"distance":round(km,2),"time":minutes,"route":r["id"]})

# ─── Live Twin State ────────────────────────────────────────────────────────
SIM_START = datetime(2026,8,20,7,0,0)
sim_minutes = 0  # elapsed since SIM_START
sim_speed = 1
sim_running = True
disruptions: List[Dict[str,Any]] = []  # injected events
vehicles: List[Dict[str,Any]] = []
energy_kwh_today = 128.4

def init_vehicles():
    global vehicles
    vehicles=[]
    vid=1
    for r in ROUTES:
        count = 3 if r["id"]=="R-A" else 2
        for k in range(count):
            # spread along route
            idx = (k * len(r["stops"]) // count) % (len(r["stops"])-1)
            vehicles.append({
                "id": f"V{vid:02d}",
                "routeId": r["id"],
                "routeName": r["name"],
                "capacity": r["capacity"],
                "stopIndex": idx,
                "progress": random.random()*0.6,  # 0-1 along segment
                "occupancy": random.randint(25,65),
                "occupancyPct": 0,
                "delayMin": random.randint(0,2),
                "status": "on-time",
                "speed": random.uniform(18,28),
                "lat": 0, "lng": 0,
                "nextStop": r["stops"][idx+1] if idx+1 < len(r["stops"]) else r["stops"][0],
                "accessible": True if vid%2==1 else False,
            })
            vid+=1
    update_vehicle_positions()

def update_vehicle_positions():
    for v in vehicles:
        r = next(x for x in ROUTES if x["id"]==v["routeId"])
        stops = r["stops"]
        idx = v["stopIndex"] % (len(stops)-1)
        s_from = STOP_MAP[stops[idx]]
        s_to = STOP_MAP[stops[idx+1 if idx+1 < len(stops) else 0]]
        p = v["progress"]
        v["lat"] = s_from["lat"] + (s_to["lat"]-s_from["lat"])*p
        v["lng"] = s_from["lng"] + (s_to["lng"]-s_from["lng"])*p
        v["occupancyPct"] = round(v["occupancy"]/v["capacity"]*100)
        # status
        if v["delayMin"] >= 6: v["status"]="disrupted"
        elif v["delayMin"] >= 3: v["status"]="delayed"
        elif v["occupancyPct"] > 85: v["status"]="crowded"
        else: v["status"]="on-time"

init_vehicles()
# small history for chart
crowd_history: List[Dict[str,Any]] = []

# ─── Simulation tick ───────────────────────────────────────────────────────
def sim_tick():
    global sim_minutes, energy_kwh_today
    now = SIM_START + timedelta(minutes=sim_minutes)
    hour = now.hour + now.minute/60

    # time-of-day demand curve (peaks 8-10, 17-19)
    def demand_factor(h):
        if 8 <= h <= 10: return 1.6
        if 17 <= h <= 19: return 1.5
        if 12 <= h <= 14: return 1.2
        if 7 <= h < 8: return 0.9
        if 20 <= h <= 22: return 0.8
        return 0.6

    df = demand_factor(hour)
    # event multiplier
    event_mult=1.0
    for d in disruptions:
        if d["active"]:
            if d["type"] in ["festival","exam"]:
                event_mult+=0.6
            if d["type"]=="road_block":
                event_mult+=0.2

    for v in vehicles:
        # move progress: speed dependent, ~ 0.08 per minute per segment
        base = 0.12 if v["routeId"]=="R-A" else 0.09
        # disruption slows
        slowed=False
        for d in disruptions:
            if d["active"] and set([v["nextStop"]]).intersection(set(d.get("affectedStops",[]))):
                base*=0.35
                slowed=True
                if random.random()<0.04:
                    v["delayMin"]+=1
        v["progress"]+= base * sim_speed * random.uniform(0.85,1.15)
        if v["progress"]>=1:
            v["progress"]=0
            r = next(x for x in ROUTES if x["id"]==v["routeId"])
            v["stopIndex"]=(v["stopIndex"]+1) % (len(r["stops"])-1)
            r_stops=r["stops"]
            v["nextStop"]=r_stops[(v["stopIndex"]+1) % len(r_stops)]
            # boarding/alighting
            alight = random.randint(2, max(3, int(v["occupancy"]*0.25)))
            board = int(random.gauss(6*df*event_mult, 2))
            board=max(0, board)
            if slowed: board=max(0, board-1)
            v["occupancy"]=max(5, min(v["capacity"]+8, v["occupancy"] - alight + board))
            # natural delay recovery
            if v["delayMin"]>0 and random.random()<0.25 and not slowed:
                v["delayMin"]=max(0, v["delayMin"]-1)

        # random small occupancy drift
        if random.random()<0.3:
            v["occupancy"]=max(5, min(v["capacity"]+5, v["occupancy"]+random.randint(-2,2)))

    update_vehicle_positions()
    sim_minutes+= 1 * sim_speed
    energy_kwh_today += len(vehicles)*0.18 * sim_speed  # pseudo

    # keep crowd history (every 5 min)
    if sim_minutes % 3==0:
        crowd_history.append({"t": sim_minutes, "avgOccupancy": round(sum(v["occupancyPct"] for v in vehicles)/len(vehicles),1)})
        if len(crowd_history)>120:
            crowd_history.pop(0)

# ─── Predictions ───────────────────────────────────────────────────────────
def predict_crowding(horizon=60):
    now = SIM_START + timedelta(minutes=sim_minutes)
    preds=[]
    for s in STOPS:
        base = random.randint(35,65)
        # stops near campus higher during peak
        if s["id"] in ["S02","S05","S12"] and 8 <= now.hour <=10:
            base+=18
        # apply disruptions
        mult=1
        for d in disruptions:
            if d["active"] and s["id"] in d.get("affectedStops",[]):
                mult+=0.35
        p15 = min(98, int(base*mult + random.randint(-8,10) + 4))
        p30 = min(98, int(p15 + random.randint(-5,12)))
        p60 = min(98, int(p30 + random.randint(-6,8)))
        preds.append({"stopId": s["id"], "stopName": s["name"], "current": base, "p15": p15, "p30": p30, "p60": p60, "accessible": s["accessible"]})
    return preds

def predict_disruption():
    res=[]
    for e in EDGES:
        risk=random.uniform(0.05,0.25)
        reason="Normal flow"
        # increase if near disruption
        for d in disruptions:
            if d["active"] and (e["from"] in d.get("affectedStops",[]) or e["to"] in d.get("affectedStops",[])):
                risk=random.uniform(0.62,0.92)
                reason= d["type"].replace("_"," ").title() + " impact"
                break
        # random spike
        if random.random()<0.06:
            risk=random.uniform(0.45,0.75)
            reason="Speed anomaly detected"
        if risk>0.4:
            res.append({"segment": f"{e['from']}-{e['to']}", "from": e["from"], "to": e["to"], "risk": round(risk,2), "reason": reason, "route": e["route"]})
    res.sort(key=lambda x: x["risk"], reverse=True)
    return res

# ─── Impact calc ───────────────────────────────────────────────────────────
def calc_impact(baseline, scenario):
    # baseline/scenario are dicts with avgDelay, safety, energy
    delay_saved = baseline["avgDelay"] - scenario["avgDelay"]
    safety_delta = scenario["safety"] - baseline["safety"]
    energy_delta = scenario["energy"] - baseline["energy"]
    # verdict
    score = delay_saved*2 + safety_delta*0.8 - (energy_delta*0.5 if energy_delta>0 else energy_delta*0.2)
    recommendation = "Recommended" if score>3 else "Marginal" if score>0 else "Not recommended"
    return {
        "baseline": baseline,
        "scenario": scenario,
        "delta": {"delay": round(delay_saved,1), "safety": round(safety_delta,1), "energy": round(energy_delta,1)},
        "recommendation": recommendation,
        "score": round(score,1)
    }

def current_metrics():
    avg_delay = round(sum(v["delayMin"] for v in vehicles)/len(vehicles),1)
    avg_occ = sum(v["occupancyPct"] for v in vehicles)/len(vehicles)
    safety = max(35, min(98, round(100 - (max(0, avg_occ-60)*0.8) - (avg_delay*3))))
    return {"avgDelay": avg_delay, "safety": safety, "energy": round(energy_kwh_today,1), "avgOccupancy": round(avg_occ,1)}

# ─── API Models ────────────────────────────────────────────────────────────
class WhatIfRequest(BaseModel):
    type: str  # add_bus | reroute | headway | close_stop
    routeId: Optional[str]=None
    stopId: Optional[str]=None
    value: Optional[float]=None  # headway minutes or bus count
    divertFrom: Optional[str]=None
    divertTo: Optional[str]=None

class RerouteRequest(BaseModel):
    fromStop: str
    toStop: str
    accessibleOnly: bool=False
    avoidDisrupted: bool=True

class InjectRequest(BaseModel):
    type: str  # festival | road_block | breakdown | exam | weather
    affectedStops: List[str]
    durationMin: int=30
    severity: str="medium"

# ─── Routes ─────────────────────────────────────────────────────────────────
@app.get("/api/health")
def health():
    return {"status":"ok","time": (SIM_START + timedelta(minutes=sim_minutes)).isoformat(), "vehicles": len(vehicles)}

@app.get("/api/network")
def network():
    return {"stops": STOPS, "routes": ROUTES, "edges": EDGES, "graph": {"nodes": len(STOPS), "edges": len(EDGES)}}

@app.get("/api/state")
def state():
    now = SIM_START + timedelta(minutes=sim_minutes)
    return {
        "simTime": now.isoformat(),
        "simMinutes": sim_minutes,
        "running": sim_running,
        "speed": sim_speed,
        "vehicles": vehicles,
        "disruptions": disruptions,
        "metrics": current_metrics(),
        "crowdHistory": crowd_history[-40:],
    }

@app.post("/api/simulation/tick")
def tick(steps: int=1):
    for _ in range(max(1, min(steps, 30))):
        sim_tick()
    return {"simMinutes": sim_minutes, "vehicles": vehicles}

@app.post("/api/simulation/speed")
def set_speed(speed: int=1):
    global sim_speed
    sim_speed = max(1, min(speed, 30))
    return {"speed": sim_speed}

@app.post("/api/simulation/toggle")
def toggle():
    global sim_running
    sim_running = not sim_running
    return {"running": sim_running}

@app.post("/api/simulation/reset")
def reset():
    global sim_minutes, disruptions, energy_kwh_today, crowd_history
    sim_minutes=0
    disruptions=[]
    energy_kwh_today=128.4
    crowd_history=[]
    init_vehicles()
    return {"ok": True, "simMinutes": 0}

@app.post("/api/simulation/inject")
def inject(req: InjectRequest):
    d={
        "id": f"D{len(disruptions)+1:02d}",
        "type": req.type,
        "affectedStops": req.affectedStops,
        "durationMin": req.durationMin,
        "severity": req.severity,
        "active": True,
        "injectedAt": sim_minutes,
        "label": req.type.replace("_"," ").title(),
    }
    disruptions.append(d)
    # immediately affect vehicles near those stops
    for v in vehicles:
        if v["nextStop"] in req.affectedStops:
            v["delayMin"] += random.randint(2,5)
    update_vehicle_positions()
    return {"disruption": d, "all": disruptions}

@app.post("/api/simulation/clear")
def clear_disruptions():
    global disruptions
    for d in disruptions: d["active"]=False
    disruptions=[]
    for v in vehicles:
        if v["delayMin"]>3: v["delayMin"]-=2
    update_vehicle_positions()
    return {"ok": True}

@app.get("/api/predict/crowding")
def crowding(horizon: int=60):
    return {"horizon": horizon, "simTime": (SIM_START + timedelta(minutes=sim_minutes)).isoformat(), "predictions": predict_crowding(horizon)}

@app.get("/api/predict/disruption")
def disruption():
    return {"simTime": (SIM_START + timedelta(minutes=sim_minutes)).isoformat(), "risks": predict_disruption()}

@app.post("/api/simulation/what-if")
def what_if(req: WhatIfRequest):
    baseline = current_metrics()
    # simulate effect without mutating real state - compute scenario metrics
    scenario = dict(baseline)
    note=""
    if req.type=="add_bus":
        # adding bus reduces avg delay and occupancy but increases energy
        scenario["avgDelay"]=max(0.5, baseline["avgDelay"]*0.68)
        scenario["avgOccupancy"]=max(32, baseline["avgOccupancy"]*0.78)
        scenario["safety"]=min(97, baseline["safety"]+8)
        scenario["energy"]=round(baseline["energy"]+ 12.4,1)
        note=f"Added 1 bus to {req.routeId or 'R-A'} - headway improves"
    elif req.type=="reroute":
        scenario["avgDelay"]=max(0.8, baseline["avgDelay"]*0.62)
        scenario["safety"]=min(96, baseline["safety"]+5)
        scenario["energy"]=round(baseline["energy"]+ 4.2,1)
        scenario["avgOccupancy"]=max(35, baseline["avgOccupancy"]*0.88)
        note=f"Rerouted around {req.divertFrom or 'S03'}→{req.divertTo or 'S08'} - avoids blocked segment"
    elif req.type=="headway":
        new_hw = req.value or 5
        factor = new_hw / 8  # lower headway = better
        scenario["avgDelay"]=max(0.6, baseline["avgDelay"]* (0.7 + factor*0.1))
        scenario["avgOccupancy"]=max(30, baseline["avgOccupancy"]* (0.8 + factor*0.05))
        scenario["safety"]=min(96, baseline["safety"]+ (6 if new_hw<8 else -2))
        scenario["energy"]=round(baseline["energy"]+ (10 if new_hw<8 else -6),1)
        note=f"Headway changed to {new_hw} min"
    elif req.type=="close_stop":
        scenario["avgDelay"]=round(baseline["avgDelay"]*0.92,1)
        scenario["avgOccupancy"]=round(min(92, baseline["avgOccupancy"]*1.08),1)
        scenario["safety"]=max(40, baseline["safety"]-4)
        scenario["energy"]=round(baseline["energy"]-2.1,1)
        note=f"Closed {req.stopId} - saves time but crowds neighbours"
    else:
        note="Unknown scenario"

    impact = calc_impact(baseline, scenario)
    impact["note"]=note
    impact["scenarioType"]=req.type
    return impact

@app.post("/api/reroute")
def reroute(req: RerouteRequest):
    # use graph for shortest path
    try:
        if req.fromStop == req.toStop:
            return {"error": "From and To are the same - pick different stops", "alternatives": []}
        if req.fromStop not in G or req.toStop not in G:
            return {"error": f"Stop not found: {req.fromStop} or {req.toStop}", "alternatives": []}
        # optionally remove disrupted edges
        H = G.copy()
        if req.avoidDisrupted:
            active_disrupted = set()
            for d in disruptions:
                if d["active"]:
                    active_disrupted.update(d["affectedStops"])
            # remove edges touching disrupted stops (for alt path)
            # keep one alternative by not removing all - remove most risky
            to_remove=[]
            for u,v in H.edges():
                if u in active_disrupted and v in active_disrupted:
                    to_remove.append((u,v))
            H.remove_edges_from(to_remove)

        # filter accessible nodes if needed
        if req.accessibleOnly:
            non_acc = [s["id"] for s in STOPS if not s["accessible"]]
            H.remove_nodes_from([n for n in non_acc if n not in [req.fromStop, req.toStop]])

        path = nx.shortest_path(H, source=req.fromStop, target=req.toStop, weight="time")
        alt_path=None
        try:
            # second shortest via k-shortest (simple: remove one edge of first path)
            if len(path)>2:
                H2=H.copy()
                H2.remove_edge(path[1], path[2])
                alt_path = nx.shortest_path(H2, source=req.fromStop, target=req.toStop, weight="time")
        except: pass

        def path_stats(p):
            dist=sum(H.get_edge_data(p[i],p[i+1])["distance"] for i in range(len(p)-1)) if len(p)>1 else 0
            mins=sum(H.get_edge_data(p[i],p[i+1])["time"] for i in range(len(p)-1)) if len(p)>1 else 0
            acc=all(STOP_MAP[n]["accessible"] for n in p)
            # estimate occupancy of that corridor
            load=int(sum(random.randint(35,75) for _ in p)/len(p)) if p else 0
            return {"path": p, "pathNames": [STOP_MAP[n]["name"] for n in p], "distanceKm": round(dist,2), "etaMin": mins, "accessible": acc, "estLoadPct": load}

        alts=[path_stats(path)]
        if alt_path and alt_path!=path:
            alts.append(path_stats(alt_path))
        # rank by eta + accessibility bonus
        alts.sort(key=lambda x: x["etaMin"] - (2 if x["accessible"] else 0))
        return {"from": req.fromStop, "to": req.toStop, "alternatives": alts, "disruptedAvoided": req.avoidDisrupted}
    except nx.NetworkXNoPath:
        return {"error": "No accessible path found - try disabling accessible filter.", "alternatives": []}
    except Exception as e:
        return {"error": str(e), "alternatives": []}

@app.get("/api/impact")
def impact_summary():
    m=current_metrics()
    # compare to baseline ideal (no delay, 50% occ)
    ideal={"avgDelay": 1.0, "safety": 94, "energy": 120, "avgOccupancy": 48}
    delay_person_min = round(m["avgDelay"] * sum(v["occupancy"] for v in vehicles))
    return {"current": m, "ideal": ideal, "personMinLost": delay_person_min, "disruptionsActive": len([d for d in disruptions if d["active"]])}

# ─── Background ticker ──────────────────────────────────────────────────────
@app.on_event("startup")
async def start_ticker():
    async def loop():
        while True:
            if sim_running:
                sim_tick()
                # deactivate old disruptions
                for d in disruptions:
                    if d["active"] and sim_minutes - d["injectedAt"] > d["durationMin"]:
                        d["active"]=False
            await asyncio.sleep(1.5)
    asyncio.create_task(loop())

# ─── WebSocket live ─────────────────────────────────────────────────────────
@app.websocket("/ws/live")
async def ws_live(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            await ws.send_json({
                "simTime": (SIM_START + timedelta(minutes=sim_minutes)).isoformat(),
                "simMinutes": sim_minutes,
                "vehicles": vehicles,
                "disruptions": disruptions,
                "metrics": current_metrics(),
            })
            await asyncio.sleep(1.2)
    except WebSocketDisconnect:
        pass
    except: 
        try: await ws.close()
        except: pass
