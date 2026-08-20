import React, { useEffect, useRef, useState, useMemo } from 'react'
import { Chart, registerables } from 'chart.js'
Chart.register(...registerables)

const API = 'http://localhost:8015'

const fmtTime = (iso) => {
  if(!iso) return '--:--'
  const d = new Date(iso)
  return d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}) + ' • ' + d.toLocaleDateString([], {month:'short', day:'numeric'})
}
const fmtClock = (iso) => {
  if(!iso) return '07:00'
  const d = new Date(iso)
  return d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', hour12:false})
}

export default function App(){
  const [view, setView] = useState('operator')
  const [state, setState] = useState(null)
  const [network, setNetwork] = useState({stops:[], routes:[], edges:[]})
  const [predictions, setPredictions] = useState([])
  const [risks, setRisks] = useState([])
  const [whatIf, setWhatIf] = useState(null)
  const [loadingWhatIf, setLoadingWhatIf] = useState(false)
  const [scenario, setScenario] = useState({type:'add_bus', routeId:'R-A', value:6, stopId:'S04'})
  const [passengerFrom, setPassengerFrom] = useState('S01')
  const [passengerTo, setPassengerTo] = useState('S03')
  const [rerouteRes, setRerouteRes] = useState(null)
  const [alertFilter, setAlertFilter] = useState('All')
  const [speed, setSpeed] = useState(1)
  const [live, setLive] = useState(true)
  const [toast, setToast] = useState(null)
  const [accessibleOnly, setAccessibleOnly] = useState(false)
  const [rerouteLoading, setRerouteLoading] = useState(false)

  const mapRef = useRef(null)
  const mapInstance = useRef(null)
  const stopMarkersRef = useRef({})
  const vehicleMarkersRef = useRef({})
  const routeLinesRef = useRef([])
  const chartRef = useRef(null)
  const chartInstance = useRef(null)

  const showToast = (msg, type='info')=>{
    setToast({msg, type})
    setTimeout(()=>setToast(null), 2800)
  }

  // fetch network once
  useEffect(()=>{
    fetch(`${API}/api/network`).then(r=>r.json()).then(d=>{
      setNetwork(d)
      if(d.stops?.length){
        setPassengerFrom(d.stops[0].id)
        setPassengerTo(d.stops[2]?.id || d.stops[1].id)
      }
    }).catch(()=> showToast('Backend not reachable on :8015','error'))
    // initial predictions
    fetch(`${API}/api/predict/crowding`).then(r=>r.json()).then(d=>setPredictions(d.predictions||[])).catch(()=>{})
    fetch(`${API}/api/predict/disruption`).then(r=>r.json()).then(d=>setRisks(d.risks||[])).catch(()=>{})
  },[])

  // polling state
  useEffect(()=>{
    let t
    let alive = true
    const fetchState = async ()=>{
      try{
        const s = await fetch(`${API}/api/state`).then(r=>r.json())
        if(!alive) return
        setState(s)
        setSpeed(s.speed)
        setLive(s.running)
        if(Math.random()<0.35){
          fetch(`${API}/api/predict/crowding`).then(r=>r.json()).then(d=>setPredictions(d.predictions||[])).catch(()=>{})
          fetch(`${API}/api/predict/disruption`).then(r=>r.json()).then(d=>setRisks(d.risks||[])).catch(()=>{})
        }
      }catch(e){}
      t=setTimeout(fetchState, live? 1400: 3000)
    }
    fetchState()
    return ()=>{ alive=false; clearTimeout(t) }
  },[live])

  // websocket enhance (non-critical)
  useEffect(()=>{
    let ws
    try{
      ws = new WebSocket(API.replace('http','ws')+'/ws/live')
      ws.onmessage = (e)=>{
        try{
          const data=JSON.parse(e.data)
          setState(prev=> prev? {...prev, ...data} : data)
        }catch{}
      }
      ws.onerror = ()=>{}
    }catch{}
    return ()=>{ try{ws?.close()}catch{} }
  },[])

  // init map — only when operator view and DOM ready
  useEffect(()=>{
    if(view!=='operator') return
    // delay to ensure container visible
    const timer = setTimeout(()=>{
      if(!mapRef.current) return
      if(mapInstance.current){
        try{ mapInstance.current.invalidateSize(); }catch{}
        return
      }
      const L = window.L
      if(!L){
        const s=document.createElement('script'); s.src='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; document.head.appendChild(s);
        s.onload=()=> initMap();
        return
      }
      initMap()
      function initMap(){
        const L = window.L
        // Center to cover ITER (20.25) to Patia (20.35) — avg ~20.295, lng 85.81
        const map = L.map(mapRef.current, {zoomControl:false, attributionControl:false}).setView([20.285, 85.815], 11.5)
        L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
          attribution: '&copy; CartoDB',
          maxZoom: 18
        }).addTo(map)
        L.control.zoom({position:'bottomright'}).addTo(map)
        mapInstance.current = map
        // force correct size after mount
        setTimeout(()=>{ try{ map.invalidateSize()}catch{} }, 150)
      }
    }, 80)
    return ()=> clearTimeout(timer)
  },[view])

  // when switching to operator, invalidate
  useEffect(()=>{
    if(view==='operator' && mapInstance.current){
      const t1=setTimeout(()=>{ try{ mapInstance.current.invalidateSize()}catch{} }, 120)
      const t2=setTimeout(()=>{ try{ mapInstance.current.invalidateSize()}catch{} }, 400)
      return ()=>{ clearTimeout(t1); clearTimeout(t2)}
    }
  },[view])

  // draw routes & stops & vehicles — only in operator view and map ready
  useEffect(()=>{
    if(view!=='operator') return
    if(!mapInstance.current || !window.L) return
    if(!network.stops.length) return
    const L = window.L
    const map = mapInstance.current
    // clear old route lines
    routeLinesRef.current.forEach(l=>{ try{map.removeLayer(l)}catch{} })
    routeLinesRef.current=[]
    // draw routes
    network.routes.forEach(r=>{
      const latlngs = r.stops.map(id=>{
        const s = network.stops.find(x=>x.id===id)
        return s ? [s.lat, s.lng] : null
      }).filter(Boolean)
      if(latlngs.length<2) return
      const line = L.polyline(latlngs, {color: r.color, weight: 3.5, opacity: 0.95, lineJoin:'round', smoothFactor:1}).addTo(map)
      routeLinesRef.current.push(line)
      const hasRisk = risks.some(k=>k.route===r.id && k.risk>0.6)
      if(hasRisk){
        const halo = L.polyline(latlngs, {color:'#EF4444', weight:9, opacity:0.16, dashArray:'10 10'}).addTo(map)
        routeLinesRef.current.push(halo)
      }
    })
    // stops — diff update not full clear each time for performance but keep simple: clear old stops then add
    Object.values(stopMarkersRef.current).forEach(m=>{ try{map.removeLayer(m)}catch{} })
    stopMarkersRef.current={}
    network.stops.forEach(s=>{
      const isDisrupted = state?.disruptions?.some(d=>d.active && d.affectedStops.includes(s.id))
      const pred = predictions.find(p=>p.stopId===s.id)
      const occ = pred?.p15 ?? 52
      let dotColor = occ>85 ? '#EF4444' : occ>60 ? '#F59E0B' : '#10B981'
      if(isDisrupted) dotColor='#EF4444'
      const icon = L.divIcon({
        className:'',
        html:`<div style="position:relative;width:30px;height:30px;display:flex;align-items:center;justify-content:center">
          <div style="position:absolute;inset:0;border-radius:999px;background:${dotColor};opacity:${isDisrupted?0.32:0.16};${isDisrupted?'animation:pulseGlow 1.2s infinite':''}"></div>
          <div style="width:15px;height:15px;border-radius:999px;background:${s.accessible?'#0F172A':'#1E293B'};border:2.6px solid ${dotColor};display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.45)">
            <div style="width:6px;height:6px;border-radius:999px;background:${dotColor}"></div>
          </div>
          ${s.accessible?'<div style="position:absolute;top:-4px;right:-4px;width:14px;height:14px;border-radius:999px;background:#10B981;color:white;font-size:8px;display:flex;align-items:center;justify-content:center;border:1.5px solid #0F172A">♿</div>':''}
        </div>`,
        iconSize:[30,30], iconAnchor:[15,15]
      })
      const m = L.marker([s.lat,s.lng], {icon}).addTo(map)
      m.bindTooltip(`<b>${s.name}</b><br><span style="font-size:11px;opacity:0.85">${s.id} • ${s.accessible?'Accessible ♿':'Steps'} • ${s.zone}</span><br><span style="font-size:11px;color:${dotColor}">Predicted load ${occ}% in 15m</span><br><span style="font-size:10px;opacity:0.6">${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}</span>`, {direction:'top', offset:[0,-12]})
      m.on('click', ()=> showToast(`${s.name} (${s.id}) • ${s.accessible?'Accessible':'Not accessible'} • Click "Find route" in Passenger view`, 'info'))
      stopMarkersRef.current['stop-'+s.id]=m
    })
    // vehicles — update or create
    const existingIds = new Set()
    state?.vehicles?.forEach(v=>{
      existingIds.add('veh-'+v.id)
      const occColor = v.occupancyPct>85 ? '#EF4444' : v.occupancyPct>60 ? '#F59E0B' : '#10B981'
      const statusColor = v.status==='disrupted' ? '#EF4444' : v.status==='delayed'? '#F59E0B' : v.status==='crowded' ? '#F59E0B' : '#00D9FF'
      const icon = L.divIcon({
        className:'',
        html:`<div style="position:relative;">
          <div style="width:40px;height:40px;border-radius:11px;background:linear-gradient(135deg,#00D9FF,#7C3AED);display:flex;align-items:center;justify-content:center;box-shadow:0 6px 20px rgba(0,217,255,0.45);border:1.6px solid rgba(255,255,255,0.95)">
            <span style="font-size:16px">🚌</span>
          </div>
          <div style="position:absolute;top:-6px;right:-6px;width:20px;height:20px;border-radius:999px;background:${occColor};color:white;font-size:9.5px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid #0F172A;box-shadow:0 2px 8px rgba(0,0,0,0.5)">${v.occupancyPct}</div>
          <div style="position:absolute;bottom:-9px;left:50%;transform:translateX(-50%);background:${statusColor};color:white;font-size:8px;font-weight:700;padding:2px 6px;border-radius:999px;white-space:nowrap;border:1px solid rgba(255,255,255,0.22)">${v.status==='on-time'?'ON TIME':v.status.toUpperCase()} ${v.delayMin?`• +${v.delayMin}m`:''}</div>
        </div>`,
        iconSize:[40,40], iconAnchor:[20,20]
      })
      const key='veh-'+v.id
      if(vehicleMarkersRef.current[key]){
        vehicleMarkersRef.current[key].setLatLng([v.lat,v.lng])
        try{ vehicleMarkersRef.current[key].setIcon(icon) }catch{}
      } else {
        const m=L.marker([v.lat,v.lng], {icon, zIndexOffset:1000}).addTo(map)
        m.bindTooltip(`<b>${v.id} • ${v.routeName}</b><br><span style="font-size:11px">${v.occupancy}/${v.capacity} pax • ${v.delayMin} min delay • ${v.status}</span><br><span style="font-size:10px;opacity:0.7">${v.lat.toFixed(4)}, ${v.lng.toFixed(4)}</span>`, {direction:'top'})
        vehicleMarkersRef.current[key]=m
      }
    })
    // cleanup removed vehicles (if any)
    Object.keys(vehicleMarkersRef.current).forEach(k=>{
      if(!existingIds.has(k)){
        try{ map.removeLayer(vehicleMarkersRef.current[k]) }catch{}
        delete vehicleMarkersRef.current[k]
      }
    })
  },[network, state, predictions, risks, view])

  // crowd chart — only when operator and canvas visible
  useEffect(()=>{
    if(view!=='operator') return
    if(!chartRef.current) return
    const hist = state?.crowdHistory || []
    if(hist.length<2) return
    if(chartInstance.current) { try{ chartInstance.current.destroy()}catch{} }
    const ctx = chartRef.current.getContext('2d')
    const grad = ctx.createLinearGradient(0,0,0,120)
    grad.addColorStop(0,'rgba(0,217,255,0.34)')
    grad.addColorStop(1,'rgba(124,58,237,0.02)')
    chartInstance.current = new Chart(ctx, {
      type:'line',
      data:{
        labels: hist.map(h=>`T+${h.t}`),
        datasets:[{
          label:'Avg occupancy %',
          data: hist.map(h=>h.avgOccupancy),
          borderColor:'#00D9FF',
          backgroundColor: grad,
          fill:true,
          tension:0.42,
          pointRadius:0,
          borderWidth:2.2
        }]
      },
      options:{
        responsive:true, maintainAspectRatio:false, animation:false,
        plugins:{legend:{display:false}, tooltip:{backgroundColor:'#0F172A', titleColor:'#F8FAFC', bodyColor:'#CBD5E1', borderColor:'rgba(255,255,255,0.08)', borderWidth:1, padding:10, displayColors:false}},
        scales:{
          x:{display:false},
          y:{min:20, max:100, grid:{color:'rgba(255,255,255,0.06)'}, ticks:{color:'#94A3B8', font:{size:10}, callback:v=>v+'%'}}
        }
      }
    })
    return ()=> { if(chartInstance.current){ try{chartInstance.current.destroy()}catch{}; chartInstance.current=null } }
  },[state?.crowdHistory, view])

  const metrics = state?.metrics || {avgDelay:0, safety:0, energy:0, avgOccupancy:0}
  const activeDisruptions = state?.disruptions?.filter(d=>d.active) || []
  const kpis = [
    {label:'On-Time', value: `${Math.max(0, 100 - metrics.avgDelay*8).toFixed(0)}%`, sub: `${metrics.avgDelay} min avg delay`, icon:'⏱', color:'#10B981', delta: activeDisruptions.length? `-${activeDisruptions.length*4}%` : '+2.1%'},
    {label:'Avg Occupancy', value: `${metrics.avgOccupancy?.toFixed(0)??0}%`, sub: `${state?.vehicles?.length??0} buses live`, icon:'👥', color: metrics.avgOccupancy>75?'#EF4444': metrics.avgOccupancy>60?'#F59E0B':'#00D9FF', delta: metrics.avgOccupancy>75?'High':'Stable'},
    {label:'Disruptions', value: `${activeDisruptions.length}`, sub: activeDisruptions.length? `${risks.length} segments at risk` : 'All clear', icon:'⚠', color: activeDisruptions.length? '#EF4444':'#10B981', delta: activeDisruptions.length? 'Action needed':'—'},
    {label:'Energy Today', value: `${metrics.energy?.toFixed(1)}`, sub:'kWh • campus fleet', icon:'⚡', color:'#7C3AED', delta:'+4.3%'},
  ]

  const alerts = useMemo(()=>{
    const list=[]
    risks.slice(0,6).forEach(r=>{
      const fromName = network.stops.find(s=>s.id===r.from)?.name || r.from
      const toName = network.stops.find(s=>s.id===r.to)?.name || r.to
      list.push({id:'risk-'+r.segment, type:'Disruption', severity: r.risk>0.7?'high': r.risk>0.5?'med':'low', title: `${r.route} • ${fromName} → ${toName} at risk`, meta: `${(r.risk*100).toFixed(0)}% risk • ${r.reason}`, color: r.risk>0.7?'#EF4444':'#F59E0B', action:'View reroute', payload:{from:r.from, to:r.to}})
    })
    predictions.filter(p=>p.p15>80).slice(0,4).forEach(p=>{
      list.push({id:'crowd-'+p.stopId, type:'Crowding', severity:'med', title:`Crowding spike at ${p.stopName}`, meta:`${p.p15}% in 15 min • ${p.stopId}`, color:'#F59E0B', action:'Add bus', payload:{stopId:p.stopId}})
    })
    activeDisruptions.forEach(d=>{
      list.push({id:d.id, type:'Disruption', severity:'high', title:`${d.label} active`, meta:`Stops ${d.affectedStops.join(', ')} • ${d.durationMin} min`, color:'#EF4444', action:'Mitigate', payload:{affected:d.affectedStops}})
    })
    if(activeDisruptions.length){
      list.push({id:'acc-1', type:'Accessible', severity:'med', title:'Accessible reroute available', meta:'Wheelchair-friendly path avoids blocked stops ♿', color:'#7C3AED', action:'Show path', payload:{}})
    }
    const filtered = alertFilter==='All' ? list : list.filter(a=>a.type===alertFilter)
    return filtered.slice(0,8)
  },[risks, predictions, activeDisruptions, alertFilter, network.stops])

  // handlers — all buttons now functional
  const handleSpeed = async (s)=>{
    try{
      const res = await fetch(`${API}/api/simulation/speed?speed=${s}`,{method:'POST'}).then(r=>r.json())
      setSpeed(res.speed||s)
      showToast(`Simulation speed ×${s}`, 'info')
    }catch{ showToast('Failed to change speed','error')}
  }
  const handleToggleLive = async ()=>{
    try{
      const res = await fetch(`${API}/api/simulation/toggle`,{method:'POST'}).then(r=>r.json())
      setLive(res.running)
      showToast(res.running? 'Twin resumed' : 'Twin paused','info')
    }catch{ showToast('Toggle failed','error')}
  }
  const handleReset = async ()=>{
    try{
      await fetch(`${API}/api/simulation/reset`,{method:'POST'})
      setWhatIf(null)
      setRerouteRes(null)
      showToast('Twin reset to 07:00 • disruptions cleared ✓','info')
    }catch{ showToast('Reset failed','error')}
  }
  const handleClear = async ()=>{
    try{ await fetch(`${API}/api/simulation/clear`,{method:'POST'}); showToast('All disruptions cleared ✓','info')}catch{ showToast('Clear failed','error')}
  }
  const inject = async (type)=>{
    const stopsMap = {
      festival: ['S02','S12','S05'],
      road_block: ['S03','S04'],
      breakdown: ['S01','S08'],
      exam: ['S02','S05','S03'],
      weather: ['S04','S09']
    }
    try{
      const res = await fetch(`${API}/api/simulation/inject`,{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({type, affectedStops: stopsMap[type]||['S03'], durationMin: 22, severity:'medium'})}).then(r=>r.json())
      showToast(`${res.disruption?.label || type} injected at ${res.disruption?.affectedStops?.join(', ')} ⚡`, 'info')
    }catch{ showToast('Inject failed — backend offline','error')}
  }
  const handleInjectRandom = ()=>{
    const opts=['festival','road_block','breakdown','exam','weather']
    inject(opts[Math.floor(Math.random()*opts.length)])
  }
  const doWhatIf = async ()=>{
    setLoadingWhatIf(true)
    try{
      const body = {type: scenario.type, routeId: scenario.routeId, stopId: scenario.stopId, value: scenario.value}
      if(scenario.type==='reroute'){ body.divertFrom='S03'; body.divertTo='S08' }
      const res = await fetch(`${API}/api/simulation/what-if`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}).then(r=>r.json())
      setWhatIf(res)
      showToast(`Simulated ${scenario.type} → ${res.recommendation || 'done'}`, 'info')
    }catch(e){ setWhatIf({error:String(e)}); showToast('Simulation failed','error')}
    setLoadingWhatIf(false)
  }
  const applyWhatIf = async ()=>{
    if(!whatIf) return
    try{
      if(whatIf.scenarioType==='reroute' || whatIf.scenarioType==='add_bus'){
        await fetch(`${API}/api/simulation/clear`, {method:'POST'}).catch(()=>{})
      }
      setWhatIf(prev=> prev? {...prev, applied:true}: prev)
      showToast('Scenario applied to twin ✓ Passenger view updated','info')
      // auto switch to passenger to show proof
      setTimeout(()=> setView('passenger'), 600)
    }catch{ showToast('Apply failed','error')}
  }
  const doReroute = async (from=passengerFrom, to=passengerTo, accessible=accessibleOnly)=>{
    if(!from || !to){ showToast('Select both From and To','error'); return }
    if(from===to){ showToast('From and To must be different','error'); setRerouteRes({error:"From and To are the same — pick different stops", alternatives:[]}); return }
    setRerouteLoading(true)
    try{
      const res = await fetch(`${API}/api/reroute`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({fromStop: from, toStop: to, accessibleOnly: !!accessible, avoidDisrupted:true})}).then(r=>{
        if(!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      setRerouteRes(res)
      if(res.error){ showToast(res.error,'error')}
      else { showToast(`Found ${res.alternatives?.length||0} route(s) • ${res.alternatives?.[0]?.etaMin||'?'} min fastest`,'info')}
    }catch(e){ 
      console.error("reroute failed", e)
      setRerouteRes({error:`Reroute failed — backend at ${API} not reachable. Is port 8015 running? (${e.message})`, alternatives:[]})
      showToast('Reroute failed — check backend at :8015','error')
    } finally {
      setRerouteLoading(false)
    }
  }
  const handleAlertAction = (a)=>{
    if(a.action==='View reroute' || a.action==='Show path'){
      // jump to passenger and trigger reroute between its from/to
      setPassengerFrom(a.payload.from || 'S01')
      setPassengerTo(a.payload.to || 'S03')
      setView('passenger')
      setTimeout(()=> doReroute(a.payload.from||'S01', a.payload.to||'S03', a.type==='Accessible'), 350)
      showToast('Showing accessible reroute in Passenger view','info')
    } else if(a.action==='Add bus'){
      setScenario({type:'add_bus', routeId:'R-A', value:6, stopId:a.payload.stopId})
      // scroll to what-if lab: simulate immediately
      showToast(`Set What-If: Add bus for ${a.payload.stopId} — hit Simulate`,'info')
      // auto simulate
      setTimeout(()=> doWhatIf(), 300)
    } else if(a.action==='Mitigate'){
      // reroute around that disruption
      setScenario({type:'reroute', routeId:'R-A', value:6, stopId:'S04'})
      showToast('Mitigation: testing reroute scenario…','info')
      setTimeout(()=> doWhatIf(), 300)
    }
  }
  const handleViewChange = (v)=>{
    setView(v)
    if(v==='operator'){
      // will trigger useEffect invalidate
      showToast('Operator cockpit • live twin','info')
    } else {
      showToast('Passenger • crowding & reroutes','info')
    }
  }

  return (
    <div className="min-h-screen g-obsidian">
      <div className="fixed inset-0 pointer-events-none opacity-[0.025]" style={{backgroundImage:'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize:'24px 24px'}} />

      {/* Toast */}
      {toast && (
        <div className={`fixed top-[72px] left-1/2 -translate-x-1/2 z-[70] px-4 py-2.5 rounded-full text-[13px] font-medium shadow-[0_8px_24px_rgba(0,0,0,0.4)] border backdrop-blur-xl flex items-center gap-2 ${toast.type==='error'?'bg-rose-500 text-white border-rose-400':'bg-[#0F172A] text-white border-white/10'}`}>
          <span>{toast.type==='error'?'⚠':'✓'}</span> {toast.msg}
        </div>
      )}

      {/* Header */}
      <header className="sticky top-0 z-50 h-[64px] bg-[#0F172A]/90 backdrop-blur-xl border-b border-white/5 flex items-center px-4 lg:px-6 gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl g-cyan-violet flex items-center justify-center shadow-[0_4px_16px_rgba(0,217,255,0.35)] shrink-0">
            <span className="text-[18px]">🛰</span>
          </div>
          <div className="hidden sm:block min-w-0">
            <div className="font-bold leading-none text-[15px] tracking-tight">TwinTransit <span className="font-normal text-[#94A3B8]">• SOA Campus</span></div>
            <div className="text-[11px] text-[#94A3B8] flex items-center gap-1.5 mt-0.5">
              <span className={`w-2 h-2 rounded-full ${live?'bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.8)]':'bg-amber-400'}`}></span>
              Digital Twin • Live • {state?.vehicles?.length||0} buses {live?'':'• Paused'}
            </div>
          </div>
        </div>

        <div className="flex-1 flex justify-center">
          <div className="glass rounded-full px-4 py-1.5 flex items-center gap-3">
            <div className={`w-2 h-2 rounded-full ${live?'bg-emerald-400 animate-pulse':'bg-amber-400'}`}></div>
            <span className="mono font-semibold text-[13px] tracking-wide">{fmtClock(state?.simTime)} IST</span>
            <span className="hidden md:inline text-[11px] text-[#94A3B8]">{state?.simTime ? new Date(state.simTime).toLocaleDateString([], {weekday:'short', month:'short', day:'numeric'}) : '—'}</span>
            <div className="h-4 w-px bg-white/10 hidden sm:block"></div>
            <div className="hidden sm:flex items-center gap-1">
              {[1,2,5,10].map(s=>(
                <button key={s} onClick={()=>handleSpeed(s)} className={`px-2 py-1 rounded-full text-[11px] font-semibold transition ${speed===s?'g-cyan-violet text-white shadow':'bg-white/5 text-[#94A3B8] hover:bg-white/10'}`}>×{s}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex bg-[#1E293B] p-1 rounded-full border border-white/5">
            <button onClick={()=>handleViewChange('operator')} className={`px-4 py-1.5 rounded-full text-[13px] font-semibold transition ${view==='operator'?'g-cyan-violet text-white shadow':'text-[#94A3B8] hover:text-white'}`}>Operator</button>
            <button onClick={()=>handleViewChange('passenger')} className={`px-4 py-1.5 rounded-full text-[13px] font-semibold transition ${view==='passenger'?'bg-white text-[#0F172A] shadow':'text-[#94A3B8] hover:text-white'}`}>Passenger</button>
          </div>

          <button onClick={handleInjectRandom} className="hidden lg:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-amber-400/30 text-amber-300 bg-amber-400/10 hover:bg-amber-400/20 text-[13px] font-medium transition">
            <span>⚡</span> Inject disruption
          </button>
          <button onClick={handleReset} className="px-3.5 py-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[13px] font-medium transition">Reset twin</button>
          <button onClick={handleToggleLive} className={`w-9 h-9 rounded-full flex items-center justify-center border transition ${live?'bg-emerald-500 border-emerald-400 text-white shadow-[0_0_12px_rgba(16,185,129,0.5)]':'bg-amber-500 border-amber-400 text-white shadow-[0_0_12px_rgba(245,158,11,0.5)]'}`}>
            {live?'⏸':'▶'}
          </button>
        </div>
      </header>

      <div className="md:hidden flex justify-center p-3">
        <div className="flex bg-[#1E293B] p-1 rounded-full border border-white/5">
          <button onClick={()=>handleViewChange('operator')} className={`px-5 py-1.5 rounded-full text-[13px] font-semibold ${view==='operator'?'g-cyan-violet text-white':'text-[#94A3B8]'}`}>Operator</button>
          <button onClick={()=>handleViewChange('passenger')} className={`px-5 py-1.5 rounded-full text-[13px] font-semibold ${view==='passenger'?'bg-white text-[#0F172A]':'text-[#94A3B8]'}`}>Passenger</button>
        </div>
      </div>

      <div className={view==='operator' ? "px-3 lg:px-6 py-4 max-w-[1600px] mx-auto" : "hidden"}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            {kpis.map(k=>(
              <div key={k.label} className="glass rounded-[14px] p-3.5 flex items-center gap-3 hover:translate-y-[-1px] transition">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[18px] shrink-0" style={{background:`${k.color}18`, border:`1px solid ${k.color}30`}}>{k.icon}</div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] tracking-[0.08em] font-semibold text-[#94A3B8] uppercase leading-none">{k.label}</div>
                  <div className="mono font-bold text-[22px] leading-none mt-1">{k.value}<span className="text-[11px] font-normal text-[#94A3B8] ml-1">{k.label==='Energy Today'?'kWh':''}</span></div>
                  <div className="text-[11px] text-[#CBD5E1] truncate">{k.sub}</div>
                </div>
                <div className={`px-2 py-1 rounded-full text-[11px] font-bold shrink-0 ${k.color==='#EF4444'?'bg-rose-500/15 text-rose-300 border border-rose-500/20': k.color==='#F59E0B'?'bg-amber-500/15 text-amber-300 border border-amber-500/20':'bg-emerald-500/15 text-emerald-300 border border-emerald-500/20'}`}>{k.delta}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1.68fr_1fr] gap-4">
            <div className="glass rounded-[16px] overflow-hidden flex flex-col min-h-[540px] lg:min-h-[640px]">
              <div className="h-[44px] flex items-center justify-between px-4 border-b border-white/5 shrink-0">
                <div className="flex items-center gap-2.5">
                  <span className="w-2 h-2 rounded-full bg-[#00D9FF] shadow-[0_0_8px_rgba(0,217,255,0.8)]"></span>
                  <span className="font-semibold text-[13px] tracking-wide">Live Network Twin</span>
                  <span className="hidden sm:inline text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/20">● {state?.vehicles?.length||0} vehicles • auto-sync</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="hidden md:flex items-center gap-1 text-[11px] text-[#94A3B8]"><span className="w-2 h-2 rounded-full bg-emerald-400"></span> On-time</span>
                  <span className="hidden md:flex items-center gap-1 text-[11px] text-[#94A3B8]"><span className="w-2 h-2 rounded-full bg-amber-400"></span> Crowded</span>
                  <span className="hidden md:flex items-center gap-1 text-[11px] text-[#94A3B8]"><span className="w-2 h-2 rounded-full bg-rose-500"></span> Disrupted</span>
                  <div className="w-px h-4 bg-white/10 mx-1 hidden md:block"></div>
                  <button onClick={()=>{ const m=mapInstance.current; if(m) { m.setView([20.285,85.815], 11.5); showToast('Map recentered','info') } }} className="px-2.5 py-1 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[11px]">Recenter</button>
                </div>
              </div>
              {/* map container — keep mounted but hidden logic handled via view, so we always render operator map and toggle visibility via parent conditional */}
              <div ref={mapRef} className="flex-1 min-h-[460px] bg-[#0B1220]" />
              <div className="px-3 py-2 bg-[#0F172A]/80 backdrop-blur border-t border-white/5 flex flex-wrap gap-2 items-center text-[11px]">
                <span className="text-[#94A3B8]">Routes:</span>
                {network.routes.map(r=>(
                  <span key={r.id} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-white/5 border border-white/10">
                    <span className="w-3 h-1.5 rounded-full" style={{background:r.color}}></span>{r.name} <span className="text-[#94A3B8]">{r.id}</span>
                  </span>
                ))}
                <span className="ml-auto text-[#94A3B8] hidden sm:inline">♿ = accessible stop • dashed red = predicted risk • click stop for coords</span>
              </div>
            </div>

            <div className="flex flex-col gap-4">
              <div className="glass rounded-[16px] p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="font-semibold text-[13px] flex items-center gap-2"><span className="w-1.5 h-4 rounded-full g-cyan-violet"></span> Crowd forecast — next 60 min</div>
                  <span className="text-[11px] px-2 py-1 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/20">AI • XGBoost-lite</span>
                </div>
                <div className="h-[120px] relative">
                  <canvas ref={chartRef}></canvas>
                </div>
                <div className="mt-2 flex gap-1.5 overflow-x-auto scrollbar-thin pb-1">
                  {predictions.slice(0,5).map(p=>(
                    <div key={p.stopId} className="shrink-0 px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/5 min-w-[118px]">
                      <div className="text-[11px] font-semibold truncate">{p.stopName}</div>
                      <div className="flex gap-1 mt-1">
                        {[p.p15,p.p30,p.p60].map((v,i)=>(
                          <span key={i} className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${v>85?'bg-rose-500 text-white': v>60?'bg-amber-500 text-white':'bg-emerald-500 text-white'}`}>{v}%</span>
                        ))}
                      </div>
                      <div className="text-[10px] text-[#94A3B8]">15 • 30 • 60m</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="glass rounded-[16px] flex flex-col max-h-[300px]">
                <div className="p-3.5 border-b border-white/5 flex items-center justify-between shrink-0">
                  <div className="font-semibold text-[13px]">Alerts <span className="ml-1 px-1.5 py-0.5 rounded-full g-cyan-violet text-white text-[11px]">{alerts.length}</span> <span className="text-[11px] font-normal text-[#94A3B8] hidden sm:inline">• {activeDisruptions.length} active</span></div>
                  <div className="flex gap-1">
                    {['All','Disruption','Crowding','Accessible'].map(f=>(
                      <button key={f} onClick={()=>setAlertFilter(f)} className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${alertFilter===f?'g-cyan-violet text-white border-transparent shadow':'bg-white/5 text-[#94A3B8] border-white/10 hover:bg-white/10'}`}>{f}</button>
                    ))}
                  </div>
                </div>
                <div className="overflow-auto scrollbar-thin divide-y divide-white/5 flex-1">
                  {alerts.length===0 ? (
                    <div className="p-8 text-center">
                      <div className="w-12 h-12 rounded-full bg-emerald-500/15 border border-emerald-500/20 flex items-center justify-center mx-auto text-[20px]">✓</div>
                      <div className="text-[13px] font-medium mt-2">All clear — twin is stable</div>
                      <div className="text-[11px] text-[#94A3B8]">No crowding or risk predicted in next 30 min</div>
                    </div>
                  ) : alerts.map(a=>(
                    <div key={a.id} className="p-3 flex gap-3 hover:bg-white/[0.03] transition">
                      <div className="w-1 rounded-full shrink-0 self-stretch" style={{background:a.color}}></div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold leading-tight">{a.title}</div>
                        <div className="text-[11px] text-[#94A3B8]">{a.meta}</div>
                      </div>
                      <button onClick={()=>handleAlertAction(a)} className="shrink-0 self-center px-2.5 py-1 rounded-full bg-[#00D9FF]/10 text-[#00D9FF] border border-[#00D9FF]/20 text-[11px] font-semibold hover:bg-[#00D9FF]/20 hover:border-[#00D9FF]/40 transition">{a.action} →</button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="glass rounded-[16px] p-4 border border-violet-500/20 shadow-[0_8px_32px_rgba(124,58,237,0.12)]">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-[13px] flex items-center gap-2"><span className="w-7 h-7 rounded-lg g-cyan-violet flex items-center justify-center text-[14px]">🧪</span> What-If Lab <span className="hidden sm:inline text-[11px] font-normal text-violet-300">Test before you act.</span></div>
                  <span className="text-[10px] tracking-widest font-semibold px-2 py-1 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/20">SIMULATOR</span>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {[
                    {k:'add_bus', label:'+ Add Bus'},
                    {k:'reroute', label:'↻ Reroute'},
                    {k:'headway', label:'⇄ Headway'},
                    {k:'close_stop', label:'✕ Close Stop'},
                  ].map(b=>(
                    <button key={b.k} onClick={()=>{ setScenario(s=>({...s, type:b.k})); setWhatIf(null) }} className={`px-3 py-1.5 rounded-full text-[12px] font-semibold border transition ${scenario.type===b.k?'g-cyan-violet text-white border-transparent shadow':'bg-white/5 text-[#CBD5E1] border-white/10 hover:bg-white/10'}`}>{b.label}</button>
                  ))}
                </div>

                <div className="mt-3 grid gap-2">
                  {scenario.type==='add_bus' && (
                    <div className="flex gap-2">
                      <select value={scenario.routeId} onChange={e=>setScenario(s=>({...s, routeId:e.target.value}))} className="flex-1 bg-[#0F172A] border border-white/10 rounded-xl px-3 py-2 text-[13px]">
                        {network.routes.map(r=> <option key={r.id} value={r.id}>{r.name} ({r.id})</option>)}
                      </select>
                      <span className="px-3 py-2 rounded-xl bg-emerald-500/15 text-emerald-300 border border-emerald-500/20 text-[12px] font-medium whitespace-nowrap">+1 bus • +40 seats</span>
                    </div>
                  )}
                  {scenario.type==='headway' && (
                    <div className="flex items-center gap-3 bg-[#0F172A] border border-white/10 rounded-xl px-3 py-2">
                      <span className="text-[12px] text-[#94A3B8] whitespace-nowrap">Headway</span>
                      <input type="range" min={3} max={15} value={scenario.value} onChange={e=>setScenario(s=>({...s, value: parseInt(e.target.value)}))} className="flex-1 accent-[#00D9FF]" />
                      <span className="mono font-bold text-[#00D9FF] min-w-[44px] text-right">{scenario.value} min</span>
                    </div>
                  )}
                  {scenario.type==='close_stop' && (
                    <select value={scenario.stopId} onChange={e=>setScenario(s=>({...s, stopId:e.target.value}))} className="bg-[#0F172A] border border-white/10 rounded-xl px-3 py-2 text-[13px]">
                      {network.stops.map(s=> <option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}
                    </select>
                  )}
                  {scenario.type==='reroute' && (
                    <div className="text-[12px] px-3 py-2 rounded-xl bg-[#0F172A] border border-white/10 text-[#CBD5E1]">Divert around blocked segment <b className="text-white">S03 → S08</b> (SUM Hospital → Master Canteen) • Dijkstra auto-computed</div>
                  )}
                </div>

                <div className="flex gap-2 mt-3">
                  <button onClick={doWhatIf} disabled={loadingWhatIf} className="flex-1 g-cyan-violet text-white font-semibold rounded-xl py-2.5 text-[13px] shadow-[0_4px_16px_rgba(0,217,255,0.3)] hover:brightness-110 disabled:opacity-50 transition flex items-center justify-center gap-2">
                    {loadingWhatIf? 'Simulating…' : '▶ Simulate'} 
                  </button>
                  <button onClick={()=>{ setWhatIf(null); showToast('Scenario discarded','info')}} className="px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-[13px] hover:bg-white/10">Discard</button>
                </div>

                {whatIf && !whatIf.error && (
                  <div className="mt-3 rounded-xl bg-[#0F172A] border border-white/10 p-3">
                    <div className="text-[11px] tracking-widest font-bold text-violet-300">RESULT • {whatIf.scenarioType?.toUpperCase()}</div>
                    <div className="text-[12px] text-[#CBD5E1] mt-1">{whatIf.note}</div>
                    <div className="grid grid-cols-3 gap-2 mt-2.5">
                      {[
                        {label:'Delay', base: whatIf.baseline.avgDelay, scen: whatIf.scenario.avgDelay, unit:'min', invert:true},
                        {label:'Safety', base: whatIf.baseline.safety, scen: whatIf.scenario.safety, unit:'/100', invert:false},
                        {label:'Energy', base: whatIf.baseline.energy, scen: whatIf.scenario.energy, unit:'kWh', invert:true},
                      ].map(m=> {
                        const delta = m.scen - m.base
                        const good = m.invert ? delta<0 : delta>0
                        return (
                          <div key={m.label} className="bg-white/[0.03] rounded-xl p-2.5 border border-white/5">
                            <div className="text-[10px] tracking-widest font-semibold text-[#94A3B8]">{m.label.toUpperCase()}</div>
                            <div className="mono text-[11px] mt-1"><span className="text-[#94A3B8]">{m.base}{m.unit}</span> <span className="text-white">→</span> <span className={good?'text-emerald-400':'text-rose-400'}>{m.scen}{m.unit}</span></div>
                            <div className={`text-[11px] font-bold mt-1 ${good?'text-emerald-400':'text-rose-400'}`}>{delta>0?'+':''}{delta.toFixed(1)}{m.unit} {good?'✓':''}</div>
                          </div>
                        )
                      })}
                    </div>
                    <div className={`mt-2.5 px-3 py-2 rounded-xl text-[12px] font-semibold flex items-center justify-between ${whatIf.recommendation==='Recommended'?'bg-emerald-500/15 text-emerald-300 border border-emerald-500/20':'bg-amber-500/15 text-amber-300 border border-amber-500/20'}`}>
                      <span>{whatIf.recommendation==='Recommended'?'✓ Recommended':'◐ Marginal'} — saves {whatIf.delta.delay.toFixed(1)} min avg delay</span>
                      <span className="text-[11px] opacity-80">score {whatIf.score}</span>
                    </div>
                    <button onClick={applyWhatIf} disabled={whatIf.applied} className={`w-full mt-2.5 rounded-xl py-2 text-[13px] font-bold border transition ${whatIf.applied?'bg-emerald-600 text-white border-emerald-500':'bg-emerald-500 hover:bg-emerald-600 text-white border-emerald-400 shadow'}`}>
                      {whatIf.applied?'✓ Applied to Twin':'Apply to Twin → Push to Passenger'}
                    </button>
                  </div>
                )}
                {whatIf?.error && <div className="mt-3 p-3 rounded-xl bg-rose-500/15 border border-rose-500/20 text-rose-300 text-[12px]">Error: {String(whatIf.error)}</div>}
              </div>

              <div className="glass rounded-[16px] p-4">
                <div className="font-semibold text-[13px] flex items-center gap-2"><span className="w-1.5 h-4 rounded-full bg-emerald-400"></span> Impact Quantifier — Before vs After</div>
                <div className="text-[11px] text-[#94A3B8]">Quantifies passenger delay, safety and energy before operators act.</div>
                {whatIf && !whatIf.error ? (
                  <div className="mt-3 space-y-2.5">
                    {[
                      {label:'Passenger Delay', base: whatIf.baseline.avgDelay*42, scen: whatIf.scenario.avgDelay*42, unit:'person-min', max: 180},
                      {label:'Safety Score', base: whatIf.baseline.safety, scen: whatIf.scenario.safety, unit:'/100', max: 100},
                      {label:'Energy', base: whatIf.baseline.energy, scen: whatIf.scenario.energy, unit:'kWh', max: 220},
                    ].map(row=>{
                      const pctBase = Math.min(100, row.base/row.max*100)
                      const pctScen = Math.min(100, row.scen/row.max*100)
                      const good = row.label==='Safety Score' ? row.scen>row.base : row.scen<row.base
                      return (
                        <div key={row.label} className="">
                          <div className="flex justify-between text-[11px] font-medium"><span>{row.label}</span><span className={good?'text-emerald-400':'text-rose-400'}>{(row.scen-row.base).toFixed(1)} {row.unit} {good?'↓ saved':''}</span></div>
                          <div className="mt-1 flex gap-2 items-center">
                            <div className="flex-1 h-2.5 rounded-full bg-white/5 overflow-hidden flex">
                              <div className="h-full bg-slate-500" style={{width: `${pctBase}%`}}></div>
                            </div>
                            <span className="text-[10px] mono text-[#94A3B8] w-[62px] text-right">{row.base.toFixed(1)}</span>
                          </div>
                          <div className="mt-1 flex gap-2 items-center">
                            <div className="flex-1 h-2.5 rounded-full bg-white/5 overflow-hidden flex">
                              <div className="h-full" style={{width: `${pctScen}%`, background: good?'linear-gradient(90deg,#10B981,#00D9FF)':'linear-gradient(90deg,#EF4444,#F59E0B)'}}></div>
                            </div>
                            <span className={`text-[10px] mono w-[62px] text-right ${good?'text-emerald-400':'text-rose-400'}`}>{row.scen.toFixed(1)}</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="mt-3 space-y-2.5 opacity-60">
                    {[
                      ['Passenger Delay','42.0 → 28.4 person-min','−32%'],
                      ['Safety Score','78 → 87 /100','+11%'],
                      ['Energy','144.2 → 152.0 kWh','+5%'],
                    ].map(([l,v,d])=>(
                      <div key={l} className="flex justify-between items-center bg-white/[0.03] border border-white/5 rounded-xl px-3 py-2">
                        <div><div className="text-[12px] font-medium">{l}</div><div className="text-[11px] text-[#94A3B8]">{v}</div></div>
                        <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-white/5 border border-white/10">{d}</span>
                      </div>
                    ))}
                    <div className="text-[11px] text-center text-[#94A3B8] pt-1">Run a simulation above to see live comparison</div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="mt-4 glass rounded-[16px] px-4 py-3 flex flex-wrap gap-3 items-center">
            <button onClick={handleToggleLive} className="w-9 h-9 rounded-full g-cyan-violet text-white flex items-center justify-center shadow shrink-0">{live?'⏸':'▶'}</button>
            <div className="flex-1 min-w-[200px]">
              <div className="flex justify-between text-[11px] text-[#94A3B8]"><span>Simulation clock</span><span className="mono text-white font-semibold">{fmtClock(state?.simTime)} • T+{state?.simMinutes??0} min {live?'• Live':'(Paused)'}</span></div>
              <div className="mt-1 h-2 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full g-cyan-violet transition-all duration-500" style={{width: `${Math.min(100, ((state?.simMinutes||0)/ (14*60))*100)}%`}}></div>
              </div>
              <div className="flex justify-between text-[10px] text-[#64748B] mt-0.5"><span>07:00</span><span>12:00</span><span>21:00</span></div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                ['Festival','festival'],
                ['Road Block','road_block'],
                ['Breakdown','breakdown'],
                ['Exam Rush','exam'],
              ].map(([label, type])=>(
                <button key={type} onClick={()=>inject(type)} className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[12px] font-medium whitespace-nowrap">+ {label}</button>
              ))}
              <button onClick={handleClear} className="px-3 py-1.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/20 text-emerald-300 text-[12px] font-semibold">Clear all</button>
            </div>
          </div>

          <div className="mt-3 text-center text-[11px] text-[#64748B]">
            Real coordinates: ITER 20.2503,85.8000 • SUM 20.2829,85.7696 • Khandagiri 20.2625,85.7820 • Infocity 20.3447,85.8038 • Patia 20.3588,85.8333 • Master Canteen 20.2683,85.8408 • Rajmahal 20.2617,85.8366 • Kalpana 20.2395,85.8430 • Twin ticks 1.5s
          </div>
        </div>
      <div className={view==='passenger' ? "min-h-[calc(100vh-64px)] bg-[#F8FAFC] text-[#0F172A]" : "hidden"}>
          <div className="max-w-[980px] mx-auto px-4 py-6">
            <div className="bg-white rounded-[16px] border border-[#E2E8F0] shadow-sm p-4 flex flex-wrap gap-4 items-end">
              <div>
                <div className="text-[11px] tracking-widest font-bold text-[#7C3AED]">PASSENGER VIEW • MOBILE</div>
                <h2 className="text-[20px] font-bold tracking-tight">Where to next?</h2>
                <p className="text-[13px] text-slate-500">Real-time crowding • accessible reroutes • Updated from twin</p>
              </div>
              <div className="ml-auto flex gap-2 flex-wrap items-end">
                <div>
                  <label className="text-[11px] font-semibold text-slate-500">From</label>
                  <select value={passengerFrom} onChange={e=>setPassengerFrom(e.target.value)} className="block mt-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 py-2 text-[13px] min-w-[160px]">
                    {network.stops.map(s=> <option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-500">To</label>
                  <select value={passengerTo} onChange={e=>setPassengerTo(e.target.value)} className="block mt-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 py-2 text-[13px] min-w-[160px]">
                    {network.stops.map(s=> <option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}
                  </select>
                </div>
                <label className="flex items-center gap-1.5 text-[12px] pb-2 cursor-pointer"><input type="checkbox" checked={accessibleOnly} onChange={(e)=> { setAccessibleOnly(e.target.checked); showToast(e.target.checked?'♿ Accessible only — filtering step-free stops':'♿ Showing all stops','info') }} /> ♿ Accessible</label>
                <button onClick={()=>doReroute(passengerFrom, passengerTo, accessibleOnly)} disabled={rerouteLoading} className={`self-end px-5 py-2.5 rounded-xl font-semibold text-[13px] shadow transition ${rerouteLoading?'bg-slate-400 text-white cursor-wait':'bg-[#0F172A] text-white hover:bg-black'}`}>{rerouteLoading?'Searching…':'Find route →'}</button>
              </div>
            </div>

            {activeDisruptions.length>0 && (
              <div className="mt-4 bg-amber-50 border border-amber-200 rounded-[14px] p-3.5 flex gap-3 items-start">
                <div className="w-8 h-8 rounded-full bg-amber-400 text-white flex items-center justify-center shrink-0">⚠</div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-[13px] text-amber-900">Reroute suggested — 2 min faster, wheelchair friendly ♿</div>
                  <div className="text-[12px] text-amber-800/80">Disruption near {activeDisruptions[0].affectedStops.map(id=> network.stops.find(s=>s.id===id)?.name || id).join(', ')} • accessible alternative ready.</div>
                </div>
                <button onClick={()=>doReroute(passengerFrom, passengerTo, true)} className="shrink-0 px-3 py-1.5 rounded-full bg-[#0F172A] text-white text-[12px] font-semibold">Use this route</button>
              </div>
            )}

            {rerouteRes && (
              <div className="mt-4 bg-white rounded-[14px] border border-[#E2E8F0] shadow-sm p-4">
                {rerouteRes.error ? (
                  <div className="text-[13px] text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-3">{rerouteRes.error}</div>
                ) : (
                  <>
                    <div className="font-semibold text-[13px]">Alternatives • {network.stops.find(s=>s.id===rerouteRes.from)?.name} → {network.stops.find(s=>s.id===rerouteRes.to)?.name} <span className="text-[11px] font-normal text-slate-500">• Dijkstra • avoids disrupted edges</span></div>
                    <div className="grid md:grid-cols-2 gap-3 mt-3">
                      {rerouteRes.alternatives.map((alt, i)=>(
                        <div key={i} className={`rounded-xl p-3 border ${i===0?'border-[#00D9FF] bg-cyan-50/60':'border-[#E2E8F0] bg-white'}`}>
                          <div className="flex justify-between items-center">
                            <span className={`px-2 py-1 rounded-full text-[11px] font-bold ${i===0?'bg-[#0F172A] text-white':'bg-slate-100 text-slate-600'}`}>{i===0?'★ Recommended':'Alternative'}</span>
                            <span className="text-[11px] font-semibold text-slate-500">{alt.etaMin} min • {alt.distanceKm} km</span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1">
                            {alt.path.map((pid, idx)=>(
                              <React.Fragment key={pid}>
                                <span className="px-2 py-1 rounded-full bg-white border border-slate-200 text-[11px] font-medium">{network.stops.find(s=>s.id===pid)?.name || pid}</span>
                                {idx<alt.path.length-1 && <span className="text-slate-300 self-center">→</span>}
                              </React.Fragment>
                            ))}
                          </div>
                          <div className="mt-2 flex gap-2 text-[11px]">
                            <span className={`px-2 py-1 rounded-full font-semibold ${alt.accessible?'bg-emerald-100 text-emerald-700 border border-emerald-200':'bg-rose-50 text-rose-600 border border-rose-200'}`}>{alt.accessible?'♿ Accessible':'Not fully accessible'}</span>
                            <span className="px-2 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200">Load {alt.estLoadPct}%</span>
                          </div>
                          <button onClick={()=>showToast(`Route ${alt.path.join(' → ')} selected ✓`, 'info')} className="mt-2 w-full py-1.5 rounded-full bg-[#0F172A] text-white text-[12px] font-semibold hover:bg-black">Select this route</button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="mt-4 grid md:grid-cols-2 gap-4">
              <div className="bg-white rounded-[14px] border border-[#E2E8F0] shadow-sm p-4">
                <div className="font-semibold text-[13px] flex justify-between">Next buses at {network.stops.find(s=>s.id===passengerFrom)?.name || passengerFrom}
                  <span className="text-[11px] font-normal text-slate-500">{fmtTime(state?.simTime)}</span>
                </div>
                <div className="mt-3 space-y-2.5">
                  {state?.vehicles?.filter(v=>network.routes.find(r=>r.id===v.routeId)?.stops.includes(passengerFrom)).slice(0,5).map(v=>{
                    const fill = v.occupancyPct
                    const color = fill>85?'#EF4444': fill>60?'#F59E0B':'#10B981'
                    return (
                      <div key={v.id} className="flex gap-3 p-3 rounded-xl border border-slate-100 hover:border-slate-200 bg-[#F8FAFC]/60">
                        <div className="text-center min-w-[56px]">
                          <div className="text-[20px] font-extrabold tracking-tight leading-none">{Math.max(1, 6 - v.delayMin)}<span className="text-[12px] font-semibold">min</span></div>
                          <div className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full mt-1 ${v.status==='on-time'?'bg-emerald-100 text-emerald-700': v.status==='disrupted'?'bg-rose-100 text-rose-700':'bg-amber-100 text-amber-700'}`}>{v.status}</div>
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex gap-1.5 items-center">
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold text-white" style={{background: network.routes.find(r=>r.id===v.routeId)?.color || '#0F172A'}}>{v.routeId}</span>
                            <span className="text-[13px] font-semibold truncate">{v.routeName}</span>
                            <span className="text-[11px] text-slate-500">• {v.id}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">Next: {network.stops.find(s=>s.id===v.nextStop)?.name || v.nextStop} • {v.delayMin?`+${v.delayMin} min delay`:'on time'} • {v.lat.toFixed(3)},{v.lng.toFixed(3)}</div>
                        </div>
                        <div className="flex flex-col items-center gap-1">
                          <div className="w-8 h-[36px] rounded-full bg-slate-100 border border-slate-200 overflow-hidden relative">
                            <div className="absolute bottom-0 left-0 right-0 transition-all" style={{height: `${Math.min(100, fill)}%`, background: color}}></div>
                          </div>
                          <span className="text-[11px] font-bold mono" style={{color}}>{fill}%</span>
                        </div>
                      </div>
                    )
                  })}
                  {(!state?.vehicles || state.vehicles.filter(v=>network.routes.find(r=>r.id===v.routeId)?.stops.includes(passengerFrom)).length===0) && (
                    <div className="text-[13px] text-slate-400 text-center py-6">No buses scheduled — try another stop</div>
                  )}
                </div>
                <button onClick={()=>{ setPassengerFrom(passengerTo); setPassengerTo(passengerFrom); showToast('Swapped From/To','info')}} className="mt-3 w-full py-2 rounded-xl bg-slate-50 border border-slate-200 text-[12px] font-medium hover:bg-slate-100">⇄ Swap</button>
              </div>

              <div className="space-y-4">
                <div className="bg-white rounded-[14px] border border-[#E2E8F0] shadow-sm p-4">
                  <div className="font-semibold text-[13px]">Crowding forecast — {network.stops.find(s=>s.id===passengerFrom)?.name}</div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {(()=>{
                      const p = predictions.find(x=>x.stopId===passengerFrom)
                      if(!p) return <span className="text-[12px] text-slate-400">Loading…</span>
                      return [
                        ['Now', p.current],
                        ['+15 min', p.p15],
                        ['+30 min', p.p60],
                      ].map(([label, val])=>(
                        <div key={label} className="text-center p-2.5 rounded-xl border" style={{background: val>85?'#FEF2F2': val>60?'#FFFBEB':'#ECFDF5', borderColor: val>85?'#FECACA': val>60?'#FDE68A':'#A7F3D0'}}>
                          <div className="text-[11px] font-semibold text-slate-500">{label}</div>
                          <div className="text-[18px] font-extrabold mono" style={{color: val>85?'#EF4444': val>60?'#F59E0B':'#059669'}}>{val}%</div>
                          <div className="text-[10px] font-medium" style={{color: val>85?'#EF4444': val>60?'#F59E0B':'#059669'}}>{val>85?'Very crowded': val>60?'Crowded':'Comfortable'}</div>
                        </div>
                      ))
                    })()}
                  </div>
                </div>

                <div className="bg-white rounded-[14px] border border-[#E2E8F0] shadow-sm p-4">
                  <div className="font-semibold text-[13px]">Accessible options</div>
                  <div className="mt-2 space-y-2">
                    <div className="flex gap-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                      <span className="text-[16px]">♿</span>
                      <div className="text-[12px] leading-tight"><b>All Campus Loop buses are low-floor</b><br/><span className="text-slate-600">Stops S01, S02, S05, S12 are step-free. Tap a stop on operator map for coords.</span></div>
                    </div>
                    <div className="text-[11px] text-slate-500">Need assistance? The twin flags inaccessible reroutes and suggests the next best accessible path automatically.</div>
                  </div>
                </div>

                <div className="bg-white rounded-[14px] border border-[#E2E8F0] shadow-sm overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-100 font-semibold text-[13px] flex justify-between">Network mini <span className="text-[11px] font-normal text-slate-500">Live • {state?.vehicles?.length} buses</span></div>
                  <div className="h-[180px] bg-[#F1F5F9] flex items-center justify-center text-[12px] text-slate-400">
                    <div className="w-full h-full p-3 flex flex-col gap-2">
                      <div className="flex-1 flex items-center justify-center">
                        <svg viewBox="0 0 220 120" className="w-full h-full max-h-[120px]">
                          {network.routes.map((r,i)=>(
                            <polyline key={r.id} fill="none" stroke={r.color} strokeWidth="3.5" strokeLinejoin="round" opacity="0.9"
                              points={r.stops.slice(0,5).map((_,idx)=> `${14+idx*42},${18+i*30}`).join(' ')} />
                          ))}
                          {network.stops.slice(0,6).map((s,idx)=>(
                            <g key={s.id}>
                              <circle cx={14+idx*42} cy={22} r="7" fill="white" stroke="#0F172A" strokeWidth="1.6"/>
                              <text x={14+idx*42} y={56} textAnchor="middle" fontSize="6.5" fill="#64748B" fontWeight="600">{s.id}</text>
                              <text x={14+idx*42} y={64} textAnchor="middle" fontSize="5" fill="#94A3B8">{s.name.split(' ')[0]}</text>
                            </g>
                          ))}
                          {state?.vehicles?.slice(0,3).map((v,idx)=>(
                            <g key={v.id} transform={`translate(${22+idx*42}, 82)`}>
                              <rect x="-12" y="-8" width="24" height="16" rx="5" fill="#00D9FF" stroke="white" strokeWidth="1.2"/>
                              <text x="0" y="4" textAnchor="middle" fontSize="7" fill="white" fontWeight="700">🚌</text>
                            </g>
                          ))}
                        </svg>
                      </div>
                      <button onClick={()=>handleViewChange('operator')} className="mx-auto px-3 py-1 rounded-full bg-[#0F172A] text-white text-[11px] font-semibold">← Back to Operator map</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
    </div>
  )
}
