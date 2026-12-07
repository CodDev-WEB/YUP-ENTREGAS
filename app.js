const $ = id => document.getElementById(id);
const backend = window.YupBackend;
const localKey = "yup-entregas-local-expenses-v1:" + (backend?.profile?.id || "unknown");
const entryLocationKey = "yup-entregas-entry-location-v1:" + (backend?.profile?.id || "unknown");
const admin = ["admin","manager"].includes(backend?.profile?.role);
let drivers=[], vehicles=[], neighborhoods=[], journeys=[], deliveries=[], routePlans=[], routePlansError="", currentJourney=null, loading=false, entryLocationRequested=false, gpsWatchId=null, gpsJourneyId=null, lastGpsSaved=null, gpsSaving=false, journeysTotalFromSupabase=null, deliveriesTotalFromSupabase=null;
let local = (()=>{try{return JSON.parse(localStorage.getItem(localKey))||{fuel:[],maintenance:[]}}catch{return {fuel:[],maintenance:[]}}})();
const now = () => new Date().toISOString();
const fmtDate = v => v ? new Date(v).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}) : "—";
const money = v => Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const esc = v => String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const statusLabel = {open:"Em andamento",finished:"Finalizada",cancelled:"Cancelada",pending:"Pendente",in_transit:"Em deslocamento",at_destination:"No endereço",completed:"Concluída",failed:"Não realizada"};
const priorityMap = {"Normal":"normal","Alta":"high","Agendada":"scheduled"};
function notify(text){alert(text)}
function showSystemModal({title="Atenção",message,detail="",kind="warning"}={}){
 const existing=document.getElementById("yupSystemModal");existing?.remove();
 const backdrop=document.createElement("div");backdrop.id="yupSystemModal";backdrop.className="yup-system-modal-backdrop";
 backdrop.innerHTML='<section class="yup-system-modal" role="alertdialog" aria-modal="true" aria-labelledby="yupSystemModalTitle" aria-describedby="yupSystemModalMessage"><div class="yup-system-modal-icon '+esc(kind)+'" aria-hidden="true">'+(kind==="error"?"!":"i")+'</div><h2 id="yupSystemModalTitle">'+esc(title)+'</h2><p id="yupSystemModalMessage">'+esc(message||"Verifique os dados e tente novamente.")+'</p>'+(detail?'<small>'+esc(detail)+'</small>':"")+'<div class="yup-system-modal-actions"><button type="button" class="button primary" data-yup-modal-close>Entendi</button></div></section>';
 document.body.append(backdrop);
 const close=()=>{backdrop.remove()};
 backdrop.querySelector("[data-yup-modal-close]").addEventListener("click",close);
 backdrop.addEventListener("click",e=>{if(e.target===backdrop)close()});
 const onKey=e=>{if(e.key==="Escape"&&document.getElementById("yupSystemModal")){close();document.removeEventListener("keydown",onKey)}};
 document.addEventListener("keydown",onKey);
 backdrop.querySelector("button")?.focus();
}
function vehicleInUse(vehicleId){
 const journey=journeys.find(item=>item.status==="open"&&item.vehicle_id===vehicleId);
 if(!journey)return null;
 const vehicle=vehicles.find(item=>item.id===vehicleId);
 const driver=drivers.find(item=>item.id===journey.driver_id);
 return {journey,vehicle,driver};
}
function vehicleInUseMessage(vehicleId){
 const conflict=vehicleInUse(vehicleId);
 if(!conflict)return false;
 const name=[conflict.vehicle?.make_model||conflict.vehicle?.code,conflict.vehicle?.plate].filter(Boolean).join(" · ")||"Veículo selecionado";
 showSystemModal({title:"Veículo já está em uso",message:"Este veículo já está vinculado a uma jornada em andamento. Selecione outro veículo disponível para iniciar sua jornada.",detail:"Veículo: "+name+(conflict.driver?.full_name?" · Em uso por: "+conflict.driver.full_name:""),kind:"warning"});
 return true;
}
function isVehicleInUseError(error){
 const message=String(error?.message||error||"").toLowerCase();
 return message.includes("vehicle")&&(/duplicate key|unique constraint|already in use|já está em uso|journey/.test(message));
}
function setBusy(form,busy){form.querySelectorAll("button").forEach(b=>b.disabled=busy)}
function setView(view){
 const changed=!$("view-"+view)||$("view-"+view).classList.contains("hidden");
 document.querySelectorAll(".view").forEach(el=>el.classList.add("hidden"));$("view-"+view)?.classList.remove("hidden");
 document.querySelectorAll(".nav").forEach(el=>{const on=el.dataset.view===view;el.classList.toggle("active",on);if(on){el.setAttribute("aria-current","page");if(matchMedia("(max-width:900px)").matches)el.scrollIntoView({inline:"nearest",block:"nearest"})}else el.removeAttribute("aria-current")});
 render();
 if(view==="fechamento"&&typeof renderDailyRatesPreview==="function")refreshClosingStatus().then(renderDailyRatesPreview);
 if(changed){const h=$("view-"+view)?.querySelector("h1");if(h){h.setAttribute("tabindex","-1");h.focus({preventScroll:true});window.scrollTo({top:0})}}
}
document.querySelectorAll(".nav").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.view)));
if(!admin){document.querySelector('[data-view="importacao-historico"]')?.classList.add("hidden");}
if(!admin)document.querySelector("[data-admin-group]")?.classList.add("hidden");
(function decorateAdminHeader(){
 if(!admin)return;
 const context=document.querySelector(".topbar .brand-context small");if(context)context.textContent="Administração";
 const actions=document.querySelector(".topbar .header-actions");
 if(actions&&!document.getElementById("adminUser")){
  const p=backend?.profile||{},user=document.createElement("div");
  user.id="adminUser";user.className="sv-user";user.innerHTML="<strong></strong><span></span>";
  const name=String(p.display_name||"").trim();
  user.querySelector("strong").textContent=name&&!["admin","manager"].includes(name.toLowerCase())?name:"Equipe YUP";
  user.querySelector("span").textContent=p.role==="manager"?"Gerente":"Administrador";
  actions.prepend(user);
 }
})();
function fillSelect(el,items,value,label,placeholder){if(!el){console.warn("YUP-ENTREGAS: seletor opcional ausente no HTML; preenchimento ignorado.");return}el.replaceChildren();const first=document.createElement("option");first.value="";first.textContent=placeholder;el.append(first);(items||[]).forEach(item=>{const o=document.createElement("option");o.value=item[value];o.textContent=label(item);el.append(o)})}
function ensureSelect(id,placeholder){const old=$(id);if(!old){console.warn("YUP-ENTREGAS: campo obrigatório ausente no HTML:",id);return null}if(old.tagName==="SELECT")return old;const select=document.createElement("select");select.id=old.id;select.required=old.required;select.className=old.className;select.setAttribute("aria-label",old.getAttribute("aria-label")||old.parentElement?.textContent.trim()||id);old.replaceWith(select);return select}
function currentDriver(){return drivers.find(d=>d.profile_id===backend?.profile?.id)}
function openJourney(){const driverId=admin?$("driverId")?.value:currentDriver()?.id;return journeys.find(j=>j.status==="open"&&driverId&&j.driver_id===driverId)||null}
function setGpsStatus(message){const el=$("gpsTrackingStatus");if(el)el.textContent=message}
function stopGpsTracking(){
 if(gpsWatchId!==null&&navigator.geolocation)navigator.geolocation.clearWatch(gpsWatchId);
 gpsWatchId=null;gpsJourneyId=null;lastGpsSaved=null;gpsSaving=false;
}
function distanceMeters(a,b){
 const rad=x=>x*Math.PI/180,dLat=rad(b.latitude-a.latitude),dLon=rad(b.longitude-a.longitude);
 const h=Math.sin(dLat/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(dLon/2)**2;
 return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
}
function startGpsTracking(journey){
 if(!journey||journey.status!=="open"||gpsJourneyId===journey.id||!navigator.geolocation)return;
 stopGpsTracking();gpsJourneyId=journey.id;
 setGpsStatus("Rastreamento contínuo ativo durante a jornada.");
 gpsWatchId=navigator.geolocation.watchPosition(async pos=>{
  if(gpsJourneyId!==journey.id||gpsSaving)return;
  const coords=pos.coords,nowMs=Date.now(),point={latitude:coords.latitude,longitude:coords.longitude};
  const shouldSave=!lastGpsSaved||nowMs-lastGpsSaved.time>=30000||distanceMeters(lastGpsSaved,point)>=30;
  setGpsStatus("Rastreamento ativo · última posição "+new Date(pos.timestamp).toLocaleTimeString("pt-BR"));
  if(!shouldSave)return;
  gpsSaving=true;
  try{
   await backend.recordJourneyLocation({journeyId:journey.id,latitude:coords.latitude,longitude:coords.longitude,accuracy:coords.accuracy,speed:coords.speed,heading:coords.heading,capturedAt:new Date(pos.timestamp).toISOString()});
   lastGpsSaved={...point,time:nowMs};
  }catch(error){console.error(error);setGpsStatus("Rastreamento ativo, mas a posição não sincronizou. Verifique a conexão.");}
  finally{gpsSaving=false;}
 },err=>{
  setGpsStatus("Rastreamento GPS interrompido: "+({1:"permissão negada",2:"posição indisponível",3:"tempo esgotado"}[err.code]||err.message));
 },{enableHighAccuracy:true,maximumAge:10000,timeout:20000});
}
function shareEntryLocationOnce(){
 if(entryLocationRequested)return;
 entryLocationRequested=true;
 if(!navigator.geolocation){setGpsStatus("Este navegador não oferece acesso à localização.");return;}
 if(localStorage.getItem(entryLocationKey)==="done"){
  setGpsStatus(currentJourney?"Preparando rastreamento contínuo da jornada…":"Localização autorizada anteriormente; aguardando uma jornada.");
  if(currentJourney)startGpsTracking(currentJourney);
  return;
 }
 setGpsStatus("Solicitando permissão de localização ao entrar no PWA…");
 navigator.geolocation.getCurrentPosition(async pos=>{
  try{
   localStorage.setItem(entryLocationKey,"done");
   if(currentJourney){
    await backend.recordJourneyLocation({journeyId:currentJourney.id,latitude:pos.coords.latitude,longitude:pos.coords.longitude,accuracy:pos.coords.accuracy,speed:pos.coords.speed,heading:pos.coords.heading,capturedAt:new Date(pos.timestamp).toISOString()});
    startGpsTracking(currentJourney);
    setGpsStatus("Localização inicial registrada; rastreamento contínuo ativo.");
   }else setGpsStatus("Localização autorizada. O rastreamento contínuo começará automaticamente quando uma jornada for iniciada.");
  }catch(error){console.error(error);setGpsStatus("Não foi possível registrar a localização inicial. Verifique a conexão.");}
 },err=>setGpsStatus("Localização não compartilhada: "+({1:"permissão negada",2:"posição indisponível",3:"tempo esgotado"}[err.code]||err.message)),{enableHighAccuracy:true,maximumAge:0,timeout:20000});
}
let journeyTimelineMap=null,journeyTimelineLine=null,journeyTimelinePins=null;
function timelineDuration(ms){
 if(!Number.isFinite(ms)||ms<0)return "—";
 const mins=Math.floor(ms/60000),h=Math.floor(mins/60),m=mins%60;
 return h?h+" h "+m+" min":m+" min";
}
async function loadJourneyTimeline(){
 const id=$("timelineJourney")?.value,target=$("journeyTimeline");
 if(!id){target.innerHTML='<p class="hint">Selecione uma jornada.</p>';return}
 target.innerHTML='<p class="hint">Carregando GPS e eventos da jornada…</p>';
 try{
  const journey=journeys.find(j=>j.id===id);
  if(!journey)throw new Error("Jornada não encontrada. Atualize os dados.");
  const raw=await backend.listJourneyLocationPoints(id);
  const points=(raw||[]).filter(p=>Number.isFinite(Number(p.latitude))&&Number.isFinite(Number(p.longitude))).sort((x,y)=>new Date(x.captured_at_device)-new Date(y.captured_at_device));
  const related=deliveries.filter(d=>d.journey_id===id),events=[];
  const started=journey.started_at_device||journey.started_at_server;
  const finished=journey.finished_at_device||journey.finished_at_server;
  const timelineStartPoint=points[0],timelineEndPoint=points[points.length-1];
  if(started)events.push({time:started,type:"Saída da loja · início da jornada",detail:"Ponto de saída"+(timelineStartPoint?" · "+Number(timelineStartPoint.latitude).toFixed(6)+", "+Number(timelineStartPoint.longitude).toFixed(6):" · GPS inicial não registrado")+" · Odômetro inicial: "+(journey.odometer_start==null?"não informado":Number(journey.odometer_start).toLocaleString("pt-BR")+" km"),kind:"journey",point:timelineStartPoint||null});
  related.forEach(d=>{
   (d.delivery_events||[]).forEach(ev=>events.push({time:ev.occurred_at_device||ev.received_at_server,type:"Entrega · "+(statusLabel[ev.event_type]||ev.event_type),detail:"Pedido "+(d.order_no||"")+" · "+d.address+(d.neighborhoods?.name?" · "+d.neighborhoods.name:"")+(ev.note?" · "+ev.note:""),kind:"delivery",address:d.address+(d.neighborhoods?.name?", "+d.neighborhoods.name:"")}));
   if(["completed","failed"].includes(d.status)&&!(d.delivery_events||[]).some(ev=>ev.event_type===d.status))events.push({time:d.updated_at||d.created_at,type:"Entrega · "+(statusLabel[d.status]||d.status),detail:"Pedido "+(d.order_no||"")+" · "+d.address,kind:"delivery",address:d.address});
  });
  points.forEach((p,i)=>events.push({time:p.captured_at_device,type:i===0?"GPS · saída da loja":i===points.length-1?"GPS · chegada/último ponto":"GPS · ponto de rota",detail:"Coordenada "+Number(p.latitude).toFixed(6)+", "+Number(p.longitude).toFixed(6),kind:"gps",point:p}));
  if(finished)events.push({time:finished,type:"Chegada · encerramento da jornada",detail:"Ponto de chegada"+(timelineEndPoint?" · "+Number(timelineEndPoint.latitude).toFixed(6)+", "+Number(timelineEndPoint.longitude).toFixed(6):" · GPS final não registrado")+" · Odômetro final: "+(journey.odometer_end==null?"não informado":Number(journey.odometer_end).toLocaleString("pt-BR")+" km"),kind:"journey",point:timelineEndPoint||null});
  events.sort((x,y)=>new Date(x.time||0)-new Date(y.time||0));
  let meters=0;
  for(let i=1;i<points.length;i++)meters+=distanceMeters({latitude:Number(points[i-1].latitude),longitude:Number(points[i-1].longitude)},{latitude:Number(points[i].latitude),longitude:Number(points[i].longitude)});
  const dist=meters>=1000?(meters/1000).toLocaleString("pt-BR",{maximumFractionDigits:2})+" km":Math.round(meters)+" m";
  const elapsed=started&&finished?timelineDuration(new Date(finished)-new Date(started)):(journey.status==="open"?"Em andamento":"Não disponível");
  const gaps=points.slice(1).map((p,i)=>new Date(p.captured_at_device)-new Date(points[i].captured_at_device)).filter(v=>v>=0);
  const maxGap=gaps.length?timelineDuration(Math.max(...gaps)):"—";
  const driver=journey.drivers?.full_name||drivers.find(d=>d.id===journey.driver_id)?.full_name||"Entregador";
  const vehicle=vehicles.find(v=>v.id===journey.vehicle_id);
  const vehicleLabel=[vehicle?.make_model||vehicle?.code,vehicle?.plate].filter(Boolean).join(" · ")||"Veículo não identificado";
  const tableRows=events.map((ev,i)=>{
   const prev=i?events[i-1]:null,gap=prev&&prev.time&&ev.time?timelineDuration(new Date(ev.time)-new Date(prev.time)):"—";
   const link=ev.point?'<a target="_blank" rel="noopener" href="https://www.google.com/maps?q='+Number(ev.point.latitude)+','+Number(ev.point.longitude)+'">Ver ponto ↗</a>':ev.address?'<a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(ev.address)+'">Ver endereço ↗</a>':"—";
   return '<tr><td>'+esc(ev.time?fmtDate(ev.time):"Horário indisponível")+'</td><td>'+esc(ev.type)+'</td><td>'+esc(ev.detail)+'</td><td>'+esc(gap)+'</td><td>'+link+'</td></tr>';
  }).join("");
  const first=points[0],last=points[points.length-1];
  const deliveryWaypoints=related.filter(d=>d.address&&d.address.trim()).map(d=>[d.address,d.neighborhoods?.name].filter(Boolean).join(", ")).slice(0,9);
  const origin=first?Number(first.latitude)+","+Number(first.longitude):(deliveryWaypoints[0]||"");
  const destination=last?Number(last.latitude)+","+Number(last.longitude):(deliveryWaypoints[deliveryWaypoints.length-1]||origin);
  const googleLink=origin&&destination?'https://www.google.com/maps/dir/?api=1&origin='+encodeURIComponent(origin)+'&destination='+encodeURIComponent(destination)+(deliveryWaypoints.length?'&waypoints='+encodeURIComponent(deliveryWaypoints.join("|")):'')+'&travelmode=driving':"https://www.google.com/maps";
  target.innerHTML='<div class="journey-timeline-summary"><article><span>Duração total</span><strong>'+esc(elapsed)+'</strong></article><article><span>Pontos GPS</span><strong>'+points.length+'</strong></article><article><span>Distância estimada</span><strong>'+esc(dist)+'</strong></article><article><span>Maior intervalo GPS</span><strong>'+esc(maxGap)+'</strong></article></div><section class="journey-timeline-map-panel"><div class="journey-timeline-map-heading"><div><strong>Saída da loja → entregas → chegada</strong><p>'+esc(driver)+' · '+esc(vehicleLabel)+'</p></div><a class="button secondary" target="_blank" rel="noopener" href="'+googleLink+'">Abrir no Google Maps ↗</a></div><div id="journeyTimelineMap" class="journey-timeline-map"></div><p class="hint">'+(points.length?'Rota do Google Maps: saída registrada por GPS, endereços das entregas e último ponto GPS disponível. Horários e odômetros estão na linha do tempo abaixo.':'Esta jornada não possui pontos GPS salvos; o caminho não pode ser reconstruído retroativamente.')+'</p></section><section class="journey-timeline-events"><h3>Linha do tempo detalhada</h3><div class="table-wrap"><table><thead><tr><th>Horário</th><th>Evento</th><th>Detalhes</th><th>Intervalo desde o evento anterior</th><th>Local</th></tr></thead><tbody>'+tableRows+'</tbody></table></div></section><p class="hint">Distância estimada pela soma entre pontos GPS consecutivos em linha reta; não é a quilometragem rodoviária exata. O intervalo entre eventos mede o tempo entre registros, não necessariamente o tempo efetivo de direção. A precisão depende do GPS, da conexão e de o sistema operacional manter o PWA ativo.</p>';
  const mapNode=$("journeyTimelineMap");
  if(!points.length){
   mapNode.innerHTML='<div class="journey-timeline-map-empty">Não há pontos GPS registrados para exibir no Google Maps.</div>';
   return;
  }
  const firstPoint=points[0],lastPoint=points[points.length-1];
  const embedOrigin=Number(firstPoint.latitude)+","+Number(firstPoint.longitude);
  const embedDestination=Number(lastPoint.latitude)+","+Number(lastPoint.longitude);
  const separated=distanceMeters({latitude:Number(firstPoint.latitude),longitude:Number(firstPoint.longitude)},{latitude:Number(lastPoint.latitude),longitude:Number(lastPoint.longitude)})>=50;
  const directionsUrl="https://www.google.com/maps/dir/?api=1&origin="+encodeURIComponent(embedOrigin)+"&destination="+encodeURIComponent(embedDestination)+(deliveryWaypoints.length?"&waypoints="+encodeURIComponent(deliveryWaypoints.join("|")):"")+"&travelmode=driving";
  if(!separated){
   mapNode.innerHTML='<div class="journey-timeline-map-empty"><strong>Início e fim aparecem no mesmo ponto GPS.</strong><p>O rastreamento desta jornada não registrou deslocamento suficiente entre o primeiro e o último ponto. Para exibir a rota real, o GPS precisa permanecer ativo durante a jornada e sincronizar pontos ao longo do percurso.</p><a class="button secondary" target="_blank" rel="noopener" href="'+directionsUrl+'">Abrir rota e entregas no Google Maps ↗</a></div>';
   return;
  }
  const embedUrl="https://maps.google.com/maps?saddr="+encodeURIComponent(embedOrigin)+"&daddr="+encodeURIComponent(embedDestination)+"&output=embed";
  mapNode.innerHTML='<iframe title="Trajeto da jornada do início ao fim no Google Maps" src="'+embedUrl+'" width="100%" height="100%" style="border:0" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe><p class="hint">Origem: primeiro ponto GPS registrado · Destino: último ponto GPS registrado. Use “Abrir no Google Maps” para incluir os endereços das entregas.</p>';
  journeyTimelineMap=null;journeyTimelineLine=null;journeyTimelinePins=null;
 }catch(error){console.error(error);target.innerHTML='<p class="hint">Não foi possível carregar a linha do tempo: '+esc(error.message)+'</p>'}
}
$("loadTimeline")?.addEventListener("click",loadJourneyTimeline);
function setSupabaseDataStatus(message,kind="error"){
 const el=$("supabaseDataStatus");if(!el)return;
 if(!message){el.textContent="";el.className="supabase-data-status hidden";return;}
 el.textContent=message;el.className="supabase-data-status "+(kind==="warning"?"is-warning":"is-error");
}
async function refresh(){
 if(loading)return;
 loading=true;
 let operationsLoadFailed=false;
 try{
  // Carrega e exibe os cadastros mestres antes das operações. Assim, uma migração
  // ausente em journeys/deliveries não apaga as opções de veículos, entregadores e bairros.
  const masterResults = await Promise.allSettled([
   backend.listDrivers(), backend.listVehicles(), backend.listNeighborhoods()
  ]);
  const masterNames = ["entregadores (drivers)", "veículos (vehicles)", "bairros (neighborhoods)"];
  const masterErrors = [];
  drivers = masterResults[0].status === "fulfilled" ? masterResults[0].value : [];
  vehicles = masterResults[1].status === "fulfilled" ? masterResults[1].value : [];
  neighborhoods = masterResults[2].status === "fulfilled" ? masterResults[2].value : [];
  masterResults.forEach((result, index) => {
   if (result.status === "rejected") {
    const detail = result.reason?.message || String(result.reason || "erro desconhecido");
    masterErrors.push(masterNames[index] + ": " + detail);
    console.error("YUP-ENTREGAS: falha ao carregar " + masterNames[index], result.reason);
   }
  });
  const driverSelect=ensureSelect("driverId","Selecione o entregador");
  const vehicleSelect=ensureSelect("vehicle","Selecione o veículo");
  fillSelect(driverSelect,drivers,"id",d=>d.registration_no+" — "+d.full_name,drivers.length?"Selecione o entregador":"Nenhum entregador ativo vinculado");
  if(vehicleSelect){
   vehicleSelect.replaceChildren();
   const vehiclePlaceholder=document.createElement("option");
   vehiclePlaceholder.value="";
   vehiclePlaceholder.textContent=vehicles.length?"Selecione o veículo":"Nenhum veículo ativo encontrado no banco de dados";
   vehicleSelect.append(vehiclePlaceholder);
   vehicles.forEach(v=>{
    const option=document.createElement("option");
    option.value=v.id;
    option.textContent=v.code+(v.plate?" — "+v.plate:"")+(v.make_model?" · "+v.make_model:"")+(!v.active?" (INATIVO)":"");
    option.disabled=!v.active;
    vehicleSelect.append(option);
   });
   vehicleSelect.disabled=vehicles.length===0;
   prefillVehicleOdometer();
  }
  if(!admin){
   const d=currentDriver();
   if(d){driverSelect.value=d.id;driverSelect.disabled=true;driverSelect.title="Preenchido automaticamente pelo usuário conectado";}
   else{driverSelect.disabled=true;driverSelect.title="Nenhum cadastro ativo vinculado a esta conta";}
  }else{
   driverSelect.disabled=false;
   if(!driverSelect.value&&drivers.length)driverSelect.value=drivers[0].id;
   driverSelect.onchange=()=>{currentJourney=openJourney();render();};
  }
  fillSelect($("neighborhood"),neighborhoods,"id",n=>n.name,neighborhoods.length?"Selecione o bairro":"Nenhum bairro ativo encontrado no banco de dados");
  const catalogNeighborhood=$("deliveryCatalogForm")?.elements.neighborhood;
  if(catalogNeighborhood){const selected=catalogNeighborhood.value;fillSelect(catalogNeighborhood,neighborhoods,"id",n=>n.name,neighborhoods.length?"Selecione o bairro":"Nenhum bairro ativo encontrado");catalogNeighborhood.value=selected;}

  fillSelect($("routePlanDriver"),drivers,"id",d=>d.registration_no+" — "+d.full_name,drivers.length?"Selecione o entregador":"Nenhum entregador ativo vinculado");
  $("routePlanStopsEditor")?.querySelectorAll('.route-stop-editor select[name="neighborhood"]').forEach(select=>{
   const selected=select.value;select.innerHTML='<option value="">Selecione o bairro</option>'+neighborhoods.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.name)+'</option>').join("");select.value=selected;
  });

  try{
   const result=await backend.listOperations();
   journeys=result.journeys;
   deliveries=result.deliveries;
   journeysTotalFromSupabase=Number.isFinite(result.journeysTotal)?result.journeysTotal:journeys.length;
   deliveriesTotalFromSupabase=Number.isFinite(result.deliveriesTotal)?result.deliveriesTotal:deliveries.length;
   populateTimelineJourneySelect();
   currentJourney=openJourney();
   try{routePlans=await backend.listRoutePlans();routePlansError="";}catch(routeError){routePlans=[];routePlansError=routeError?.message||"erro desconhecido";console.error("YUP-ENTREGAS: falha ao carregar rotas prontas",routeError);}
   shareEntryLocationOnce();
   if(localStorage.getItem(entryLocationKey)==="done"&&currentJourney)startGpsTracking(currentJourney);
   else if(!currentJourney&&gpsWatchId!==null)stopGpsTracking();
  }catch(operationsError){
   operationsLoadFailed=true;
   console.error("YUP-ENTREGAS: falha ao carregar jornadas/entregas",operationsError);
   const detail=operationsError?.message||String(operationsError||"erro desconhecido");
   setSupabaseDataStatus("O Supabase conectou, mas não foi possível carregar jornadas e entregas. Detalhe: "+detail+" Confira as migrações e as permissões RLS. Os dados anteriores não foram substituídos.");
  }
  if(masterErrors.length){
   setSupabaseDataStatus("Alguns cadastros não carregaram: "+masterErrors.join(" | ")+". Confira as tabelas e as permissões RLS.","warning");
  }else if(!operationsLoadFailed){
   setSupabaseDataStatus("");
  }
  render();
 }catch(error){
  console.error("YUP-ENTREGAS: falha ao carregar cadastros do Supabase",error);
  const detail=error?.message||String(error||"erro desconhecido");
  setSupabaseDataStatus("Falha ao carregar dados do Supabase: "+detail+" Confira a conexão, a URL/chave pública, as migrações e as permissões RLS.");
  const vehicleSelect=$("vehicle");
  if(vehicleSelect){vehicleSelect.replaceChildren();const option=document.createElement("option");option.value="";option.textContent="Falha ao carregar veículos — "+detail;vehicleSelect.append(option);vehicleSelect.disabled=true;}
 }finally{loading=false}
}
function prefillVehicleOdometer(){
 const vehicleId=$("vehicle")?.value,field=$("odoStart");
 if(!field)return;
 if(!vehicleId){field.value="";field.placeholder="Selecione um veículo para preencher automaticamente";return;}
 const history=journeys.filter(j=>String(j.vehicle_id)===String(vehicleId)).sort((a,b)=>{
  const ta=new Date(a.finished_at_server||a.started_at_server||0).getTime();
  const tb=new Date(b.finished_at_server||b.started_at_server||0).getTime();
  return tb-ta;
 });
 const latestWithEnd=history.find(j=>j.odometer_end!==null&&j.odometer_end!==undefined&&j.odometer_end!=="");
 const source=latestWithEnd;
 if(source){
  const value=source.odometer_end;
  field.readOnly=true;
  field.value=String(value);
  field.placeholder="Último odômetro final registrado para este veículo";
  field.title="Preenchido pelo último odômetro final registrado no sistema.";
 }else{
  field.readOnly=false;
  field.value="";
  field.placeholder="Sem histórico para este veículo — informe o odômetro inicial";
  field.title="Este veículo ainda não possui jornadas com odômetro registrado.";
 }
}
$("vehicle")?.addEventListener("change",prefillVehicleOdometer);
const journeyTypeField=$("journeyType"),journeyNoteWrap=$("journeyPurposeNoteWrap"),journeyNoteField=$("journeyPurposeNote");
 const syncJourneyPurpose=()=>{const isStore=journeyTypeField?.value==="store_use";journeyNoteWrap?.classList.toggle("hidden",!isStore);if(journeyNoteField)journeyNoteField.required=!!isStore;};
 journeyTypeField?.addEventListener("change",syncJourneyPurpose);syncJourneyPurpose();
 $("journeyForm").addEventListener("submit",async e=>{
 e.preventDefault();if(currentJourney)return notify("Já existe uma jornada aberta para este entregador.");
 const driverId=$("driverId").value,vehicleId=$("vehicle").value,odometerStart=Number($("odoStart").value),journeyType=journeyTypeField?.value||"delivery",purposeNote=String(journeyNoteField?.value||"").trim();
 if(!$("odoStart").value||!Number.isFinite(odometerStart)||odometerStart<=0)return notify("Não há odômetro válido para este veículo. Confira o histórico ou registre o valor inicial.");
 if(journeyType==="store_use"&&!purposeNote)return notify("Informe a finalidade do deslocamento da loja.");
 if(!driverId||!vehicleId)return notify("Selecione um entregador e um veículo cadastrados.");
 if(vehicleInUseMessage(vehicleId))return;
 setBusy(e.target,true);
 try{await backend.startJourney({driverId,vehicleId,odometerStart,journeyType,purposeNote});e.target.reset();syncJourneyPurpose();await refresh();notify("Jornada iniciada e salva no banco de dados.");}
 catch(error){console.error(error);if(isVehicleInUseError(error)){await refresh();showSystemModal({title:"Veículo já está em uso",message:"Outro entregador iniciou uma jornada com este veículo antes de você. Selecione outro veículo disponível.",kind:"warning"});}else notify("Não foi possível iniciar a jornada: "+error.message);}
 finally{setBusy(e.target,false)}
});
$("finishJourney").addEventListener("click",async()=>{
 if(!currentJourney)return;
 const journeyDeliveries=deliveries.filter(d=>d.journey_id===currentJourney.id);
 if(currentJourney.journey_type!=="store_use"&&!journeyDeliveries.length)return notify("Não é possível encerrar a jornada sem pelo menos uma entrega cadastrada. Adicione uma entrega e tente novamente.");
 const raw=prompt("Informe o odômetro final (km):");if(raw===null)return;
 const end=Number(raw);if(!Number.isFinite(end)||end<Number(currentJourney.odometer_start))return notify("Odômetro inválido: deve ser igual ou superior ao inicial.");
 const pending=deliveries.filter(d=>d.journey_id===currentJourney.id&&!["completed","failed"].includes(d.status));
 if(pending.length)return notify("Finalize ou marque como não realizada cada entrega antes de encerrar a jornada.");
 try{const finishedId=currentJourney.id;await backend.finishJourney({journeyId:finishedId,odometerEnd:end});stopGpsTracking();await refresh();notify("Jornada finalizada e salva no banco de dados.");}
 catch(error){console.error(error);notify("Não foi possível finalizar a jornada: "+error.message)}
});
$("deliveryCatalogForm")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,message=$("deliveryCatalogMessage"),button=form.querySelector('button[type="submit"]');
 const values=new FormData(form),address=String(values.get("address")||"").trim();
 if(!address){message.textContent="Informe o endereço completo.";return;}
 button.disabled=true;message.textContent="Cadastrando pedido…";
 try{
  const created=await backend.createDelivery({journeyId:null,customerName:values.get("customerName"),neighborhoodId:values.get("neighborhood")||null,address,reference:values.get("reference"),mapLink:values.get("mapLink"),priority:values.get("priority")||"normal"});
  await refresh();form.reset();message.textContent="Entrega "+(created.order_no||"") +" cadastrada e disponível para o entregador.";
 }catch(error){console.error(error);message.textContent="Não foi possível cadastrar a entrega. "+(error?.message||"Verifique a migração do Supabase.");}
 finally{button.disabled=false;}
});
$("refreshDeliveryCatalog")?.addEventListener("click",refresh);
$("deliveryForm").addEventListener("submit",async e=>{
 e.preventDefault();if(!currentJourney)return notify("Inicie uma jornada antes de adicionar entregas.");
 const address=$("address").value.trim();
 if(!address)return notify("Informe o endereço da entrega.");
 const related=deliveries.filter(d=>d.journey_id===currentJourney.id);
 setBusy(e.target,true);
 try{
  const created=await backend.createDelivery({journeyId:currentJourney.id,customerName:$("customerName")?.value,neighborhoodId:$("neighborhood").value||null,address,reference:$("reference").value.trim(),priority:priorityMap[$("priority").value]||"normal",mapLink:$("mapLink").value.trim(),sequenceNo:related.length+1});
  e.target.reset();await refresh();notify("Entrega de "+(created.customer_order_ref||"cliente não informado")+" cadastrada.");
 }catch(error){console.error(error);notify("Não foi possível cadastrar a entrega: "+error.message)}
 finally{setBusy(e.target,false)}
});
$("pasteLocation").addEventListener("click",()=>{
 if(!navigator.geolocation)return notify("Geolocalização não disponível neste navegador.");
 navigator.geolocation.getCurrentPosition(pos=>{const {latitude,longitude}=pos.coords;$("mapLink").value="https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(latitude+","+longitude);if(!$("address").value)$("address").value=latitude.toFixed(6)+", "+longitude.toFixed(6)},err=>notify("Não foi possível obter a localização. Verifique a permissão do navegador. ("+err.message+")"),{enableHighAccuracy:true,timeout:10000});
});
function mapLinkDestination(raw){
 const value=String(raw||"").trim();
 if(!value)return {kind:"none"};
 let url;
 try{url=new URL(value)}catch{return {kind:"text",value};}
 if(!["https:","http:"].includes(url.protocol))return {kind:"text",value};
 const host=url.hostname.toLowerCase();
 const isGoogleMaps=host==="maps.google.com"||host==="maps.app.goo.gl"||host==="goo.gl"||host==="google.com"||host.endsWith(".google.com");
 // Links curtos não expõem a coordenada no próprio URL. Abra o link original para o Maps resolver o destino.
 if(host==="maps.app.goo.gl"||(host==="goo.gl"&&url.pathname.startsWith("/maps")))return {kind:"direct",url:url.href};
 const coordinatePatterns=[
  /@(-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/,
  /!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/,
  /(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/
 ];
 const candidates=[url.searchParams.get("q"),url.searchParams.get("query"),url.searchParams.get("destination"),url.pathname,url.href].filter(Boolean);
 for(const candidate of candidates){
  for(const pattern of coordinatePatterns){
   const match=candidate.match(pattern);
   if(match){
    const lat=Number(match[1]),lng=Number(match[2]);
    if(Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180)
     return {kind:"coordinates",value:lat+","+lng};
   }
  }
 }
 if(isGoogleMaps)return {kind:"direct",url:url.href};
 return {kind:"text",value};
}
function deliveryDestination(delivery){
 const parsed=mapLinkDestination(delivery.map_link);
 if(parsed.kind==="coordinates")return parsed.value;
 // Links curtos não podem ser usados como waypoints. Nesse caso, usamos o endereço cadastrado.
 return [delivery.address,delivery.neighborhoods?.name,"Santarém, PA, Brasil"].filter(Boolean).join(", ");
}
function openGoogleRoute(items,startIndex=0){
 const stops=items.slice(startIndex);
 if(!stops.length)return notify("Cadastre pelo menos uma entrega para abrir a rota.");
 // Sem origem fixa, o Google Maps pode usar a posição atual como ponto de partida.
 const maxWaypoints=3;
 const batchSize=maxWaypoints+1;
 const batch=stops.slice(0,batchSize);
 const destinations=batch.map(deliveryDestination);
 const destination=destinations[destinations.length-1];
 const waypoints=destinations.slice(0,-1);
 const params=new URLSearchParams({api:"1",destination,travelmode:"driving"});
 if(waypoints.length)params.set("waypoints",waypoints.join("|"));
 window.open("https://www.google.com/maps/dir/?"+params.toString(),"_blank","noopener,noreferrer");
 if(stops.length>batch.length){
  notify("Este trecho inclui as entregas "+(startIndex+1)+" a "+(startIndex+batch.length)+". Para continuar, abra novamente a rota e selecione a próxima entrega.");
 }
}
async function deliveryAction(id,action){
 const d=deliveries.find(x=>x.id===id);if(!d)return;
 if(action==="navigate"){
  const parsed=mapLinkDestination(d.map_link);
  if(parsed.kind==="direct"){window.open(parsed.url,"_blank","noopener,noreferrer");return}
  const destination=parsed.kind==="coordinates"?parsed.value:(parsed.kind==="text"&&d.map_link&&!/^https?:\/\//i.test(parsed.value)?parsed.value:[d.address,d.neighborhoods?.name,"Santarém, PA, Brasil"].filter(Boolean).join(", "));
  window.open("https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent(destination)+"&travelmode=driving","_blank","noopener,noreferrer");
  return
 }
 if(action==="up"||action==="down"){
  const siblings=deliveries.filter(x=>x.journey_id===d.journey_id).sort((a,b)=>a.sequence_no-b.sequence_no);const i=siblings.findIndex(x=>x.id===id),j=action==="up"?i-1:i+1;if(j<0||j>=siblings.length)return;
  return notify("A reordenação segura da rota será ativada na próxima etapa.");
 }
 const statuses={start:"in_transit",arrive:"at_destination",complete:"completed",failed:"failed"};const status=statuses[action];if(!status)return;
 if(action==="complete"&&!confirm("Confirmar conclusão desta entrega?"))return;
 if(action==="failed"&&!confirm("Marcar esta entrega como não realizada?"))return;
 const previousStatus=d.status;
 const buttons=[...document.querySelectorAll('[data-act][data-id]')].filter(b=>b.dataset.id===id&&b.dataset.act===action);
 buttons.forEach(b=>{b.disabled=true;b.dataset.originalLabel=b.textContent;b.textContent="Atualizando…";b.setAttribute("aria-busy","true")});
 // Atualização otimista: a interface responde imediatamente enquanto o banco confirma a alteração.
 d.status=status;
 renderDeliveries();
 notify("Atualizando entrega…");
 try{
  await backend.updateDeliveryStatus({deliveryId:id,status});
  await refresh();
  notify("Entrega atualizada.");
 }catch(error){
  console.error(error);
  d.status=previousStatus;
  renderDeliveries();
  notify("Não foi possível atualizar a entrega. Confira a conexão e tente novamente.");
 }finally{
  buttons.forEach(b=>{b.disabled=false;b.removeAttribute("aria-busy");delete b.dataset.originalLabel});
 }
}
function renderDeliveries(){
 const list=$("deliveryList");
 const ds=currentJourney?deliveries.filter(d=>d.journey_id===currentJourney.id).sort((a,b)=>a.sequence_no-b.sequence_no):[];
 const pending=ds.filter(d=>!["completed","failed"].includes(d.status));
 const completed=ds.filter(d=>["completed","failed"].includes(d.status));
 const next=pending[0]||null;
 const metricStopsEl=$("metricStops"),metricDoneEl=$("metricDone"),metricKmEl=$("metricKm");
 if(metricStopsEl)metricStopsEl.textContent=ds.length;
 if(metricDoneEl)metricDoneEl.textContent=ds.filter(d=>d.status==="completed").length;
 if(metricKmEl)metricKmEl.textContent=currentJourney?"Em andamento":"—";
 $("journeyBadge").textContent=currentJourney?"Jornada em andamento":"Jornada não iniciada";
 $("startJourney").classList.toggle("hidden",!!currentJourney);
 $("finishJourney").classList.toggle("hidden",!currentJourney);
 ["driverId","vehicle","odoStart"].forEach(id=>$(id).disabled=!!currentJourney||(!admin&&id==="driverId"));
 if(!ds.length){
  list.className="delivery-list empty";
  list.innerHTML='<p>Nenhuma entrega cadastrada nesta jornada.</p>';
  return;
 }
 list.className="delivery-list";
 const nextCard=next?'<section class="next-stop-card" aria-label="Próxima entrega"><div class="next-stop-kicker">PRÓXIMA PARADA</div><div class="next-stop-heading"><span class="next-stop-number">'+esc(next.order_no||("Parada "+(ds.indexOf(next)+1)))+'</span><span class="tag '+(next.status==="completed"?"done":"")+'">'+esc(statusLabel[next.status]||next.status)+'</span></div><h3>'+esc(next.neighborhoods?.name||"Bairro não informado")+'</h3><p class="next-stop-address">'+esc(next.address)+(next.reference?" · "+esc(next.reference):"")+'</p><div class="next-stop-actions"><button class="button primary next-navigate" type="button" data-act="navigate" data-id="'+next.id+'">↗ Navegar até aqui</button>'+(next.status==="pending"?'<button class="button secondary" type="button" data-act="start" data-id="'+next.id+'">Iniciar entrega</button>':"")+(next.status==="in_transit"?'<button class="button secondary" type="button" data-act="arrive" data-id="'+next.id+'">Cheguei ao endereço</button>':"")+(["in_transit","at_destination"].includes(next.status)?'<button class="button primary" type="button" data-act="complete" data-id="'+next.id+'">✓ Concluir entrega</button>':"")+'<p class="next-stop-progress">'+ds.filter(d=>d.status==="completed").length+' de '+ds.length+' entregas concluídas</p></div></section>':'<section class="next-stop-card route-finished"><div class="next-stop-kicker">ROTA CONCLUÍDA</div><h3>Você chegou ao fim da rota!</h3><p>Todas as entregas foram concluídas ou marcadas como não realizadas.</p></section>';
 list.innerHTML=nextCard+pending.map((d,i)=>'<div class="delivery-card '+(next&&d.id===next.id?'is-next-stop':'')+'"><div class="stop-number">'+(i+1)+'</div><div class="delivery-card-main"><h3>Ordem '+esc(d.order_no)+' · '+esc(d.neighborhoods?.name||"Bairro não informado")+'</h3><p>'+esc(d.address)+(d.reference?" · "+esc(d.reference):"")+'</p><p>Prioridade: '+esc(d.priority)+' · Criada: '+fmtDate(d.created_at)+'</p><p>Status: '+esc(statusLabel[d.status]||d.status)+'</p>'+(d.delivery_events?.length?'<details><summary>Linha do tempo ('+d.delivery_events.length+')</summary>'+d.delivery_events.map(ev=>'<p>'+esc(statusLabel[ev.event_type]||ev.event_type)+': '+fmtDate(ev.received_at_server)+(ev.note?" · "+esc(ev.note):"")+'</p>').join("")+'</details>':"")+'<div class="actions"><button class="mini" data-act="up" data-id="'+d.id+'" aria-label="Subir entrega">↑ Subir</button><button class="mini" data-act="down" data-id="'+d.id+'" aria-label="Descer entrega">↓ Descer</button><button class="mini" data-act="navigate" data-id="'+d.id+'">Navegar</button>'+(d.status==="pending"?'<button class="mini" data-act="start" data-id="'+d.id+'">Registrar saída</button>':"")+(d.status==="in_transit"?'<button class="mini" data-act="arrive" data-id="'+d.id+'">Registrar chegada</button><button class="mini" data-act="complete" data-id="'+d.id+'">Concluir</button>':"")+(d.status==="at_destination"?'<button class="mini" data-act="complete" data-id="'+d.id+'">Concluir</button>':"")+(["pending","in_transit","at_destination"].includes(d.status)?'<button class="mini" data-act="failed" data-id="'+d.id+'">Não realizada</button>':"")+'</div></div><span class="tag '+(d.status==="completed"?"done":"")+'">'+esc(statusLabel[d.status]||d.status)+'</span></div>').join("");
 if(completed.length){
  const history=document.createElement("details");
  history.className="route-history";
  const summary=document.createElement("summary");
  summary.textContent="Histórico da rota · "+completed.length+" entregas finalizadas";
  history.append(summary);
  const historyList=document.createElement("div");
  historyList.className="delivery-list";
  completed.forEach((d,i)=>{
   const item=document.createElement("article");
   item.className="delivery-card";
   const number=document.createElement("div");
   number.className="stop-number";
   number.textContent=String(ds.findIndex(x=>x.id===d.id)+1);
   const body=document.createElement("div");
   body.className="delivery-card-main";
   const title=document.createElement("h3");
   title.textContent="Ordem "+(d.order_no||"—")+" · "+(d.neighborhoods?.name||"Bairro não informado");
   const address=document.createElement("p");
   address.textContent=d.address+(d.reference?" · "+d.reference:"");
   const state=document.createElement("p");
   state.textContent="Status: "+(statusLabel[d.status]||d.status)+" · "+fmtDate(d.updated_at||d.created_at);
   body.append(title,address,state);
   const tag=document.createElement("span");
   tag.className="tag "+(d.status==="completed"?"done":"");
   tag.textContent=statusLabel[d.status]||d.status;
   item.append(number,body,tag);
   historyList.append(item);
  });
  history.append(historyList);
  list.append(history);
 }
 list.querySelectorAll("button[data-act]").forEach(b=>b.addEventListener("click",()=>deliveryAction(b.dataset.id,b.dataset.act)));
}
$("openRoute").addEventListener("click",()=>{
 const ds=deliveries.filter(d=>currentJourney?d.journey_id===currentJourney.id:d.journey_id&&journeys.some(j=>j.id===d.journey_id&&j.status!=="cancelled"))
  .filter(d=>!["completed","failed"].includes(d.status))
  .sort((a,b)=>a.sequence_no-b.sequence_no);
 if(!ds.length)return notify("Não há entregas pendentes cadastradas para montar a rota.");
 let startIndex=0;
 const maxStopsPerSegment=4;
 if(ds.length>maxStopsPerSegment){
  const answer=prompt("Há "+ds.length+" entregas pendentes. O Google Maps no celular aceita um número limitado de paradas. Informe a primeira entrega do trecho: 1, 5, 9...", "1");
  if(answer===null)return;
  const first=Number(answer);
  if(!Number.isInteger(first)||first<1||first>ds.length||((first-1)%maxStopsPerSegment)!==0)
   return notify("Escolha a primeira entrega de um trecho: 1, 5, 9, 13...");
  startIndex=first-1;
 }
 openGoogleRoute(ds,startIndex);
});
function populateTimelineJourneySelect(){
 const timelineSelect=$("timelineJourney");
 if(!timelineSelect)return;
 const selected=timelineSelect.value;
 timelineSelect.replaceChildren();
 const first=document.createElement("option");
 first.value="";
 first.textContent=journeys.length?"Selecione uma jornada":"Nenhuma jornada encontrada";
 timelineSelect.append(first);
 [...journeys].sort((a,b)=>new Date(b.started_at_device||b.started_at_server||0)-new Date(a.started_at_device||a.started_at_server||0)).forEach(j=>{
  const o=document.createElement("option");
  o.value=j.id;
  const driver=j.drivers?.full_name||drivers.find(d=>d.id===j.driver_id)?.full_name||drivers.find(d=>d.id===j.driver_id)?.registration_no||"Entregador";
  const vehicle=vehicles.find(v=>v.id===j.vehicle_id);
  const vehicleLabel=[vehicle?.code,vehicle?.plate].filter(Boolean).join(" · ");
  o.textContent=driver+" · "+fmtDate(j.started_at_device||j.started_at_server)+" · "+(statusLabel[j.status]||j.status)+(vehicleLabel?" · "+vehicleLabel:"");
  timelineSelect.append(o);
 });
 if(journeys.some(j=>j.id===selected))timelineSelect.value=selected;
}
function confirmDeletePendingDelivery(delivery){
 return new Promise(resolve=>{
  const overlay=document.createElement("div");
  overlay.className="delivery-delete-backdrop";
  overlay.innerHTML='<section class="delivery-delete-modal" role="dialog" aria-modal="true" aria-labelledby="deliveryDeleteTitle" aria-describedby="deliveryDeleteDescription"><div class="delivery-delete-eyebrow">CONFIRMAR EXCLUSÃO</div><h2 id="deliveryDeleteTitle">Excluir entrega?</h2><p id="deliveryDeleteDescription">Você está prestes a excluir a entrega <strong></strong>. Esta ação não pode ser desfeita.</p><div class="delivery-delete-actions"><button type="button" class="button secondary" data-delete-cancel>Cancelar</button><button type="button" class="button danger" data-delete-confirm>Excluir entrega</button></div></section>';
  overlay.querySelector("strong").textContent=delivery.order_no||"selecionada";
  document.body.append(overlay);
  const cancel=overlay.querySelector("[data-delete-cancel]"), confirm=overlay.querySelector("[data-delete-confirm]");
  let finished=false;
  const close=value=>{if(finished)return;finished=true;document.removeEventListener("keydown",onKeyDown);overlay.remove();resolve(value);};
  const onKeyDown=event=>{if(event.key==="Escape"){event.preventDefault();close(false);}if(event.key==="Tab"){if(event.shiftKey&&document.activeElement===cancel){event.preventDefault();confirm.focus();}else if(!event.shiftKey&&document.activeElement===confirm){event.preventDefault();cancel.focus();}}};
  cancel.addEventListener("click",()=>close(false));
  confirm.addEventListener("click",()=>close(true));
  overlay.addEventListener("click",event=>{if(event.target===overlay)close(false);});
  document.addEventListener("keydown",onKeyDown);
  cancel.focus();
 });
}
function renderDeliveryCatalog(){
 const target=$("deliveryCatalogList");if(!target)return;
 const pending=deliveries.filter(d=>!d.journey_id&&d.status==="pending").sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
 if(!pending.length){target.innerHTML='<p class="hint">Nenhuma entrega pendente no momento.</p>';return;}
 target.innerHTML='<div class="table-wrap"><table><thead><tr><th>Pedido</th><th>Endereço</th><th>Prioridade</th><th>Cadastrada por</th><th>Ação</th></tr></thead><tbody>'+pending.map(d=>'<tr><td><strong>'+esc(d.order_no||"PEDIDO")+'</strong></td><td>'+esc(d.address)+'<small style="display:block">'+esc(d.neighborhoods?.name||"BAIRRO NÃO INFORMADO")+(d.reference?' · '+esc(d.reference):"")+'</small></td><td>'+esc(({normal:"Normal",high:"Alta",scheduled:"Agendada"})[d.priority]||d.priority)+'</td><td>'+esc(d.created_source==="management"?"Administração/Vendas":"Entregador")+'</td><td><button type="button" class="button danger" data-delete-pending-delivery="'+esc(d.id)+'">Excluir</button></td></tr>').join("")+'</tbody></table></div>';
 target.onclick=async event=>{const button=event.target.closest("[data-delete-pending-delivery]");if(!button)return;const id=button.dataset.deletePendingDelivery;const delivery=pending.find(item=>item.id===id);if(!delivery)return;if(!await confirmDeletePendingDelivery(delivery))return;button.disabled=true;button.textContent="Excluindo…";try{await backend.deletePendingDelivery({deliveryId:id});deliveries=deliveries.filter(item=>item.id!==id);renderDeliveryCatalog();const msg=$("deliveryCatalogMessage");if(msg)msg.textContent="Entrega excluída com sucesso.";notify("Entrega excluída.");}catch(error){console.error(error);button.disabled=false;button.textContent="Excluir";const msg=$("deliveryCatalogMessage");if(msg)msg.textContent="Não foi possível excluir: "+(error?.message||"verifique as permissões no Supabase.");notify("Não foi possível excluir a entrega.");}};
}
function renderRoutePlans(){
 const target=$("routePlansList");if(!target)return;
 if(routePlansError){target.innerHTML='<p class="warning">Não foi possível carregar rotas prontas: '+esc(routePlansError)+'. Confira se a migração supabase/route-plans-migration.sql foi aplicada no Supabase.</p>';return;}
 if(!routePlans.length){target.innerHTML='<p class="hint">Nenhuma rota pronta cadastrada. Monte uma rota acima para atribuí-la a um entregador.</p>';return;}
 target.innerHTML=routePlans.map(plan=>{
  const journey=journeys.find(j=>j.route_plan_id===plan.id);
  const status=journey?(journey.status==="open"?"Em andamento":journey.status==="finished"?"Concluída":"Jornada cancelada"):"Aguardando início";
  const driverName=plan.drivers?.full_name||drivers.find(d=>d.id===plan.assigned_driver_id)?.full_name||"Entregador";
  const stops=(plan.route_plan_stops||[]).slice().sort((a,b)=>a.sequence_no-b.sequence_no);
  return '<article class="route-plan-card"><div class="route-plan-card-head"><div><span class="route-plan-eyebrow">'+stops.length+' parada(s)</span><h3>'+esc(plan.title)+'</h3><p>'+esc(driverName)+'</p></div><span class="route-plan-status '+(journey?.status==="open"?"is-active":journey?.status==="finished"?"is-done":"")+'">'+status+'</span></div><ol>'+stops.map(stop=>'<li><span>'+stop.sequence_no+'</span><div><strong>'+esc(stop.address)+'</strong><small>'+esc(stop.neighborhoods?.name||"Bairro não informado")+(stop.reference?" · "+esc(stop.reference):"")+'</small></div></li>').join("")+'</ol><p class="route-plan-date">Criada em '+fmtDate(plan.created_at)+'</p></article>';
 }).join("");
}
function uppercaseRouteTextInputs(root=$("routePlanForm")){
 if(!root)return;
 root.querySelectorAll('input:not([type="url"]):not([type="number"]):not([type="email"]):not([type="password"])').forEach(input=>{
  input.addEventListener("input",()=>{const start=input.selectionStart,end=input.selectionEnd;const upper=input.value.toLocaleUpperCase("pt-BR");if(input.value!==upper){input.value=upper;try{input.setSelectionRange(start,end)}catch(_){}}});
  if(input.value)input.value=input.value.toLocaleUpperCase("pt-BR");
 });
}
function refreshRoutePlanStopControls(){
 const target=$("routePlanStopsEditor");if(!target)return;
 const cards=[...target.querySelectorAll(".route-stop-editor")];
 cards.forEach((card,index)=>{
  card.querySelector(".route-stop-editor-head strong").textContent="Parada "+(index+1);
  const up=card.querySelector('[data-stop-move="up"]'),down=card.querySelector('[data-stop-move="down"]');
  if(up)up.disabled=index===0;
  if(down)down.disabled=index===cards.length-1;
 });
 const count=$("routePlanStopCount");
 if(count)count.textContent=cards.length+" "+(cards.length===1?"parada":"paradas");
 const preview=$("previewRoutePlan");
 if(preview)preview.disabled=!cards.some(card=>card.querySelector('[name="address"]').value.trim());
}
function appendRoutePlanStop(){
 const target=$("routePlanStopsEditor");if(!target)return;
 const n=target.querySelectorAll(".route-stop-editor").length+1;
 const card=document.createElement("section");card.className="route-stop-editor";
 card.innerHTML='<div class="route-stop-editor-head"><div class="route-stop-editor-title"><span class="route-stop-number">'+n+'</span><strong>Parada '+n+'</strong></div><div class="route-stop-editor-tools"><button type="button" class="route-stop-move" data-stop-move="up" aria-label="Mover parada para cima" title="Mover para cima">↑</button><button type="button" class="route-stop-move" data-stop-move="down" aria-label="Mover parada para baixo" title="Mover para baixo">↓</button><button type="button" class="route-stop-remove" aria-label="Remover parada">Remover</button></div></div><div class="form-grid"><label>Bairro<select name="neighborhood"><option value="">Selecione o bairro</option>'+neighborhoods.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.name)+'</option>').join("")+'</select></label><label>Prioridade<select name="priority"><option value="normal">Normal</option><option value="high">Alta</option><option value="scheduled">Agendada</option></select></label></div><label>Endereço completo<input name="address" required maxlength="400" placeholder="Rua, número, complemento"></label><div class="form-grid"><label>Ponto de referência<input name="reference" maxlength="250" placeholder="Opcional"></label><label>Link de localização<input name="mapLink" type="url" placeholder="Link do Google Maps (opcional)"></label></div>';
 card.querySelector(".route-stop-remove").addEventListener("click",()=>{card.remove();refreshRoutePlanStopControls();});
 card.querySelector('[data-stop-move="up"]').addEventListener("click",()=>{const previous=card.previousElementSibling;if(previous)target.insertBefore(card,previous);refreshRoutePlanStopControls();});
 card.querySelector('[data-stop-move="down"]').addEventListener("click",()=>{const next=card.nextElementSibling;if(next)target.insertBefore(next,card);refreshRoutePlanStopControls();});
 card.querySelectorAll('input:not([type="url"])').forEach(input=>input.addEventListener("input",()=>{
  const start=input.selectionStart,end=input.selectionEnd,upper=input.value.toLocaleUpperCase("pt-BR");
  if(input.value!==upper){input.value=upper;try{input.setSelectionRange(start,end)}catch(_){}}
 }));
 card.addEventListener("input",refreshRoutePlanStopControls);
 card.addEventListener("change",refreshRoutePlanStopControls);
 target.append(card);
 refreshRoutePlanStopControls();
}
function previewRoutePlan(){
 const cards=[...$("routePlanStopsEditor").querySelectorAll(".route-stop-editor")];
 const addressFor=card=>{
  const address=card.querySelector('[name="address"]').value.trim();
  const neighborhood=card.querySelector('[name="neighborhood"]');
  const neighborhoodName=neighborhood.selectedOptions[0]?.textContent||"";
  return [address,neighborhood.value?neighborhoodName:"", "Santarém, Pará, Brasil"].filter(Boolean).join(", ");
 };
 const stops=cards.map(addressFor).filter((address,index)=>cards[index].querySelector('[name="address"]').value.trim());
 if(!stops.length){$("routePlanMessage").textContent="Adicione pelo menos um endereço antes de visualizar a rota.";return;}
 const origin=stops[0],destination=stops[stops.length-1],waypoints=stops.slice(1,-1);
 const params=new URLSearchParams({api:"1",origin,destination,travelmode:"driving"});
 if(waypoints.length)params.set("waypoints",waypoints.join("|"));
 window.open("https://www.google.com/maps/dir/?"+params.toString(),"_blank","noopener,noreferrer");
}
function driverAnalyticsDuration(ms){
 if(!Number.isFinite(ms)||ms<0)return "—";
 const total=Math.round(ms/60000),hours=Math.floor(total/60),minutes=total%60;
 return hours?hours+"h "+minutes+"min":minutes+" min";
}
function renderDriverAnalytics(){
 const summary=$("driverAnalyticsSummary"),table=$("driverAnalyticsTable");
 if(!summary||!table)return;
 const visibleDrivers=admin?drivers:drivers.filter(d=>d.profile_id===backend?.profile?.id);
 const driverRows=visibleDrivers.map(driver=>{
  const js=journeys.filter(j=>j.driver_id===driver.id);
  const ids=new Set(js.map(j=>j.id));
  const ds=deliveries.filter(d=>d.journey_id&&ids.has(d.journey_id));
  const done=ds.filter(d=>d.status==="completed").length;
  const failed=ds.filter(d=>d.status==="failed").length;
  const durations=js.map(j=>{
   const start=j.started_at_device||j.started_at_server;
   const end=j.finished_at_device||j.finished_at_server;
   if(!start||!end)return null;
   const ms=new Date(end)-new Date(start);
   return Number.isFinite(ms)&&ms>=0?ms:null;
  }).filter(v=>v!==null);
  const deliveryDurations=[];
  ds.forEach(d=>{
   const events=(d.delivery_events||[]).slice().sort((a,b)=>new Date(a.occurred_at_device||a.received_at_server||0)-new Date(b.occurred_at_device||b.received_at_server||0));
   const start=events.find(e=>["in_transit","started","departure","delivery_started"].includes(String(e.event_type||"").toLowerCase()));
   const end=events.find(e=>["completed","delivered"].includes(String(e.event_type||"").toLowerCase()));
   const startTime=start&&(start.occurred_at_device||start.received_at_server);
   const endTime=end&&(end.occurred_at_device||end.received_at_server);
   if(startTime&&endTime){const ms=new Date(endTime)-new Date(startTime);if(Number.isFinite(ms)&&ms>=0)deliveryDurations.push(ms);}
  });
  const km=js.reduce((sum,j)=>sum+(j.odometer_end!=null&&j.odometer_start!=null&&Number(j.odometer_start)>0&&Number(j.odometer_end)>=Number(j.odometer_start)?Number(j.odometer_end)-Number(j.odometer_start):0),0);
  return {driver,js,ds,done,failed,open:js.filter(j=>j.status==="open").length,finished:js.filter(j=>j.status==="finished").length,duration:durations.length?durations.reduce((a,b)=>a+b,0)/durations.length:null,deliveryDuration:deliveryDurations.length?deliveryDurations.reduce((a,b)=>a+b,0)/deliveryDurations.length:null,km};
 });
 const totalJourneys=driverRows.reduce((s,r)=>s+r.js.length,0);
 const totalDeliveries=driverRows.reduce((s,r)=>s+r.ds.length,0);
 const totalDone=driverRows.reduce((s,r)=>s+r.done,0);
 const totalOpen=driverRows.reduce((s,r)=>s+r.open,0);
 summary.innerHTML='<article class="metric"><span>Entregadores ativos</span><strong>'+driverRows.length+'</strong></article><article class="metric"><span>Jornadas registradas</span><strong>'+totalJourneys+'</strong></article><article class="metric"><span>Entregas registradas</span><strong>'+totalDeliveries+'</strong></article><article class="metric"><span>Entregas concluídas</span><strong>'+totalDone+'</strong></article><article class="metric"><span>Jornadas em andamento</span><strong>'+totalOpen+'</strong></article>';
 if(!driverRows.length){table.innerHTML='<p class="hint">Nenhum entregador ativo vinculado para exibir indicadores.</p>';return;}
 const rows=driverRows.sort((a,b)=>a.driver.full_name.localeCompare(b.driver.full_name,"pt-BR")).map(r=>{
  const rate=r.ds.length?Math.round(r.done/r.ds.length*100):0;
  return '<tr><td><strong>'+esc(r.driver.full_name)+'</strong><br><small>'+esc(r.driver.registration_no||"Sem matrícula")+'</small></td><td>'+r.js.length+'</td><td>'+r.open+'</td><td>'+r.ds.length+'</td><td>'+r.done+'</td><td>'+r.failed+'</td><td>'+rate+'%</td><td>'+esc(driverAnalyticsDuration(r.duration))+'</td><td>'+esc(driverAnalyticsDuration(r.deliveryDuration))+'</td><td>'+r.km.toLocaleString("pt-BR",{maximumFractionDigits:1})+' km</td></tr>';
 }).join("");
 table.innerHTML='<table><thead><tr><th>Entregador</th><th>Jornadas</th><th>Em andamento</th><th>Entregas</th><th>Concluídas</th><th>Não realizadas</th><th>Conclusão</th><th>Duração média da jornada</th><th>Tempo médio por entrega*</th><th>KM registrados</th></tr></thead><tbody>'+rows+'</tbody></table>';
}
$("refreshDriverAnalytics")?.addEventListener("click",()=>refresh());
function render(){
 renderRoutePlans();renderDeliveryCatalog();
 const pendingCount=deliveries.filter(d=>!d.journey_id&&d.status==="pending").length,navPending=$("navPendingCount");
 if(navPending){navPending.hidden=!pendingCount;navPending.textContent=pendingCount;navPending.setAttribute("aria-label",pendingCount+" pendentes")}
 renderDeliveries();renderDriverAnalytics();
 renderDriverExperience();
 renderFleetHistory();
 renderFleetCosts();
}
function journeyNeighborhoods(j){
 const names=deliveries.filter(d=>d.journey_id===j.id).map(d=>d.neighborhoods?.name).filter(Boolean);
 return [...new Set(names)].join(", ")||"—";
}
function journeyIncidents(j){
 const ds=deliveries.filter(d=>d.journey_id===j.id);
 const notes=[];
 if(j.notes)notes.push(String(j.notes));
 ds.forEach(d=>(d.delivery_events||[]).filter(e=>e.event_type==="incident"||e.event_type==="failed"||e.note).forEach(e=>{
  const label=d.order_no||"Entrega";
  const detail=e.note||statusLabel[e.event_type]||e.event_type;
  notes.push(label+": "+detail);
 }));
 return [...new Set(notes)].join(" | ")||"—";
}
/* Painel: indicadores do período, tabela paginada e linha do tempo sob demanda. */
const JOURNEYS_PER_PAGE=10;
let journeyPage=1;
const validJourneyKm=j=>j.odometer_end!=null&&j.odometer_start!=null&&j.odometer_start!==""&&Number(j.odometer_start)>0&&Number(j.odometer_end)>=Number(j.odometer_start)?Number(j.odometer_end)-Number(j.odometer_start):0;
const fmtShort=v=>{if(!v)return "—";const d=new Date(v);return d.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"})+" "+d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})};
function fleetPeriodLabel(period,anchor){
 const base=new Date((anchor||todayKeySP())+"T12:00:00");
 if(period==="day")return base.toLocaleDateString("pt-BR");
 if(period==="week"){const s=new Date(base);s.setDate(s.getDate()-((s.getDay()+6)%7));const e=new Date(s);e.setDate(e.getDate()+6);return "semana de "+s.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"})+" a "+e.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"})}
 if(period==="month")return base.toLocaleDateString("pt-BR",{month:"long",year:"numeric"});
 if(period==="year")return String(base.getFullYear());
 return "todo o período";
}
function todayKeySP(){return new Date().toLocaleDateString("en-CA",{timeZone:"America/Sao_Paulo"})}
function previousRange(period,from,to){
 if(!from)return null;
 const pf=new Date(from),pt=new Date(from);
 if(period==="day")pf.setDate(pf.getDate()-1);
 else if(period==="week")pf.setDate(pf.getDate()-7);
 else if(period==="month")pf.setMonth(pf.getMonth()-1);
 else if(period==="year")pf.setFullYear(pf.getFullYear()-1);
 else return null;
 return {from:pf,to:pt};
}
function renderFleetKpis(filtered,period,from,to){
 const box=$("fleetKpis");if(!box)return;
 const ids=new Set(filtered.map(j=>j.id));
 const ds=deliveries.filter(d=>ids.has(d.journey_id)),done=ds.filter(d=>d.status==="completed").length;
 const km=filtered.reduce((s,j)=>s+validJourneyKm(j),0);
 const withKm=filtered.filter(j=>validJourneyKm(j)>0).length;
 let compare="";
 const prev=previousRange(period,from,to);
 if(prev){
  const driver=$("fleetDriver")?.value||"all",vehicle=$("fleetVehicle")?.value||"all",status=$("fleetStatus")?.value||"all";
  const prevCount=journeys.filter(j=>{const d=j.started_at_server?new Date(j.started_at_server):null;return d&&d>=prev.from&&d<prev.to&&(driver==="all"||j.driver_id===driver)&&(vehicle==="all"||j.vehicle_id===vehicle)&&(status==="all"||j.status===status)}).length;
  const label=period==="month"?prev.from.toLocaleDateString("pt-BR",{month:"long"}):period==="year"?String(prev.from.getFullYear()):period==="week"?"semana anterior":"dia anterior";
  if(prevCount){const pct=Math.round((filtered.length-prevCount)/prevCount*100);compare='<span class="'+(pct>=0?"ad-up":"ad-down")+'">'+(pct>0?"+":"")+pct+'%</span> vs. '+esc(label)}
  else compare="Sem jornadas no período anterior";
 }
 const open=journeys.filter(j=>j.status==="open");
 const openText=open.length?open.slice(0,2).map(j=>esc((j.drivers?.full_name||"Entregador").split(" ")[0]+" · "+(j.vehicles?.code||"—"))).join("<br>")+(open.length>2?"<br>e mais "+(open.length-2):""):"Nenhuma jornada aberta";
 const n=v=>v.toLocaleString("pt-BR");
 box.innerHTML='<div class="ad-kpi"><span>Jornadas</span><b>'+n(filtered.length)+'</b><small>'+(compare||"&nbsp;")+'</small></div>'
  +'<div class="ad-kpi"><span>Entregas concluídas</span><b>'+n(done)+' de '+n(ds.length)+'</b><small>'+(ds.length?Math.round(done/ds.length*100)+"% de conclusão":"Sem entregas no período")+'</small></div>'
  +'<div class="ad-kpi"><span>Km rodados</span><b>'+km.toLocaleString("pt-BR",{maximumFractionDigits:1})+' km</b><small>'+(withKm?(km/withKm).toLocaleString("pt-BR",{maximumFractionDigits:1})+" km por jornada":"&nbsp;")+'</small></div>'
  +'<div class="ad-kpi"><span>Em andamento agora</span><b>'+open.length+'</b><small>'+openText+'</small></div>';
}
function journeySpan(j){
 if(!j.started_at_server)return "—";
 const s=new Date(j.started_at_server),day=s.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"}),t=d=>d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"});
 if(!j.finished_at_server)return day+' · '+t(s)+'<small class="ad-sub">sem horário de fim</small>';
 const e=new Date(j.finished_at_server),eDay=e.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"});
 return day+' · '+t(s)+'–'+(eDay!==day?eDay+' ':'')+t(e);
}
function renderJourneyTable(filtered){
 const target=$("journeyHistory"),pager=$("journeyHistoryPager");if(!target)return;
 if(!filtered.length){target.innerHTML='<p class="hint">Nenhuma jornada no período e nos filtros escolhidos.</p>';if(pager)pager.innerHTML="";return}
 const pages=Math.max(1,Math.ceil(filtered.length/JOURNEYS_PER_PAGE));journeyPage=Math.min(Math.max(1,journeyPage),pages);
 const slice=filtered.slice((journeyPage-1)*JOURNEYS_PER_PAGE,journeyPage*JOURNEYS_PER_PAGE);
 const badge={open:"ad-b-open",finished:"ad-b-done",cancelled:"ad-b-muted"};
 target.innerHTML='<table class="ad-table ad-journeys"><thead><tr><th scope="col">Jornada</th><th scope="col">Entregador</th><th scope="col">Bairro(s)</th><th scope="col">Veículo</th><th scope="col">Horário</th><th scope="col" class="n">Km</th><th scope="col" class="n">Entregas</th><th scope="col">Status</th><th scope="col">Ocorrências / observações</th></tr></thead><tbody>'+slice.map(j=>{
  const ds=deliveries.filter(d=>d.journey_id===j.id),done=ds.filter(d=>d.status==="completed").length,failed=ds.filter(d=>d.status==="failed").length;
  const km=j.odometer_end==null?"—":validJourneyKm(j).toLocaleString("pt-BR",{maximumFractionDigits:1});
  const code=j.order_number==null?"—":"#"+j.order_number;
  const vehicleExtra=[j.vehicles?.plate,j.vehicles?.make_model].filter(Boolean).join(" · ");
  const incidents=journeyIncidents(j);
  return '<tr><td><button type="button" class="ad-link" data-timeline="'+esc(j.id)+'" aria-label="Ver linha do tempo da jornada '+esc(code)+'">'+esc(code)+'</button></td><td>'+esc(j.drivers?.full_name||"—")+'<small class="ad-sub">'+esc(j.drivers?.registration_no||"Sem matrícula")+'</small></td><td class="ad-wrap">'+esc(journeyNeighborhoods(j))+'</td><td>'+esc(j.vehicles?.code||j.vehicles?.plate||"—")+(vehicleExtra?'<small class="ad-sub">'+esc(vehicleExtra)+'</small>':"")+'</td><td>'+journeySpan(j)+'</td><td class="n">'+km+'</td><td class="n">'+done+'/'+ds.length+(failed?'<small class="ad-sub ad-bad">'+failed+(failed===1?" não realizada":" não realizadas")+'</small>':"")+'</td><td><span class="ad-badge '+(badge[j.status]||"ad-b-muted")+'">'+esc(statusLabel[j.status]||j.status)+'</span>'+(j.journey_type==="store_use"?' <span class="ad-badge ad-b-muted">Uso da loja</span>':"")+'</td><td class="ad-wrap ad-notes">'+esc(incidents)+'</td></tr>';
 }).join("")+'</tbody></table>';
 if(pager){
  const start=(journeyPage-1)*JOURNEYS_PER_PAGE+1,end=Math.min(filtered.length,journeyPage*JOURNEYS_PER_PAGE);
  pager.innerHTML=pages>1?'<span>Mostrando '+start+'–'+end+' de '+filtered.length+'</span><span class="ad-pages"><button type="button" data-page="'+(journeyPage-1)+'"'+(journeyPage===1?" disabled":"")+' aria-label="Página anterior">‹</button><span class="ad-page-now">Página '+journeyPage+' de '+pages+'</span><button type="button" data-page="'+(journeyPage+1)+'"'+(journeyPage===pages?" disabled":"")+' aria-label="Próxima página">›</button></span>':'';
 }
}
$("journeyHistoryPager")?.addEventListener("click",e=>{const b=e.target.closest("[data-page]");if(!b||b.disabled)return;journeyPage=Number(b.dataset.page);renderFleetHistory();$("journeyHistoryTitle")?.scrollIntoView({block:"nearest"})});
$("journeyHistory")?.addEventListener("click",e=>{const b=e.target.closest("[data-timeline]");if(!b)return;openJourneyTimeline(b.dataset.timeline)});
function openJourneyTimeline(id){
 const panel=$("journeyTimelinePanel"),select=$("timelineJourney");if(!panel||!select)return;
 select.value=id;panel.hidden=false;loadJourneyTimeline();
 panel.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});
 $("journeyTimelineTitle")?.focus({preventScroll:true});
}
$("timelineJourney")?.addEventListener("change",loadJourneyTimeline);
$("closeTimeline")?.addEventListener("click",()=>{const panel=$("journeyTimelinePanel");if(panel)panel.hidden=true;$("journeyHistoryTitle")?.scrollIntoView({block:"nearest"})});
$("fleetPeriodButtons")?.addEventListener("click",e=>{const b=e.target.closest("[data-period]");if(!b)return;$("fleetPeriod").value=b.dataset.period;document.querySelectorAll("#fleetPeriodButtons [data-period]").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));journeyPage=1;renderFleetHistory()});
if($("fleetAnchorDate")&&!$("fleetAnchorDate").value)$("fleetAnchorDate").value=todayKeySP();
document.querySelectorAll(".ad-menu-list button").forEach(b=>b.addEventListener("click",()=>b.closest("details")?.removeAttribute("open")));
document.addEventListener("click",e=>{document.querySelectorAll("details.ad-menu[open]").forEach(d=>{if(!d.contains(e.target))d.removeAttribute("open")})});
document.addEventListener("keydown",e=>{if(e.key==="Escape")document.querySelectorAll("details.ad-menu[open]").forEach(d=>{d.removeAttribute("open");d.querySelector("summary")?.focus()})});
function getFleetFilter(){
 const period=$("fleetPeriod")?.value||"all", anchor=$("fleetAnchorDate")?.value||todayKeySP();
 const base=new Date(anchor+"T12:00:00");let from=null,to=null;
 if(period==="day"){from=new Date(base);to=new Date(base);to.setDate(to.getDate()+1)}
 if(period==="week"){from=new Date(base);const day=(from.getDay()+6)%7;from.setDate(from.getDate()-day);to=new Date(from);to.setDate(to.getDate()+7)}
 if(period==="month"){from=new Date(base.getFullYear(),base.getMonth(),1);to=new Date(base.getFullYear(),base.getMonth()+1,1)}
 if(period==="year"){from=new Date(base.getFullYear(),0,1);to=new Date(base.getFullYear()+1,0,1)}
 const driver=$("fleetDriver")?.value||"all",vehicle=$("fleetVehicle")?.value||"all",status=$("fleetStatus")?.value||"all";
 const filtered=journeys.filter(j=>{
  const d=j.started_at_server?new Date(j.started_at_server):null;
  return (!from||d&&d>=from&&d<to)&&(driver==="all"||j.driver_id===driver)&&(vehicle==="all"||j.vehicle_id===vehicle)&&(status==="all"||j.status===status);
 });
 return {filtered,period,anchor,from,to};
}
let fleetGeoHeatmapMap=null,fleetGeoHeatLayer=null,fleetGeoHeatRequest=0;
async function refreshFleetGeoHeatmap(filteredJourneys){
 const target=$("fleetGeoHeatmap"),status=$("fleetGeoHeatmapStatus");
 if(!target)return;
 const request=++fleetGeoHeatRequest;
 if(!window.L||typeof L.heatLayer!=="function"){
  target.innerHTML='<p class="hint">O mapa geográfico não carregou. Verifique a conexão e recarregue a página.</p>';
  if(status)status.textContent="Biblioteca de mapas indisponível.";
  return;
 }
 if(!fleetGeoHeatmapMap){
  fleetGeoHeatmapMap=L.map(target,{scrollWheelZoom:false}).setView([-2.443,-54.708],12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(fleetGeoHeatmapMap);
  fleetGeoHeatLayer=L.heatLayer([],{radius:25,blur:19,maxZoom:17,minOpacity:.28,gradient:{0.25:"#55bbd1",0.5:"#fcde52",0.75:"#f59b38",1:"#d83a3a"}}).addTo(fleetGeoHeatmapMap);
 }
 const ids=(filteredJourneys||[]).map(j=>j.id).filter(Boolean);
 if(!ids.length){
  fleetGeoHeatLayer.setLatLngs([]);
  if(status)status.textContent="Nenhuma jornada corresponde aos filtros atuais.";
  return;
 }
 if(status)status.textContent="Carregando posições GPS das jornadas filtradas…";
 try{
  const points=await backend.listJourneyLocationPointsForJourneys(ids);
  if(request!==fleetGeoHeatRequest)return;
  const valid=points.filter(p=>Number.isFinite(Number(p.latitude))&&Number.isFinite(Number(p.longitude))&&Math.abs(Number(p.latitude))<=90&&Math.abs(Number(p.longitude))<=180&&(!Number.isFinite(Number(p.accuracy_m))||Number(p.accuracy_m)<=100));
  const heat=valid.map(p=>[Number(p.latitude),Number(p.longitude),1]);
  fleetGeoHeatLayer.setLatLngs(heat);
  if(heat.length){
   const bounds=L.latLngBounds(heat.map(p=>[p[0],p[1]]));
   if(bounds.isValid())fleetGeoHeatmapMap.fitBounds(bounds.pad(.15),{maxZoom:15});
   if(status)status.textContent=heat.length+" posições GPS válidas em "+ids.length+" jornada(s). A intensidade mostra concentração dos trajetos registrados.";
  }else{
   fleetGeoHeatmapMap.setView([-2.443,-54.708],12);
   if(status)status.textContent="Ainda não há posições GPS válidas para as jornadas selecionadas. O mapa será preenchido quando os entregadores registrarem suas rotas.";
  }
  setTimeout(()=>fleetGeoHeatmapMap?.invalidateSize(),80);
 }catch(error){
  if(request!==fleetGeoHeatRequest)return;
  if(status)status.textContent="Não foi possível carregar o mapa de calor: "+(error?.message||"erro desconhecido");
 }
}
function renderFleetHistory(){
 renderUnassignedDeliveries();
 const driverSelect=$("fleetDriver"),vehicleSelect=$("fleetVehicle");
 if(driverSelect){const old=driverSelect.value;driverSelect.innerHTML='<option value="all">Todos os entregadores</option>'+drivers.map(d=>'<option value="'+esc(d.id)+'">'+esc(d.registration_no+" — "+d.full_name)+'</option>').join("");driverSelect.value=[...driverSelect.options].some(o=>o.value===old)?old:"all"}
 if(vehicleSelect){const old=vehicleSelect.value;vehicleSelect.innerHTML='<option value="all">Todos os veículos</option>'+vehicles.map(v=>'<option value="'+esc(v.id)+'">'+esc([v.code,v.plate,v.make_model].filter(Boolean).join(" — "))+'</option>').join("");vehicleSelect.value=[...vehicleSelect.options].some(o=>o.value===old)?old:"all"}
function renderUnassignedDeliveries(){
 const target=$("unassignedDeliveries");if(!target)return;
 const journeyIds=new Set(journeys.map(j=>j.id));
 const unassigned=deliveries.filter(d=>!d.journey_id||!journeyIds.has(d.journey_id)).sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0));
 const panel=$("unassignedPanel"),count=$("unassignedCount");
 if(panel)panel.hidden=!unassigned.length;
 if(count)count.textContent=unassigned.length?unassigned.length+(unassigned.length===1?" entrega":" entregas"):"";
 if(!unassigned.length){target.innerHTML='<p class="hint">Todas as entregas estão vinculadas a jornadas carregadas.</p>';return;}
 target.innerHTML='<table><thead><tr><th>Pedido</th><th>Endereço</th><th>Bairro</th><th>Status</th><th>Cadastro</th></tr></thead><tbody>'+unassigned.map(d=>'<tr><td><strong>'+esc(d.order_no||"—")+'</strong></td><td>'+esc(d.address||"—")+(d.reference?'<small style="display:block">'+esc(d.reference)+'</small>':"")+'</td><td>'+esc(d.neighborhoods?.name||"—")+'</td><td>'+esc(statusLabel[d.status]||d.status||"—")+'</td><td>'+fmtDate(d.created_at)+'</td></tr>').join("")+'</tbody></table>';
}
 const {filtered,period,anchor,from,to}=getFleetFilter();
 refreshFleetGeoHeatmap(filtered);
 renderFleetKpis(filtered,period,from,to);
 renderJourneyTable(filtered);
 const periodLabel=fleetPeriodLabel(period,anchor);
 if($("fleetFilterSummary")){
  const mismatch=journeysTotalFromSupabase!=null&&journeys.length!==journeysTotalFromSupabase||deliveriesTotalFromSupabase!=null&&deliveries.length!==deliveriesTotalFromSupabase;
  $("fleetFilterSummary").textContent=filtered.length.toLocaleString("pt-BR")+(filtered.length===1?" jornada":" jornadas")+" · "+periodLabel+(filtered.length?" · clique no número para ver a linha do tempo":"")+(mismatch?" · Atenção: a quantidade carregada ("+journeys.length+" jornadas, "+deliveries.length+" entregas) não confere com o total do banco. Atualize a página.":"");
  const linked=deliveries.filter(d=>d.journey_id&&journeys.some(j=>j.id===d.journey_id)).length;
  $("fleetFilterSummary").title="No banco: "+(journeysTotalFromSupabase??journeys.length)+" jornadas e "+(deliveriesTotalFromSupabase??deliveries.length)+" entregas ("+linked+" vinculadas a jornadas; "+(deliveries.length-linked)+" fora de jornadas).";
  const bank=$("fleetBankSummary");if(bank)bank.textContent=$("fleetFilterSummary").title;
  $("fleetFilterSummary").classList.toggle("warning",mismatch);
 }
 // Bairros: considera os pedidos do período, inclusive os ainda sem jornada (data do pedido).
 const journeyById=new Map(journeys.map(j=>[j.id,j]));
 const selectedDriver=$("fleetDriver")?.value||"all";
 const selectedVehicle=$("fleetVehicle")?.value||"all";
 const selectedJourneyStatus=$("fleetStatus")?.value||"all";
 const regionalDeliveries=deliveries.filter(d=>{
  const createdAt=d.created_at?new Date(d.created_at):null;
  const inPeriod=!from||(createdAt&&createdAt>=from&&createdAt<to);
  const journey=d.journey_id?journeyById.get(d.journey_id):null;
  const matchesDriver=selectedDriver==="all"||journey?.driver_id===selectedDriver;
  const matchesVehicle=selectedVehicle==="all"||journey?.vehicle_id===selectedVehicle;
  const matchesJourneyStatus=selectedJourneyStatus==="all"||journey?.status===selectedJourneyStatus;
  return Boolean(inPeriod&&matchesDriver&&matchesVehicle&&matchesJourneyStatus);
 });
 const regions=new Map();
 regionalDeliveries.forEach(d=>{
  const region=String(d.neighborhoods?.name||"Sem bairro").trim()||"Sem bairro";
  if(!regions.has(region))regions.set(region,{name:region,total:0,completed:0,failed:0,pending:0,journeys:new Set(),addresses:new Set()});
  const item=regions.get(region);item.total++;
  if(d.status==="completed")item.completed++;else if(d.status==="failed")item.failed++;else item.pending++;
  if(d.journey_id)item.journeys.add(d.journey_id);
  if(d.address)item.addresses.add(String(d.address).trim());
 });
 const rankedRegions=[...regions.values()].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,"pt-BR"));
 const maxRegion=Math.max(1,...rankedRegions.map(r=>r.total));
 const completedCount=regionalDeliveries.filter(d=>d.status==="completed").length;
 const failedRegions=rankedRegions.filter(r=>r.failed).map(r=>r.name);
 const heatSummary=$("fleetHeatSummary"),heatmap=$("fleetHeatmap");
 const rate=regionalDeliveries.length?Math.round(completedCount/regionalDeliveries.length*100):0;
 if(heatSummary)heatSummary.textContent=rankedRegions.length?rankedRegions.length+(rankedRegions.length===1?" bairro atendido":" bairros atendidos")+" · "+rate+"% de conclusão"+(failedRegions.length?" · não realizadas em "+failedRegions.slice(0,3).join(", ")+(failedRegions.length>3?" e outros":""):""):"";
 const failedCount=regionalDeliveries.filter(d=>d.status==="failed").length;
 const heatStats=$("fleetHeatStats");
 if(heatStats)heatStats.innerHTML='<div><dt>Entregas no filtro</dt><dd>'+regionalDeliveries.length.toLocaleString("pt-BR")+'</dd></div><div><dt>Regiões atendidas</dt><dd>'+rankedRegions.length+'</dd></div><div><dt>Taxa concluída</dt><dd>'+rate+'%</dd></div><div><dt>Não realizadas</dt><dd>'+failedCount+'</dd></div>';
 const heatTable=$("fleetHeatTable");
 if(heatTable)heatTable.innerHTML=rankedRegions.length?'<table class="ad-table"><caption class="sv-visually-hidden">Detalhe por bairro</caption><thead><tr><th scope="col">Bairro</th><th scope="col" class="n">Solicitadas</th><th scope="col" class="n">Realizadas</th><th scope="col" class="n">Não realizadas</th><th scope="col" class="n">Pendentes</th><th scope="col" class="n">Jornadas</th><th scope="col" class="n">Endereços</th><th scope="col" class="n">Conclusão</th></tr></thead><tbody>'+rankedRegions.map(r=>'<tr><td>'+esc(r.name)+'</td><td class="n">'+r.total+'</td><td class="n">'+r.completed+'</td><td class="n">'+(r.failed?'<span class="ad-bad">'+r.failed+'</span>':0)+'</td><td class="n">'+r.pending+'</td><td class="n">'+r.journeys.size+'</td><td class="n">'+r.addresses.size+'</td><td class="n">'+(r.total?Math.round(r.completed/r.total*100):0)+'%</td></tr>').join("")+'</tbody></table>':"";
 if(heatmap){
  if(!rankedRegions.length)heatmap.innerHTML='<p class="hint">Nenhuma entrega no período e nos filtros escolhidos.</p>';
  else{
   const top=rankedRegions[0];
   heatmap.setAttribute("role","img");
   heatmap.setAttribute("aria-label","Entregas por bairro, "+periodLabel+": "+rankedRegions.length+" bairros, "+regionalDeliveries.length+" entregas, "+rate+"% concluídas. Mais pedidos em "+top.name+" ("+top.completed+" de "+top.total+").");
   heatmap.innerHTML=rankedRegions.map(r=>'<div class="ad-region ad-heat-'+Math.max(1,Math.ceil(r.total/maxRegion*5))+'"><span class="ad-region-name" title="'+esc(r.name)+'">'+esc(r.name)+'</span><span class="ad-region-bar" aria-hidden="true"><i class="ad-bar-req" style="width:'+(r.total/maxRegion*100).toFixed(1)+'%"></i><i class="ad-bar-done" style="width:'+(r.completed/maxRegion*100).toFixed(1)+'%"></i></span><span class="ad-region-n">'+r.completed+'/'+r.total+'</span></div>').join("");
  }
 }
}
function formatExportDateTime(value){
 if(!value)return "";
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return String(value);
 return new Intl.DateTimeFormat("pt-BR",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(date).replace(",", "");
}
function formatFleetExportRows(rows){
 return rows.map(row=>row.map((value,index)=>(index===8||index===9)?formatExportDateTime(value):value));
}
function fleetExportRows(){
 const {filtered}=getFleetFilter();
 const headers=["Código da jornada","Status","Código entregador","Nome entregador","Bairros","Código veículo","Placa","Modelo","Início","Fim","Odômetro inicial (km)","Odômetro final (km)","KM rodados","Ocorrências/observações","Entregas","Concluídas","Não realizadas","Pendentes"];
 const rows=filtered.map(j=>{
  const ds=deliveries.filter(d=>d.journey_id===j.id),done=ds.filter(d=>d.status==="completed").length,failed=ds.filter(d=>d.status==="failed").length;
  const km=j.odometer_end==null?"":Number(j.odometer_end)-Number(j.odometer_start);
  return ["JOR-"+String(j.order_number??"").padStart(6,"0"),statusLabel[j.status]||j.status,j.drivers?.registration_no||"",j.drivers?.full_name||"",journeyNeighborhoods(j),j.vehicles?.code||"",j.vehicles?.plate||"",j.vehicles?.make_model||"",j.started_at_server||"",j.finished_at_server||"",j.odometer_start??"",j.odometer_end??"",km,journeyIncidents(j),ds.length,done,failed,ds.length-done-failed];
 });
 return {headers,rows};
}
function downloadFleetCsv(){
 const {headers,rows}=fleetExportRows(),csv=[headers,...formatFleetExportRows(rows)].map(row=>row.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(";")).join("\r\n");
 downloadFleetFile("\uFEFF"+csv,"csv","text/csv;charset=utf-8;");
}
function downloadFleetXls(){
 const {headers,rows}=fleetExportRows(),exportRows=formatFleetExportRows(rows),html='<html><head><meta charset="utf-8"></head><body><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join("")+'</tr></thead><tbody>'+exportRows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join("")+'</tr>').join("")+'</tbody></table></body></html>';
 downloadFleetFile(html,"xls","application/vnd.ms-excel;charset=utf-8;");
}
function downloadFleetFile(content,ext,type){
 const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download="historico-frota-yup-"+new Date().toISOString().slice(0,10)+"."+ext;
 document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function printFleetPdf(){
 const {headers,rows}=fleetExportRows(),title="Histórico de jornadas — YUP Entregas";
 const pdfHeaders=headers.slice(),durationIndex=10;
 pdfHeaders.splice(durationIndex,0,"Duração da jornada");
 const formatDuration=(start,end)=>{
  if(!start)return "—";
  const from=new Date(start).getTime(),to=end?new Date(end).getTime():NaN;
  if(!Number.isFinite(from))return "—";
  if(!Number.isFinite(to))return "Em andamento";
  const minutes=Math.max(0,Math.floor((to-from)/60000)),hours=Math.floor(minutes/60),mins=minutes%60;
  return hours+"h "+String(mins).padStart(2,"0")+"min";
 };
 const pdfRows=formatFleetExportRows(rows.map(row=>{const copy=row.slice();copy.splice(durationIndex,0,formatDuration(row[8],row[9]));return copy}));
 const signatureDrivers=[...new Set(rows.map(row=>String(row[3]||"").trim()).filter(name=>name&&name!=="—"))];
 const signatureMarkup=signatureDrivers.map(name=>'<div class="report-signature-box"><p class="report-signature-caption">Entregador</p><div class="report-signature-name">' + esc(name) + '</div><div class="report-signature-line">Assinatura</div></div>').join("");
 const page=window.open("","_blank");
 if(!page){notify("Permita a abertura da janela para gerar o PDF.");return}
 const logo=location.origin+"/yup-brand.svg",generated=new Date().toLocaleString("pt-BR");
 page.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>'+title+'</title><style>*{box-sizing:border-box}body{font:10px Arial,sans-serif;color:#24352d;padding:18px;margin:0}.report-head{display:flex;align-items:center;gap:16px;border-bottom:3px solid #fcde52;padding:0 0 14px;margin-bottom:16px}.report-logo{width:66px;height:66px;object-fit:contain;border-radius:10px}.brand-name{font-size:10px;font-weight:800;letter-spacing:2px;color:#61746a;margin:0 0 5px}.report-head h1{font-size:21px;line-height:1.15;margin:0;color:#225640}.report-meta{display:flex;justify-content:space-between;gap:12px;margin:0 0 14px;color:#58665f;font-size:10px}.report-meta strong{color:#225640}table{width:100%;border-collapse:collapse;table-layout:auto}thead{display:table-header-group}tr{break-inside:avoid}th,td{border:1px solid #d6dfd9;padding:5px 6px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#225640;color:#fff;font-size:9px}tbody tr:nth-child(even){background:#f4f7f5}.report-foot{border-top:1px solid #d6dfd9;margin-top:14px;padding-top:8px;color:#748078;font-size:9px}.report-signatures{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:stretch;gap:12px;margin:24px 0 0;break-inside:avoid;page-break-inside:avoid;width:100%;max-width:100%}.report-signature-box{flex:0 1 220px;min-width:180px;min-height:86px;border:1px solid #9aa9a0;border-radius:3px;padding:10px;display:flex;flex-direction:column;justify-content:flex-end;break-inside:avoid;page-break-inside:avoid}.report-signature-name{font-size:10px;font-weight:700;text-align:center;color:#24352d;overflow-wrap:anywhere;margin:4px 0}.report-signature-line{border-top:1px solid #53645a;padding-top:6px;margin-top:18px;text-align:center;font-size:9px;color:#34483d;line-height:1.25}.report-signature-caption{font-size:9px;color:#748078;text-align:center;margin:0 0 2px}@media print{@page{size:landscape;margin:9mm}body{padding:0}.report-head{break-inside:avoid}.report-signatures{break-inside:avoid;page-break-inside:avoid}}</style></head><body><header class="report-head"><img class="report-logo" src="'+logo+'" alt="Logo YUP Pet Store"><div><p class="brand-name">YUP PET STORE · ENTREGAS</p><h1>'+title+'</h1></div></header><p class="report-meta"><span>Gerado em '+esc(generated)+'</span><strong>'+pdfRows.length+' jornada(s) no relatório</strong></p><table><thead><tr>'+pdfHeaders.map(h=>'<th>'+esc(h)+'</th>').join("")+'</tr></thead><tbody>'+pdfRows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join("")+'</tr>').join("")+'</tbody></table><footer class="report-foot">Relatório operacional YUP Entregas · Duração calculada entre o início e o encerramento de cada jornada.</footer><section class="report-signatures" aria-label="Assinaturas dos entregadores">' + signatureMarkup + '</section><script>window.onload=()=>{const logo=document.querySelector(".report-logo");if(logo)logo.onload=()=>window.print();setTimeout(()=>window.print(),500)}<\/script></body></html>');
 page.document.close();
}
["fleetPeriod","fleetAnchorDate","fleetDriver","fleetVehicle","fleetStatus"].forEach(id=>$(id)?.addEventListener("change",renderFleetHistory));
$("exportJourneyReport")?.addEventListener("click",downloadFleetCsv);
$("exportJourneyXls")?.addEventListener("click",downloadFleetXls);
$("exportJourneyPdf")?.addEventListener("click",printFleetPdf);
function table(items,cols,transform=x=>x){if(!items.length)return '<p class="hint">Nenhum registro ainda.</p>';return '<table><thead><tr>'+cols.map(c=>'<th>'+c[1]+'</th>').join("")+'</tr></thead><tbody>'+items.slice().reverse().map(raw=>{const x=transform(raw);return '<tr>'+cols.map(c=>'<td>'+esc(x[c[0]]??"—")+'</td>').join("")+'</tr>'}).join("")+'</tbody></table>'}
/* Custos da frota: abastecimentos (fuel_entries) e manutenções (maintenance_entries) no Supabase. */
let fleetFuel=[],fleetMaint=[],fleetCostsLoaded=false,fleetCostsLoading=null;
const nowLocalInput=()=>{const d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,16)};
const costMonthOf=v=>{if(!v)return "";const d=new Date(v);return isNaN(d)?String(v).slice(0,7):d.toLocaleDateString("en-CA",{timeZone:"America/Sao_Paulo"}).slice(0,7)};
const costMonthLabel=key=>new Date(key+"-01T12:00:00").toLocaleDateString("pt-BR",{month:"long",year:"numeric"});
const vehicleLabel=id=>{const v=vehicles.find(x=>x.id===id);return v?(v.code||v.plate||"—"):"—"};
function confirmDialog({title,message,confirmLabel="Excluir"}){
 return new Promise(resolve=>{
  const back=document.createElement("div");back.className="delivery-delete-backdrop";
  back.innerHTML='<section class="delivery-delete-modal" role="alertdialog" aria-modal="true" aria-labelledby="cdTitle" aria-describedby="cdMsg"><h2 id="cdTitle"></h2><p id="cdMsg"></p><div class="delivery-delete-actions"><button type="button" class="button secondary" data-delete-cancel>Cancelar</button><button type="button" class="button danger" data-delete-confirm></button></div></section>';
  back.querySelector("#cdTitle").textContent=title;back.querySelector("#cdMsg").textContent=message;back.querySelector("[data-delete-confirm]").textContent=confirmLabel;
  const origin=document.activeElement,cancel=back.querySelector("[data-delete-cancel]"),ok=back.querySelector("[data-delete-confirm]");
  const close=v=>{document.removeEventListener("keydown",key);back.remove();origin?.focus?.();resolve(v)};
  const key=e=>{if(e.key==="Escape"){e.preventDefault();close(false)}if(e.key==="Tab"){if(e.shiftKey&&document.activeElement===cancel){e.preventDefault();ok.focus()}else if(!e.shiftKey&&document.activeElement===ok){e.preventDefault();cancel.focus()}}};
  cancel.onclick=()=>close(false);ok.onclick=()=>close(true);back.addEventListener("click",e=>{if(e.target===back)close(false)});
  document.addEventListener("keydown",key);document.body.append(back);cancel.focus();
 });
}
function costsStatus(text,kind="warning"){const el=$("fleetCostsStatus");if(!el)return;el.hidden=!text;el.className="ad-alert"+(kind==="error"?" ad-alert-error":"");el.textContent=text||""}
async function loadFleetCosts(){
 const client=backend?.client;if(!client)return;
 if(fleetCostsLoading)return fleetCostsLoading;
 fleetCostsLoading=(async()=>{
  try{
   const [f,m]=await Promise.all([
    client.from("fuel_entries").select("id,vehicle_id,journey_id,odometer,liters,total_cost,station_note,occurred_at_device,received_at_server,created_by").order("occurred_at_device",{ascending:false,nullsFirst:false}).limit(5000),
    client.from("maintenance_entries").select("id,vehicle_id,service_type,description,odometer,total_cost,provider,serviced_on,next_due_odometer,next_due_on,created_at,created_by").order("serviced_on",{ascending:false}).limit(5000)
   ]);
   if(f.error)throw f.error;if(m.error)throw m.error;
   fleetFuel=f.data||[];fleetMaint=m.data||[];fleetCostsLoaded=true;costsStatus("");
  }catch(err){console.error("YUP-ENTREGAS: custos da frota",err);costsStatus("Não foi possível carregar os custos do banco: "+(err.message||err)+". Atualize a página; se continuar, confira as permissões no Supabase.","error")}
  finally{fleetCostsLoading=null;renderFleetCosts()}
 })();
 return fleetCostsLoading;
}
function fuelWithConsumption(){
 const byVehicle=new Map();
 [...fleetFuel].sort((a,b)=>new Date(a.occurred_at_device||a.received_at_server)-new Date(b.occurred_at_device||b.received_at_server)).forEach(x=>{if(!byVehicle.has(x.vehicle_id))byVehicle.set(x.vehicle_id,[]);byVehicle.get(x.vehicle_id).push(x)});
 const out=new Map();
 byVehicle.forEach(list=>list.forEach((x,i)=>{const prev=list[i-1];const km=prev?Number(x.odometer)-Number(prev.odometer):null;out.set(x.id,{km:km!=null&&km>0?km:null,kml:km!=null&&km>0&&Number(x.liters)>0?km/Number(x.liters):null})}));
 return out;
}
function renderFleetCosts(){
 if(!$("view-combustivel"))return;
 const active=vehicles.filter(v=>v.active!==false);
 const opts='<option value="">Selecione o veículo</option>'+active.map(v=>'<option value="'+esc(v.id)+'">'+esc([v.code,v.plate].filter(Boolean).join(" · "))+'</option>').join("");
 ["fuelVehicle","maintVehicle"].forEach(id=>{const el=$(id);if(!el)return;const old=el.value;if(el.dataset.filled!==String(active.length)){el.innerHTML=opts;el.dataset.filled=String(active.length)}el.value=old});
 const vSel=$("costsVehicle");if(vSel){const old=vSel.value;vSel.innerHTML='<option value="all">Todos os veículos</option>'+active.map(v=>'<option value="'+esc(v.id)+'">'+esc(v.code||v.plate)+'</option>').join("");vSel.value=[...vSel.options].some(o=>o.value===old)?old:"all"}
 const mSel=$("costsMonth");
 if(mSel){const thisMonth=todayKeySP().slice(0,7);const months=[...new Set([thisMonth,...fleetFuel.map(x=>costMonthOf(x.occurred_at_device||x.received_at_server)),...fleetMaint.map(x=>String(x.serviced_on).slice(0,7))].filter(Boolean))].sort().reverse();const old=mSel.value;mSel.innerHTML=months.map(m=>'<option value="'+m+'">'+esc(costMonthLabel(m))+'</option>').join("")+'<option value="all">Todo o período</option>';mSel.value=old&&[...mSel.options].some(o=>o.value===old)?old:thisMonth}
 const month=mSel?.value||"all",veh=vSel?.value||"all";
 const inFilter=(m,v)=>(month==="all"||m===month)&&(veh==="all"||v===veh);
 const fuel=fleetFuel.filter(x=>inFilter(costMonthOf(x.occurred_at_device||x.received_at_server),x.vehicle_id)).sort((a,b)=>new Date(b.occurred_at_device||b.received_at_server)-new Date(a.occurred_at_device||a.received_at_server));
 const maint=fleetMaint.filter(x=>inFilter(String(x.serviced_on).slice(0,7),x.vehicle_id)).sort((a,b)=>String(b.serviced_on).localeCompare(String(a.serviced_on)));
 const cons=fuelWithConsumption();
 const liters=fuel.reduce((s,x)=>s+Number(x.liters||0),0),fuelCost=fuel.reduce((s,x)=>s+Number(x.total_cost||0),0),maintCost=maint.reduce((s,x)=>s+Number(x.total_cost||0),0);
 const pairs=fuel.map(x=>cons.get(x.id)).filter(c=>c&&c.km),pairKm=pairs.reduce((s,c)=>s+c.km,0),pairL=fuel.filter(x=>cons.get(x.id)?.km).reduce((s,x)=>s+Number(x.liters||0),0);
 const kmJourneys=journeys.filter(j=>j.status==="finished"&&inFilter(costMonthOf(j.finished_at_server||j.started_at_server),j.vehicle_id)).reduce((s,j)=>s+validJourneyKm(j),0);
 const n=v=>v.toLocaleString("pt-BR",{maximumFractionDigits:2});
 const k=$("fleetCostKpis");
 if(k)k.innerHTML='<div class="ad-kpi"><span>Combustível</span><b>'+money(fuelCost)+'</b><small>'+n(liters)+' L em '+fuel.length+(fuel.length===1?" abastecimento":" abastecimentos")+'</small></div>'
  +'<div class="ad-kpi"><span>Preço médio do litro</span><b>'+(liters?money(fuelCost/liters):"—")+'</b><small>&nbsp;</small></div>'
  +'<div class="ad-kpi"><span>Manutenção</span><b>'+money(maintCost)+'</b><small>'+maint.length+(maint.length===1?" serviço":" serviços")+'</small></div>'
  +'<div class="ad-kpi"><span>Custo total da frota</span><b>'+money(fuelCost+maintCost)+'</b><small>'+(kmJourneys?money((fuelCost+maintCost)/kmJourneys)+" por km rodado ("+n(kmJourneys)+" km)":"Sem km de jornadas no filtro")+'</small></div>'
  +'<div class="ad-kpi"><span>Consumo médio real</span><b>'+(pairL?n(pairKm/pairL)+" km/L":"—")+'</b><small>'+(pairL?"Entre abastecimentos seguidos do mesmo veículo":"Precisa de 2 abastecimentos do mesmo veículo")+'</small></div>';
 const caption=(month==="all"?"todo o período":costMonthLabel(month))+(veh==="all"?"":" · "+vehicleLabel(veh));
 if($("fuelHistoryCount"))$("fuelHistoryCount").textContent=fuel.length+(fuel.length===1?" abastecimento":" abastecimentos")+" · "+caption;
 if($("maintHistoryCount"))$("maintHistoryCount").textContent=maint.length+(maint.length===1?" manutenção":" manutenções")+" · "+caption;
 const del=(kind,id)=>admin?'<button type="button" class="ad-link ad-link-danger" data-cost-delete="'+kind+'" data-id="'+esc(id)+'">Excluir</button>':"";
 if($("fuelHistory"))$("fuelHistory").innerHTML=!fleetCostsLoaded?'<p class="hint">Carregando…</p>':fuel.length?'<table class="ad-table"><thead><tr><th scope="col">Data</th><th scope="col">Veículo</th><th scope="col" class="n">Odômetro</th><th scope="col" class="n">Litros</th><th scope="col" class="n">Valor</th><th scope="col" class="n">R$/L</th><th scope="col" class="n">Km desde o anterior</th><th scope="col" class="n">Consumo</th><th scope="col">Posto / observação</th><th scope="col"><span class="sv-visually-hidden">Ações</span></th></tr></thead><tbody>'+fuel.map(x=>{const c=cons.get(x.id)||{};return '<tr><td>'+fmtDate(x.occurred_at_device||x.received_at_server)+'</td><td>'+esc(vehicleLabel(x.vehicle_id))+'</td><td class="n">'+n(Number(x.odometer))+'</td><td class="n">'+n(Number(x.liters))+'</td><td class="n">'+money(x.total_cost)+'</td><td class="n">'+(Number(x.liters)>0?money(Number(x.total_cost)/Number(x.liters)):"—")+'</td><td class="n">'+(c.km!=null?n(c.km):"—")+'</td><td class="n">'+(c.kml!=null?n(c.kml)+" km/L":"—")+'</td><td class="ad-wrap">'+esc(x.station_note||"—")+'</td><td>'+del("fuel",x.id)+'</td></tr>'}).join("")+'</tbody></table>':'<p class="hint">Nenhum abastecimento neste filtro. Use o formulário acima para lançar o primeiro.</p>';
 if($("maintenanceHistory"))$("maintenanceHistory").innerHTML=!fleetCostsLoaded?'<p class="hint">Carregando…</p>':maint.length?'<table class="ad-table"><thead><tr><th scope="col">Data</th><th scope="col">Veículo</th><th scope="col">Serviço</th><th scope="col" class="n">Odômetro</th><th scope="col" class="n">Valor</th><th scope="col">Oficina</th><th scope="col">Descrição</th><th scope="col">Próxima troca</th><th scope="col"><span class="sv-visually-hidden">Ações</span></th></tr></thead><tbody>'+maint.map(x=>'<tr><td>'+new Date(x.serviced_on+"T12:00:00").toLocaleDateString("pt-BR")+'</td><td>'+esc(vehicleLabel(x.vehicle_id))+'</td><td>'+esc(x.service_type)+'</td><td class="n">'+(x.odometer!=null?n(Number(x.odometer)):"—")+'</td><td class="n">'+money(x.total_cost)+'</td><td>'+esc(x.provider||"—")+'</td><td class="ad-wrap">'+esc(x.description||"—")+'</td><td>'+([x.next_due_odometer!=null?n(Number(x.next_due_odometer))+" km":"",x.next_due_on?new Date(x.next_due_on+"T12:00:00").toLocaleDateString("pt-BR"):""].filter(Boolean).join(" ou ")||"—")+'</td><td>'+del("maint",x.id)+'</td></tr>').join("")+'</tbody></table>':'<p class="hint">Nenhuma manutenção neste filtro.</p>';
 renderLocalCostsMigration();
}
function renderLocalCostsMigration(){
 const box=$("localCostsMigration");if(!box)return;
 const nf=(local.fuel||[]).length,nm=(local.maintenance||[]).length;
 box.hidden=!(admin&&(nf||nm));
 if(!box.hidden)box.innerHTML='<svg class="ad-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/></svg><span>Este navegador tem <b>'+nf+(nf===1?" abastecimento":" abastecimentos")+'</b> e <b>'+nm+(nm===1?" manutenção":" manutenções")+'</b> lançados antes, que ainda não estão no banco. <button type="button" class="ad-link" id="migrateLocalCosts">Enviar para o banco</button></span>';
}
function matchVehicle(text){const t=String(text||"").trim().toLowerCase().replace(/[\s-]/g,"");if(!t)return null;return vehicles.find(v=>[v.code,v.plate].filter(Boolean).some(c=>{const cc=String(c).toLowerCase().replace(/[\s-]/g,"");return cc===t||cc.includes(t)||t.includes(cc)}))||null}
document.addEventListener("click",async e=>{
 if(e.target.closest("#migrateLocalCosts")){
  const btn=e.target.closest("#migrateLocalCosts");btn.disabled=true;btn.textContent="Enviando…";
  const client=backend.client,skipped=[];let sent=0;
  const keepFuel=[],keepMaint=[];
  for(const x of local.fuel||[]){const v=matchVehicle(x.vehicle);if(!v||!(Number(x.odo)>0)||!(Number(x.liters)>0)){skipped.push("abastecimento de "+(x.vehicle||"veículo sem nome"));keepFuel.push(x);continue}
   const {error}=await client.from("fuel_entries").insert({vehicle_id:v.id,odometer:Number(x.odo),liters:Number(x.liters),total_cost:Number(x.cost||0),station_note:x.note||null,occurred_at_device:x.date?new Date(x.date).toISOString():null,created_by:backend.profile?.id});
   if(error){skipped.push("abastecimento de "+x.vehicle+" ("+error.message+")");keepFuel.push(x)}else sent++}
  for(const x of local.maintenance||[]){const v=matchVehicle(x.vehicle);if(!v){skipped.push("manutenção de "+(x.vehicle||"veículo sem nome"));keepMaint.push(x);continue}
   const {error}=await client.from("maintenance_entries").insert({vehicle_id:v.id,service_type:x.type||"Outro",description:x.description||null,odometer:Number(x.odo)>0?Number(x.odo):null,total_cost:Number(x.cost||0),serviced_on:x.date||todayKeySP(),created_by:backend.profile?.id});
   if(error){skipped.push("manutenção de "+x.vehicle+" ("+error.message+")");keepMaint.push(x)}else sent++}
  local={fuel:keepFuel,maintenance:keepMaint};try{localStorage.setItem(localKey,JSON.stringify(local))}catch{}
  notify(sent+" registro(s) enviados ao banco."+(skipped.length?" Ficaram no navegador: "+skipped.join("; ")+". Confira o nome do veículo.":""));
  await loadFleetCosts();return;
 }
 const delBtn=e.target.closest("[data-cost-delete]");if(!delBtn)return;
 const kind=delBtn.dataset.costDelete,id=delBtn.dataset.id;
 const item=(kind==="fuel"?fleetFuel:fleetMaint).find(x=>x.id===id);if(!item)return;
 const what=kind==="fuel"?"o abastecimento de "+vehicleLabel(item.vehicle_id)+" ("+money(item.total_cost)+")":"a manutenção \""+item.service_type+"\" de "+vehicleLabel(item.vehicle_id)+" ("+money(item.total_cost)+")";
 if(!await confirmDialog({title:"Excluir registro?",message:"Você vai excluir "+what+". Esta ação não pode ser desfeita."}))return;
 delBtn.disabled=true;
 const {data,error}=await backend.client.from(kind==="fuel"?"fuel_entries":"maintenance_entries").delete().eq("id",id).select("id");
 if(error||!data?.length){notify("Não foi possível excluir: "+(error?.message||"sem permissão para excluir este registro."));delBtn.disabled=false;return}
 notify("Registro excluído.");await loadFleetCosts();
});
document.querySelectorAll("[data-cost-tab]").forEach(b=>b.addEventListener("click",()=>{document.querySelectorAll("[data-cost-tab]").forEach(x=>{x.classList.toggle("active",x===b);x.setAttribute("aria-selected",String(x===b))});document.querySelectorAll("[data-cost-panel]").forEach(p=>p.hidden=p.dataset.costPanel!==b.dataset.costTab)}));
["costsMonth","costsVehicle"].forEach(id=>$(id)?.addEventListener("change",renderFleetCosts));
$("refreshFleetCosts")?.addEventListener("click",loadFleetCosts);
document.querySelector('[data-view="combustivel"]')?.addEventListener("click",()=>{if(!fleetCostsLoaded)loadFleetCosts()});
if($("fuelDate"))$("fuelDate").value=nowLocalInput();
if($("maintDate"))$("maintDate").value=todayKeySP();
$("fuelVehicle")?.addEventListener("change",async()=>{
 const id=$("fuelVehicle").value,hint=$("fuelOdoHint");if(!hint)return;hint.textContent="";if(!id)return;
 const lastFuel=fleetFuel.filter(x=>x.vehicle_id===id).sort((a,b)=>Number(b.odometer)-Number(a.odometer))[0];
 let lastJourney=null;try{lastJourney=await backend.getLatestVehicleOdometer(id)}catch{}
 const ref=Math.max(Number(lastFuel?.odometer||0),Number(lastJourney?.value||0));
 if(ref>0){hint.textContent="Último odômetro registrado: "+ref.toLocaleString("pt-BR")+" km";if(!$("fuelOdo").value)$("fuelOdo").value=ref}
});
const updatePricePerLiter=()=>{const l=Number($("fuelLiters")?.value),c=Number($("fuelCost")?.value),el=$("fuelPricePerLiter");if(el)el.textContent=l>0&&c>0?"Preço por litro: "+money(c/l):""};
["fuelLiters","fuelCost"].forEach(id=>$(id)?.addEventListener("input",updatePricePerLiter));
function formMsg(id,text,kind){const el=$(id);if(!el)return;el.textContent=text;el.className="ad-form-msg"+(kind?" "+kind:"")}
$("fuelForm")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget;
 const vehicleId=$("fuelVehicle").value,when=$("fuelDate").value,odo=Number($("fuelOdo").value),liters=Number($("fuelLiters").value),cost=Number($("fuelCost").value);
 if(!vehicleId)return formMsg("fuelFormMessage","Selecione o veículo.","bad"),$("fuelVehicle").focus();
 if(!when)return formMsg("fuelFormMessage","Informe a data e a hora.","bad"),$("fuelDate").focus();
 if(!(odo>0))return formMsg("fuelFormMessage","Informe o odômetro do painel.","bad"),$("fuelOdo").focus();
 if(!(liters>0))return formMsg("fuelFormMessage","Informe os litros abastecidos.","bad"),$("fuelLiters").focus();
 if(!(cost>=0)||$("fuelCost").value==="")return formMsg("fuelFormMessage","Informe o valor total pago.","bad"),$("fuelCost").focus();
 const lastFuel=fleetFuel.filter(x=>x.vehicle_id===vehicleId&&new Date(x.occurred_at_device||x.received_at_server)<new Date(when)).sort((a,b)=>Number(b.odometer)-Number(a.odometer))[0];
 if(lastFuel&&odo<Number(lastFuel.odometer))return formMsg("fuelFormMessage","O odômetro ("+odo.toLocaleString("pt-BR")+" km) é menor que o do abastecimento anterior deste veículo ("+Number(lastFuel.odometer).toLocaleString("pt-BR")+" km). Confira o valor.","bad"),$("fuelOdo").focus();
 setBusy(form,true);formMsg("fuelFormMessage","Salvando…");
 try{
  const {error}=await backend.client.from("fuel_entries").insert({vehicle_id:vehicleId,odometer:odo,liters,total_cost:cost,station_note:$("fuelNote").value.trim()||null,occurred_at_device:new Date(when).toISOString(),created_by:backend.profile?.id});
  if(error)throw error;
  form.reset();$("fuelDate").value=nowLocalInput();$("fuelOdoHint").textContent="";updatePricePerLiter();
  formMsg("fuelFormMessage","Abastecimento salvo no banco.","ok");notify("Abastecimento salvo.");
  await loadFleetCosts();$("fuelVehicle").focus();
 }catch(err){formMsg("fuelFormMessage","Não foi possível salvar: "+(err.message||err),"bad")}finally{setBusy(form,false)}
});
$("maintenanceForm")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget;
 const vehicleId=$("maintVehicle").value,day=$("maintDate").value,cost=Number($("maintCost").value),odoRaw=$("maintOdo").value,nextOdo=$("maintNextOdo").value,nextDate=$("maintNextDate").value;
 if(!vehicleId)return formMsg("maintFormMessage","Selecione o veículo.","bad"),$("maintVehicle").focus();
 if(!day)return formMsg("maintFormMessage","Informe a data do serviço.","bad"),$("maintDate").focus();
 if($("maintCost").value===""||!(cost>=0))return formMsg("maintFormMessage","Informe o valor do serviço.","bad"),$("maintCost").focus();
 if(odoRaw!==""&&!(Number(odoRaw)>0))return formMsg("maintFormMessage","O odômetro precisa ser maior que zero, ou fique em branco.","bad"),$("maintOdo").focus();
 setBusy(form,true);formMsg("maintFormMessage","Salvando…");
 try{
  const {error}=await backend.client.from("maintenance_entries").insert({vehicle_id:vehicleId,service_type:$("maintType").value,description:$("maintDescription").value.trim()||null,odometer:odoRaw===""?null:Number(odoRaw),total_cost:cost,provider:$("maintProvider").value.trim()||null,serviced_on:day,next_due_odometer:nextOdo===""?null:Number(nextOdo),next_due_on:nextDate||null,created_by:backend.profile?.id});
  if(error)throw error;
  form.reset();$("maintDate").value=todayKeySP();
  formMsg("maintFormMessage","Manutenção salva no banco.","ok");notify("Manutenção salva.");
  await loadFleetCosts();$("maintVehicle").focus();
 }catch(err){formMsg("maintFormMessage","Não foi possível salvar: "+(err.message||err),"bad")}finally{setBusy(form,false)}
});



/* YUP Driver Flow — seis telas operacionais conectadas ao Supabase */
let driverScreen = "start";
let driverDraftPriority = "Normal";
let driverDraftNeighborhood = "";
let driverOccurrenceReason = "Destinatário ausente";
let driverOccurrenceNote = "";
let driverNewDelivery = {neighborhood:"",address:"",reference:"",priority:"Normal",mapLink:""};
function initDriverExperience(){
 if(admin)return;
 const oldView=$("view-entregador");
 if(!oldView||$("driverExperience"))return;
 oldView.classList.add("hidden");
 const root=document.createElement("section");
 root.id="driverExperience";
 root.className="driver-app";
 root.innerHTML='<div class="driver-top"><div class="brand"><img class="driver-brand-logo" src="/yup-brand.svg" alt="YUP Pet Store"><div class="brand-divider"></div><div class="brand-context"><strong>ENTREGAS</strong></div></div><button type="button" class="driver-logout" data-driver-logout aria-label="Sair da conta">Sair <span aria-hidden="true">↗</span></button></div><div id="driverScreenContent" class="driver-screen-content"></div><div id="driverBottom" class="driver-bottom"></div>';
 $("appLayout").querySelector(".content").prepend(root);
 root.addEventListener("input",event=>{const field=event.target;if(!(field instanceof HTMLInputElement||field instanceof HTMLTextAreaElement))return;if(field instanceof HTMLInputElement&&!(["text","search","tel"].includes(field.type)))return;const start=field.selectionStart,end=field.selectionEnd;const upper=field.value.toLocaleUpperCase("pt-BR");if(field.value!==upper){field.value=upper;if(typeof start==="number"&&typeof end==="number")field.setSelectionRange(start,end)}});
 root.querySelector("[data-driver-logout]").addEventListener("click",async()=>{const button=root.querySelector("[data-driver-logout]");button.disabled=true;button.textContent="Saindo…";try{await backend?.signOut()}finally{location.reload()}});
}
function driverTime(v){return v?new Date(v).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}):"—"}
function driverDate(){return new Date().toLocaleDateString("pt-BR",{weekday:"long",day:"2-digit",month:"long",year:"numeric"})}
function driverStops(){return currentJourney?deliveries.filter(d=>d.journey_id===currentJourney.id).sort((a,b)=>a.sequence_no-b.sequence_no):[]}
function driverNext(){return driverStops().find(d=>!["completed","failed"].includes(d.status))||null}
function driverScreenMarkup(){
 const ds=driverStops(),next=driverNext(),done=ds.filter(d=>d.status==="completed").length,failed=ds.filter(d=>d.status==="failed").length;
 const driver=currentDriver(),vehicle=vehicles.find(v=>v.id===currentJourney?.vehicle_id);
 const readyRoutes=routePlans.filter(plan=>plan.status==="assigned"&&!journeys.some(j=>j.route_plan_id===plan.id));
 const odoStart=currentJourney?.odometer_start;
 const heading=(kicker,title,subtitle="")=>'<p class="driver-kicker">'+kicker+'</p><h1>'+title+'</h1>'+(subtitle?'<p class="driver-subtitle">'+subtitle+'</p>':"");
 if(driverScreen==="start"||(!currentJourney&&driverScreen!=="new")){
  driverScreen="start";
  const initials=(driver?.full_name||backend?.profile?.display_name||"YUP").split(/\s+/).map(x=>x[0]).join("").slice(0,2).toUpperCase();
  return '<section class="driver-home"><div class="driver-map-scene" aria-label="Mapa da região, a localização será exibida quando a jornada estiver ativa"><div class="driver-map-label"><span class="driver-map-pulse"></span> Pronto para iniciar</div><svg class="driver-map-art" viewBox="0 0 414 440" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path class="map-water" d="M-20 40 C55 10 65 90 115 75 S190 35 230 90 S310 130 434 50 L434 -10 L-20 -10Z"/><g class="map-parks"><path d="M-10 155 L65 125 112 164 91 220 20 230Z"/><path d="M275 24 L360 40 395 102 335 132 290 92Z"/><path d="M220 270 L295 236 352 274 330 345 245 354Z"/></g><g class="map-roads"><path d="M-30 320 L100 250 170 190 245 160 450 175"/><path d="M35 -20 L85 90 125 165 160 260 180 460"/><path d="M-20 115 L90 145 190 135 290 190 430 250"/><path d="M-20 390 L90 340 180 350 270 390 430 365"/><path d="M210 -20 L225 75 205 145 245 220 220 305 260 460"/><path d="M340 -20 L310 75 335 150 315 220 365 310 350 460"/><path d="M-20 205 L90 205 165 235 260 250 430 210"/></g><g class="map-road-detail"><path d="M-30 320 L100 250 170 190 245 160 450 175"/><path d="M35 -20 L85 90 125 165 160 260 180 460"/><path d="M-20 115 L90 145 190 135 290 190 430 250"/><path d="M-20 390 L90 340 180 350 270 390 430 365"/></g><g class="map-place-labels"><text x="25" y="105">CENTRO</text><text x="245" y="120">SANTARÉM</text><text x="42" y="290">ZONA DE ENTREGA</text><text x="270" y="320">YUP EXPRESS</text></g><g transform="translate(207 214)"><circle class="map-user-halo" r="30"/><circle class="map-user-dot" r="12"/><circle class="map-user-core" r="4"/></g></svg><div class="driver-map-bottom-note"><span class="driver-map-location-icon">⌖</span><span><strong>Seu mapa de trabalho</strong><small>O rastreamento começa com a jornada</small></span></div></div><section class="driver-start-sheet"><div class="driver-sheet-handle"></div><div class="driver-home-greeting"><div><span class="driver-eyebrow">YUP ENTREGAS</span><h1>Olá, '+esc((driver?.full_name||backend?.profile?.display_name||"entregador").split(/\s+/)[0])+'!</h1><p>Vamos começar sua jornada?</p></div><div class="driver-home-avatar">'+esc(initials)+'</div></div><div class="driver-home-date"><span class="driver-online-dot"></span>'+driverDate()+'</div><form id="driverStartForm" class="driver-form driver-start-form"><label>Tipo de jornada<select name="journeyType" required><option value="delivery">Entrega para cliente</option><option value="store_use">Outros — benefício da loja</option></select></label><label class="driver-purpose-note hidden" id="driverPurposeNoteWrap">Observação / finalidade<input name="purposeNote" maxlength="160" placeholder="Ex.: compras, AMAVIE, jogar lixo"></label><label>Veículo<select name="vehicle" required '+(vehicles.filter(v=>v.active).length?'':'disabled')+'><option value="">Selecione seu veículo</option>'+vehicles.filter(v=>v.active).map(v=>'<option value="'+v.id+'">'+esc([v.make_model||v.code,v.plate].filter(Boolean).join(" · "))+'</option>').join("")+'</select></label><label>Odômetro inicial <span class="driver-field-unit">(km)</span><input name="odometer" type="number" min="0" step="0.1" inputmode="decimal" required placeholder="Informe a quilometragem"/></label><div class="driver-gps-hint"><span>⌖</span><p><strong>Localização do entregador</strong><small>O GPS será usado para registrar sua rota durante a jornada.</small></p></div></form><p class="driver-home-footnote">Ao iniciar, sua jornada será registrada no sistema.</p></section></section>';
 }
 if(driverScreen==="route"){
  return '<div class="driver-status-row"><div class="driver-status-copy">'+heading("JORNADA #J-"+String(currentJourney?.order_number||"—")+" · "+new Date(currentJourney?.started_at_server||Date.now()).toLocaleDateString("pt-BR",{day:"2-digit",month:"short"}),"Sua rota, seu dia.")+'</div><span class="driver-state">Em andamento</span></div><p class="driver-vehicle-line">♧　'+esc([driver?.full_name,vehicle?.make_model||vehicle?.code,vehicle?.plate].filter(Boolean).join(" · "))+'</p><div class="driver-stats"><div><strong>'+String(ds.length).padStart(2,"0")+'</strong><span>Paradas</span></div><div><strong>'+String(done).padStart(2,"0")+'</strong><span>Concluídas</span></div><div><strong>'+Math.max(0,done+failed)+' / '+ds.length+'</strong><span>Finalizadas</span></div><div class="driver-progress"><i style="width:'+(ds.length?Math.round((done+failed)/ds.length*100):0)+'%"></i></div><small>Início às '+driverTime(currentJourney?.started_at_server)+' · Odômetro inicial '+Number(odoStart||0).toLocaleString("pt-BR")+' km</small></div>'+
   '<div class="driver-section-heading"><h2>Sequência de paradas</h2><span>'+done+' de '+ds.length+' concluída(s)</span></div>'+
   (ds.length?'<div class="driver-stop-list">'+ds.map((d,i)=>'<button type="button" class="driver-stop '+(next?.id===d.id?'is-next':'')+'" data-driver-action="detail" data-id="'+d.id+'"><span class="driver-stop-number">'+(d.status==="completed"?"✓":String(i+1).padStart(2,"0"))+'</span><span class="driver-stop-copy"><strong>'+esc(d.neighborhoods?.name||"Endereço da entrega")+'</strong><small>'+esc(d.address)+'</small><em class="driver-chip '+(d.status==="completed"?"success":d.status==="failed"?"warning":"")+'">'+esc(statusLabel[d.status]||d.status)+' · #'+esc(d.order_no||i+1)+'</em></span><span class="driver-stop-arrow">›</span></button>').join("")+'</div>':'<div class="driver-empty">Nenhuma entrega cadastrada. Adicione a primeira parada para começar.</div>');
 }
 if(driverScreen==="new"){
  return heading("JORNADA #J-"+String(currentJourney?.order_number||"—"),"Nova entrega")+
   '<div class="driver-sequence-note"><strong>'+String(ds.length+1).padStart(2,"0")+'</strong><span><b>Próxima parada da sequência</b><small>Número atribuído automaticamente.</small></span></div>'+
   '<form id="driverNewForm" class="driver-form"><button class="driver-outline" type="button" data-driver-action="location">◎　Usar minha localização atual</button><label class="sales-cep-priority">CEP <small>Preencha para localizar o endereço</small><input name="postalCode" inputmode="numeric" autocomplete="postal-code" maxlength="9" placeholder="00000-000"></label><label>Bairro<select name="neighborhood" required><option value="">Selecione o bairro</option>'+neighborhoods.map(n=>'<option value="'+n.id+'">'+esc(n.name)+'</option>').join("")+'</select></label><label>Endereço completo<textarea name="address" rows="2" required placeholder="Rua, número e complemento"></textarea></label><label>Ponto de referência <small>Opcional</small><input name="reference" placeholder="Casa com portão azul"></label><fieldset class="driver-priority"><legend>Prioridade</legend>'+["Normal","Alta","Agendada"].map(p=>'<label class="'+(driverDraftPriority===p?'selected':'')+'"><input type="radio" name="priority" value="'+p+'" '+(driverDraftPriority===p?'checked':'')+'>'+p+'</label>').join("")+'</fieldset><label>Link de localização compartilhada <small>Opcional</small><input name="mapLink" type="url" placeholder="Cole o link do Maps ou WhatsApp"></label><div class="driver-info">ⓘ A localização atual exige permissão. Confira o endereço antes de adicionar a entrega.</div></form>';
 }
 if(driverScreen==="detail"){
  const d=deliveries.find(x=>x.id===window.driverSelectedDeliveryId)||next;
  if(!d){driverScreen="route";return driverScreenMarkup()}
  const idx=ds.findIndex(x=>x.id===d.id),stateEvents=d.delivery_events||[];
  return '<p class="driver-kicker">JORNADA #J-'+String(currentJourney?.order_number||"—")+' · PARADA '+String(idx+1).padStart(2,"0")+' DE '+String(ds.length).padStart(2,"0")+'</p><div class="driver-detail-heading"><h1>Entrega #'+esc(d.order_no||idx+1)+'</h1><span class="driver-state">'+(d.status==="at_destination"?"No destino":esc(statusLabel[d.status]||d.status))+'</span></div><article class="driver-address-card"><p class="driver-kicker">◎　'+esc(d.neighborhoods?.name||"Endereço")+'</p><h2>'+esc(d.address)+'</h2><p>'+esc([d.neighborhoods?.name,"Santarém – PA"].filter(Boolean).join(" · "))+'</p>'+(d.reference?'<small>⚑　'+esc(d.reference)+'</small>':"")+'</article><div class="driver-section-heading"><h2>Etapas da entrega</h2><span>'+stateEvents.length+' registro(s)</span></div><div class="driver-timeline">'+[['departure','Saída registrada','A caminho desta parada.'],['arrival','Chegada registrada','Você está no endereço da entrega.'],['completed','Entrega concluída','Entrega confirmada.']].map(([type,title,sub])=>{const ev=stateEvents.find(e=>e.event_type===type);return '<div class="driver-timeline-row"><span class="driver-timeline-icon">'+(ev?'✓':'○')+'</span><div><strong>'+title+'</strong><small>'+sub+'</small></div><time>'+(ev?driverTime(ev.received_at_server||ev.occurred_at_device):'Pendente')+'</time></div>'}).join("")+'</div>'+(d.status==="failed"?'<div class="driver-warning">⚠ Ocorrência registrada: '+esc(d.result_note||"Entrega não realizada")+'</div>':'');
 }
 if(driverScreen==="occurrence"){
  const d=deliveries.find(x=>x.id===window.driverSelectedDeliveryId)||next;
  if(!d){driverScreen="route";return driverScreenMarkup()}
  return heading("JORNADA #J-"+String(currentJourney?.order_number||"—")+" · ENTREGA #"+esc(d.order_no||""),"O que aconteceu?","Registre o motivo para manter a equipe informada sobre esta parada.")+'<article class="driver-address-card"><strong>#'+esc(d.order_no||"—")+' · '+esc(d.neighborhoods?.name||"Endereço")+'</strong><p>'+esc(d.address)+'</p><small>Chegada/etapa atual: '+esc(statusLabel[d.status]||d.status)+'</small></article><form id="driverOccurrenceForm" class="driver-form"><fieldset class="driver-reasons"><legend>Motivo</legend>'+["Destinatário ausente","Endereço não localizado","Outro motivo"].map(v=>'<label class="'+(driverOccurrenceReason===v?'selected':'')+'"><input type="radio" name="reason" value="'+v+'" '+(driverOccurrenceReason===v?'checked':'')+'><span>'+v+'</span></label>').join("")+'</fieldset><label>O que você tentou? <small>Opcional</small><textarea name="note" rows="4" placeholder="Descreva brevemente o que aconteceu.">'+esc(driverOccurrenceNote)+'</textarea></label><p class="driver-helper">Inclua apenas informações necessárias sobre a entrega. Evite dados pessoais de terceiros.</p><div class="driver-warning">⚠ Esta parada ficará como “Com ocorrência”, não como concluída. O registro ficará no resumo da jornada.</div></form>';
 }
 if(driverScreen==="summary"){
  const allDone=ds.every(d=>["completed","failed"].includes(d.status));
  const distance=currentJourney&&currentJourney.odometer_end!=null?Number(currentJourney.odometer_end)-Number(odoStart):null;
  return heading("JORNADA #J-"+String(currentJourney?.order_number||"—")+" · "+new Date(currentJourney?.started_at_server||Date.now()).toLocaleDateString("pt-BR",{day:"2-digit",month:"short"}),"Resumo da jornada","Confira os registros antes de encerrar.")+'<p class="driver-vehicle-line">♧　'+esc([driver?.full_name,vehicle?.make_model||vehicle?.code,vehicle?.plate].filter(Boolean).join(" · "))+'</p><div class="driver-stats driver-summary-stats"><div><strong>'+String(ds.length).padStart(2,"0")+'</strong><span>Paradas</span></div><div><strong>'+String(done).padStart(2,"0")+'</strong><span>Concluídas</span></div><div><strong>'+String(failed).padStart(2,"0")+'</strong><span>Ocorrências</span></div><small>Início '+driverTime(currentJourney?.started_at_server)+' · '+(currentJourney?.started_at_server?Math.max(0,Math.round((Date.now()-new Date(currentJourney.started_at_server))/60000))+" min de jornada":"")+'</small></div><form id="driverFinishForm" class="driver-form"><label>Odômetro final (km)<input name="odometer" type="number" min="'+Number(odoStart||0)+'" step="0.1" required placeholder="Odômetro atual"></label><p class="driver-helper">Inicial: '+Number(odoStart||0).toLocaleString("pt-BR")+' km'+(distance!==null?' · Percurso registrado: '+distance.toLocaleString("pt-BR")+' km':'')+'</p><h2 class="driver-section-title">Resultado das entregas</h2><div class="driver-results">'+ds.map((d,i)=>'<div class="driver-result"><span class="'+(d.status==="failed"?"failed":"")+'">'+(d.status==="completed"?"✓":d.status==="failed"?"⚠":"○")+'</span><div><strong>#'+esc(d.order_no||i+1)+' · '+esc(d.neighborhoods?.name||"Endereço")+'</strong><small>'+esc(d.address)+'</small>'+(d.status==="failed"?'<em>'+esc(d.result_note||"Ocorrência registrada")+'</em>':"")+'</div><aside>'+esc(statusLabel[d.status]||d.status)+'<small>'+driverTime(d.updated_at||d.created_at)+'</small></aside></div>').join("")+'</div>'+(!allDone?'<div class="driver-warning">⚠ Ainda há '+ds.filter(d=>!["completed","failed"].includes(d.status)).length+' entrega(s) sem resultado. Registre conclusão ou ocorrência antes de encerrar.</div>':'')+'</form>';
 }
 return "";
}
function renderDriverExperience(){
 if(admin)return;
 if(currentJourney&&driverScreen==="start")driverScreen="route";
 initDriverExperience();
 const root=$("driverExperience");if(!root)return;
 const content=$("driverScreenContent"),bottom=$("driverBottom");
 content.innerHTML=driverScreenMarkup();
 root.classList.toggle("driver-home-mode",driverScreen==="start");
 root.classList.toggle("has-fixed-driver-dock",true);
 ["start","route","new","detail","occurrence","summary"].forEach(screen=>root.classList.toggle("driver-screen-"+screen,driverScreen===screen));
 const stops=driverStops(),nextStop=driverNext(),selected=deliveries.find(x=>x.id===window.driverSelectedDeliveryId)||nextStop;
 const actionButton=(label,icon,attrs,extra="")=>'<button type="button" class="driver-dock-action '+extra+'" '+attrs+'><span class="driver-dock-icon">'+icon+'</span><span>'+label+'</span></button>';
 if(driverScreen==="start"||!currentJourney){
  bottom.innerHTML='<button class="driver-dock-primary" type="submit" form="driverStartForm"><span>▶</span><span>Iniciar jornada</span></button>';
 }else if(driverScreen==="new"){
  bottom.innerHTML=actionButton("Voltar","‹",'data-driver-screen="route"')+actionButton("Adicionar à sequência","＋",'data-driver-submit="driverNewForm"',"is-primary");
 }else if(driverScreen==="occurrence"){
  bottom.innerHTML=actionButton("Voltar","‹",'data-driver-screen="detail"')+actionButton("Registrar ocorrência","⚑",'data-driver-submit="driverOccurrenceForm"',"is-danger");
 }else if(driverScreen==="summary"){
  bottom.innerHTML=actionButton("Voltar à rota","‹",'data-driver-screen="route"')+actionButton("Confirmar encerramento","✓",'data-driver-submit="driverFinishForm"',"is-primary");
 }else if(driverScreen==="detail"){
  const finishAction=selected&&selected.status==="pending"?"startDelivery":selected&&selected.status==="in_transit"?"arriveDelivery":selected&&selected.status==="at_destination"?"completeDelivery":"";
  const finishLabel=finishAction==="startDelivery"?"Registrar saída":finishAction==="arriveDelivery"?"Registrar chegada":"Concluir entrega";
  bottom.innerHTML=actionButton("Adicionar entrega","＋",'data-driver-screen="new"')+actionButton("Ver mapa","↗",'data-driver-action="maps"')+(finishAction?actionButton(finishLabel,"✓",'data-driver-action="'+finishAction+'" data-id="'+selected.id+'"',"is-primary"):"")+((selected&&!["completed","failed"].includes(selected.status))?actionButton("Ocorrência","⚑",'data-driver-action="occurrence" data-id="'+selected.id+'"',"is-danger"):"")+actionButton("Encerrar jornada","■",'data-driver-screen="summary"');
 }else{
  bottom.innerHTML=actionButton("Adicionar entrega","＋",'data-driver-screen="new"')+actionButton("Ver mapa","↗",'data-driver-action="maps"',"is-primary")+(nextStop?actionButton("Concluir entrega","✓",'data-driver-action="detail" data-id="'+nextStop.id+'"'):"")+(nextStop?actionButton("Registrar ocorrência","⚑",'data-driver-action="occurrence" data-id="'+nextStop.id+'"',"is-danger"):"")+actionButton("Confirmar encerramento","■",'data-driver-screen="summary"');
 }
 bottom.querySelectorAll("[data-driver-submit]").forEach(b=>b.addEventListener("click",()=>{const form=$(b.dataset.driverSubmit);if(form){if(typeof form.requestSubmit==="function")form.requestSubmit();else form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}))}}));
 root.querySelectorAll("[data-driver-screen]").forEach(b=>b.addEventListener("click",()=>{driverScreen=b.dataset.driverScreen;renderDriverExperience()}));
 root.querySelectorAll("[data-driver-action]").forEach(b=>b.addEventListener("click",async()=>{
  const action=b.dataset.driverAction,id=b.dataset.id;
  if(action==="assignPending"){
   try{await backend.assignDeliveriesToJourney({journeyId:currentJourney.id,deliveryIds:[id]});await refresh();driverScreen="route";renderDriverExperience();}
   catch(error){notify("Não foi possível adicionar o pedido: "+error.message)}
  }
  if(action==="detail"){window.driverSelectedDeliveryId=id;driverScreen="detail";renderDriverExperience()}
  if(["startDelivery","arriveDelivery","completeDelivery"].includes(action)){const status={startDelivery:"in_transit",arriveDelivery:"at_destination",completeDelivery:"completed"}[action];if(status==="completed"&&!confirm("Confirmar conclusão desta entrega?"))return;try{await backend.updateDeliveryStatus({deliveryId:id,status});await refresh();window.driverSelectedDeliveryId=id;driverScreen="detail";renderDriverExperience()}catch(error){notify("Não foi possível atualizar a entrega: "+error.message)}}
  if(action==="occurrence"){window.driverSelectedDeliveryId=id;driverOccurrenceReason="Destinatário ausente";driverOccurrenceNote="";driverScreen="occurrence";renderDriverExperience()}
  if(action==="maps"){const selectedStop=deliveries.find(d=>d.id===window.driverSelectedDeliveryId);if(driverScreen==="detail"&&selectedStop)openGoogleRoute([selectedStop]);else{const stops=driverStops().filter(d=>!["completed","failed"].includes(d.status));openGoogleRoute(stops)}}
  if(action==="location"){if(!navigator.geolocation)return notify("Geolocalização indisponível.");navigator.geolocation.getCurrentPosition(pos=>{const f=$("driverNewForm");f.elements.mapLink.value="https://www.google.com/maps/search/?api=1&query="+pos.coords.latitude+","+pos.coords.longitude;},err=>notify("Não foi possível obter localização: "+err.message),{enableHighAccuracy:true,timeout:10000})}
 }));
 const startForm=$("driverStartForm");
 if(startForm){
  const vehicleField=startForm.elements.vehicle,odometerField=startForm.elements.odometer;
  const prefillDriverOdometer=()=>{
   if(!vehicleField||!odometerField)return;
   const vehicleId=vehicleField.value;
   if(!vehicleId){odometerField.value="";odometerField.readOnly=false;odometerField.placeholder="Selecione o veículo para preencher automaticamente";return;}
   const vehicleHistory=journeys.filter(j=>String(j.vehicle_id)===String(vehicleId)).sort((a,b)=>{
    const time=j=>{const value=j.finished_at_server||j.started_at_server;const parsed=value?new Date(value).getTime():0;return Number.isFinite(parsed)?parsed:0;};
    return time(b)-time(a);
   });
   const latestWithEnd=vehicleHistory.find(j=>j.odometer_end!==null&&j.odometer_end!==undefined&&j.odometer_end!=="");
   const source=latestWithEnd;
   if(source){
    odometerField.value=String(source.odometer_end);
    odometerField.readOnly=true;
    odometerField.placeholder="Último odômetro final deste veículo";
    odometerField.title="Preenchido automaticamente pelo último odômetro final da jornada deste veículo.";
   }else{
    odometerField.value="";
    odometerField.readOnly=false;
    odometerField.placeholder="Sem histórico para este veículo — informe o valor";
    odometerField.title="Nenhuma jornada com odômetro foi encontrada para este veículo.";
   }
  };
  vehicleField?.addEventListener("change",prefillDriverOdometer);
  prefillDriverOdometer();
  const typeField=startForm.elements.journeyType,noteWrap=$("driverPurposeNoteWrap"),noteField=startForm.elements.purposeNote;const syncPurpose=()=>{const isStore=typeField.value==="store_use";noteWrap?.classList.toggle("hidden",!isStore);noteField.required=isStore;};typeField.addEventListener("change",syncPurpose);syncPurpose();startForm.addEventListener("submit",async e=>{
  e.preventDefault();const vehicleId=e.target.elements.vehicle.value,odometerStart=Number(e.target.elements.odometer.value),journeyType=e.target.elements.journeyType.value,purposeNote=String(e.target.elements.purposeNote?.value||"").trim(),d=currentDriver();
  if(journeyType==="store_use"&&!purposeNote)return notify("Informe a finalidade do deslocamento da loja.");
  if(!d)return notify("Seu usuário ainda não está vinculado a um cadastro ativo de entregador.");
  if(!vehicleId)return notify("Selecione um veículo antes de iniciar.");
  if(!String(e.target.elements.odometer.value||"").trim()||!(odometerStart>0))return notify("O odômetro inicial não foi carregado. Selecione o veículo de novo ou informe o valor do painel.");
  if(vehicleInUseMessage(vehicleId))return;
  const button=bottom.querySelector('[form="driverStartForm"]')||e.target.querySelector("button[type=submit]");if(button)button.disabled=true;
  try{await backend.startJourney({driverId:d.id,vehicleId,odometerStart,journeyType,purposeNote});await refresh();driverScreen="route";renderDriverExperience()}
  catch(error){if(isVehicleInUseError(error)){await refresh();showSystemModal({title:"Veículo já está em uso",message:"Outro entregador iniciou uma jornada com este veículo antes de você. Selecione outro veículo disponível.",kind:"warning"});}else notify("Não foi possível iniciar a jornada: "+error.message);if(button)button.disabled=false}
 });}
 const newForm=$("driverNewForm");
 if(newForm){
  newForm.elements.postalCode.value=driverNewDelivery.postalCode||"";
  newForm.elements.neighborhood.value=driverNewDelivery.neighborhood;
  newForm.elements.address.value=driverNewDelivery.address;
  newForm.elements.reference.value=driverNewDelivery.reference;
  newForm.elements.priority.value=driverDraftPriority;
  newForm.elements.mapLink.value=driverNewDelivery.mapLink;
  newForm.querySelectorAll('input[name="priority"]').forEach(r=>r.addEventListener("change",()=>{driverDraftPriority=r.value;renderDriverExperience()}));
  const cepField=newForm.elements.postalCode;
  const onlyCepDigits=value=>String(value||"").replace(/\D/g,"");
  const formatDriverCep=value=>{const digits=onlyCepDigits(value).slice(0,8);return digits.length>5?digits.slice(0,5)+"-"+digits.slice(5):digits;};
  let lastDriverCep="";
  async function lookupDriverCep(){
   const cep=onlyCepDigits(cepField.value);
   if(cep.length!==8){notify("Digite um CEP válido com 8 números ou preencha o endereço manualmente.");return;}
   const token=cep;lastDriverCep=cep;notify("Consultando CEP…");
   try{
    const response=await fetch("https://viacep.com.br/ws/"+cep+"/json/");
    if(!response.ok)throw new Error("Serviço de CEP indisponível.");
    const result=await response.json();
    if(onlyCepDigits(cepField.value)!==token)return;
    if(result.erro)throw new Error("CEP não encontrado. Preencha o endereço manualmente.");
    if(result.logradouro&&!newForm.elements.address.value.trim())newForm.elements.address.value=result.logradouro;
    if(result.bairro){
     const match=[...newForm.elements.neighborhood.options].find(option=>option.value&&option.textContent.trim().toLocaleLowerCase("pt-BR")===result.bairro.trim().toLocaleLowerCase("pt-BR"));
     if(match)newForm.elements.neighborhood.value=match.value;
     else notify("CEP localizado, mas o bairro retornado ("+result.bairro+") não está cadastrado. Selecione um bairro disponível.");
    }
    if(result.localidade||result.uf){
     const cityState=[result.localidade,result.uf].filter(Boolean).join("/");
     const addressField=newForm.elements.address;
     if(addressField.value.trim()&&!addressField.value.toLocaleLowerCase("pt-BR").includes(cityState.toLocaleLowerCase("pt-BR")))addressField.value=addressField.value.trim()+" - "+cityState;
    }
    if(!result.bairro||[...newForm.elements.neighborhood.options].some(option=>option.value===newForm.elements.neighborhood.value&&option.textContent.trim().toLocaleLowerCase("pt-BR")===String(result.bairro||"").trim().toLocaleLowerCase("pt-BR")))notify("Endereço localizado pelo CEP. Confira os dados antes de adicionar.");
    newForm.elements.address.focus();
    driverNewDelivery={...driverNewDelivery,postalCode:cepField.value,neighborhood:newForm.elements.neighborhood.value,address:newForm.elements.address.value};
   }catch(error){notify(error.message+" O preenchimento manual continua disponível.");}
  }
  cepField.addEventListener("input",()=>{cepField.value=formatDriverCep(cepField.value);const digits=onlyCepDigits(cepField.value);if(digits.length===8&&digits!==lastDriverCep){lastDriverCep=digits;lookupDriverCep();}else if(digits.length<8)lastDriverCep="";});
  cepField.addEventListener("change",lookupDriverCep);
  cepField.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();lookupDriverCep();}});
  newForm.addEventListener("input",()=>{driverNewDelivery={postalCode:cepField.value,neighborhood:newForm.elements.neighborhood.value,address:newForm.elements.address.value,reference:newForm.elements.reference.value,priority:driverDraftPriority,mapLink:newForm.elements.mapLink.value}});
  newForm.addEventListener("submit",async e=>{
   e.preventDefault();const f=e.target,button=bottom.querySelector('[data-driver-submit="driverNewForm"]')||f.querySelector('button[type="submit"]');
   const address=f.elements.address.value.trim();if(!address)return;
   if(button)button.disabled=true;
   try{const ds=driverStops();const created=await backend.createDelivery({journeyId:currentJourney.id,neighborhoodId:f.elements.neighborhood.value,address,reference:f.elements.reference.value.trim(),priority:priorityMap[driverDraftPriority]||"normal",mapLink:f.elements.mapLink.value.trim(),sequenceNo:ds.length+1});driverNewDelivery={postalCode:"",neighborhood:"",address:"",reference:"",priority:"Normal",mapLink:""};driverDraftPriority="Normal";await refresh();window.driverSelectedDeliveryId=created.id;driverScreen="route";renderDriverExperience()}
   catch(error){notify("Não foi possível cadastrar a entrega: "+error.message);if(button)button.disabled=false}
  });
 }
 const occurrenceForm=$("driverOccurrenceForm");
 if(occurrenceForm){
  occurrenceForm.querySelectorAll('input[name="reason"]').forEach(r=>r.addEventListener("change",()=>{driverOccurrenceReason=r.value;renderDriverExperience()}));
  occurrenceForm.addEventListener("input",()=>{driverOccurrenceNote=occurrenceForm.elements.note.value});
  occurrenceForm.addEventListener("submit",async e=>{
   e.preventDefault();const note=[driverOccurrenceReason,occurrenceForm.elements.note.value.trim()].filter(Boolean).join(" — ");
   const button=bottom.querySelector('[data-driver-submit="driverOccurrenceForm"]')||e.target.querySelector('button[type="submit"]');if(button)button.disabled=true;
   try{await backend.updateDeliveryStatus({deliveryId:window.driverSelectedDeliveryId,status:"failed",note});await refresh();driverScreen="summary";renderDriverExperience()}
   catch(error){notify("Não foi possível registrar a ocorrência: "+error.message);if(button)button.disabled=false}
  });
 }
 const finishForm=$("driverFinishForm");
 if(finishForm)finishForm.addEventListener("submit",async e=>{
  e.preventDefault();const odometerEnd=Number(e.target.elements.odometer.value);
  if(!driverStops().every(d=>["completed","failed"].includes(d.status)))return notify("Registre o resultado de todas as entregas antes de encerrar.");
  if(!Number.isFinite(odometerEnd)||odometerEnd<Number(currentJourney.odometer_start))return notify("O hodômetro final deve ser igual ou superior ao inicial.");
  const journeyDeliveries=deliveries.filter(d=>d.journey_id===currentJourney.id);
  if(currentJourney.journey_type!=="store_use"&&!journeyDeliveries.length)return notify("Não é possível encerrar a jornada sem pelo menos uma entrega cadastrada. Volte, adicione uma entrega e tente novamente.");
  const button=bottom.querySelector('[data-driver-submit="driverFinishForm"]')||e.target.querySelector('button[type="submit"]');if(button)button.disabled=true;
  try{stopGpsTracking();await backend.finishJourney({journeyId:currentJourney.id,odometerEnd});await refresh();driverScreen="start";renderDriverExperience()}
  catch(error){notify("Não foi possível encerrar a jornada: "+error.message);if(button)button.disabled=false}
 });
}

$("addRouteStop")?.addEventListener("click",appendRoutePlanStop);
$("previewRoutePlan")?.addEventListener("click",previewRoutePlan);
appendRoutePlanStop();
uppercaseRouteTextInputs();
$("routePlanForm")?.addEventListener("submit",async event=>{
 event.preventDefault();
 const form=event.currentTarget,button=$("saveRoutePlan"),message=$("routePlanMessage");
 const stops=[...$("routePlanStopsEditor").querySelectorAll(".route-stop-editor")].map(card=>({
  neighborhoodId:card.querySelector('[name="neighborhood"]').value,
  address:card.querySelector('[name="address"]').value.trim(),
  reference:card.querySelector('[name="reference"]').value.trim(),
  mapLink:card.querySelector('[name="mapLink"]').value.trim(),
  priority:card.querySelector('[name="priority"]').value
 }));
 if(!stops.length||stops.some(stop=>!stop.address)){message.textContent="Informe pelo menos uma parada e o endereço de cada uma.";return;}
 button.disabled=true;message.textContent="Salvando a rota e atribuindo ao entregador…";
 try{
  await backend.createRoutePlan({title:form.elements.title.value.trim().toLocaleUpperCase("pt-BR"),driverId:form.elements.driver.value,stops:stops.map(stop=>({...stop,address:stop.address.toLocaleUpperCase("pt-BR"),reference:stop.reference.toLocaleUpperCase("pt-BR")}))});
  await refresh();form.reset();$("routePlanStopsEditor").replaceChildren();appendRoutePlanStop();
  message.textContent="Rota salva e atribuída. Ela já estará disponível no aplicativo do entregador selecionado.";
 }catch(error){message.textContent="Não foi possível salvar a rota: "+(error?.message||"erro desconhecido");}
 finally{button.disabled=false;}
});
backend.subscribeToOperations(()=>{refresh();if($("timelineJourney")?.value)loadJourneyTimeline();});
refresh();
/* Relatórios da planilha de odômetro — fonte centralizada no Supabase. */
let odometerEntries = [];
let historicalImportRows = [];
const odoMoney = v => Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const odoNum = v => Number(v||0).toLocaleString("pt-BR",{maximumFractionDigits:1});
function odoWeekStart(value){const d=new Date(value+"T12:00:00");d.setDate(d.getDate()-((d.getDay()+6)%7));return d.toISOString().slice(0,10)}
function odoWeekLabel(value){const start=new Date(odoWeekStart(value)+"T12:00:00"),end=new Date(start);end.setDate(end.getDate()+6);return start.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"})+" a "+end.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"})}
function odoWeek(value){return odoWeekLabel(value)}
function odoIsStoreUse(r){return Boolean(String(r.historical_purpose||"").trim())}
function odoTotals(rows){return rows.filter(r=>!odoIsStoreUse(r)).reduce((a,r)=>{a.km+=Number(r.odometer_end)-Number(r.odometer_start);a.deliveries+=Number(r.deliveries_count||0);a.revenue+=Number(r.revenue||0);a.fuel+=Number(r.fuel_cost||0);a.profit+=r.historical_profit!=null?Number(r.historical_profit):Number(r.revenue||0)-Number(r.fuel_cost||0);return a},{km:0,deliveries:0,revenue:0,fuel:0,profit:0})}
function odoGroup(rows,keyFn){const m=new Map();rows.forEach(r=>{const k=keyFn(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r)});return [...m.entries()].map(([key,list])=>({key,...odoTotals(list)}))}
function odoRowProfit(r){return r.historical_profit!=null?Number(r.historical_profit):Number(r.revenue||0)-Number(r.fuel_cost||0)}
const odoMonthLabel=key=>{const d=new Date(key+"-01T12:00:00");return d.toLocaleDateString("pt-BR",{month:"short"}).replace(".","")+(key.slice(0,4)!==todayKeySP().slice(0,4)?"/"+key.slice(2,4):"")};
const odoMonthLong=key=>new Date(key+"-01T12:00:00").toLocaleDateString("pt-BR",{month:"long",year:"numeric"});
let reportPeriod="6",entriesPage=1;
const ENTRIES_PER_PAGE=15;
// Gráfico de barras agrupadas: ganhos x combustível na mesma escala, lucro escrito acima.
function odoBarChart(groups,title){
 if(!groups.length)return '<p class="hint">Ainda não há lançamentos neste período.</p>';
 const W=900,H=280,L=60,B=34,T=26,plot=H-B-T;
 const rawMax=Math.max(1,...groups.flatMap(g=>[g.revenue,g.fuel]));
 const step=Math.pow(10,Math.floor(Math.log10(rawMax)))*(rawMax/Math.pow(10,Math.floor(Math.log10(rawMax)))>5?2:rawMax/Math.pow(10,Math.floor(Math.log10(rawMax)))>2?1:.5);
 const max=Math.ceil(rawMax/step)*step;
 const gw=(W-L-8)/groups.length,bw=Math.max(6,Math.min(36,gw/3.2));
 const short=v=>v>=1000?(v/1000).toLocaleString("pt-BR",{maximumFractionDigits:1})+" mil":Math.round(v).toLocaleString("pt-BR");
 let s='<svg viewBox="0 0 '+W+' '+H+'" class="ad-svg" aria-hidden="true">';
 for(let v=0;v<=max+1e-9;v+=step){const y=T+plot-(v/max)*plot;s+='<line x1="'+L+'" x2="'+W+'" y1="'+y.toFixed(1)+'" y2="'+y.toFixed(1)+'" class="ad-grid-line"/><text x="'+(L-8)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end">'+short(v)+'</text>'}
 groups.forEach((g,i)=>{const x=L+gw*i+gw/2,hr=Math.max(0,g.revenue)/max*plot,hf=Math.max(0,g.fuel)/max*plot;
  s+='<rect x="'+(x-bw-2).toFixed(1)+'" y="'+(T+plot-hr).toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+hr.toFixed(1)+'" rx="3" class="ad-bar-rev"><title>'+esc(g.label)+': ganhos '+odoMoney(g.revenue)+'</title></rect>';
  s+='<rect x="'+(x+2).toFixed(1)+'" y="'+(T+plot-hf).toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+hf.toFixed(1)+'" rx="3" class="ad-bar-fuel"><title>'+esc(g.label)+': combustível '+odoMoney(g.fuel)+'</title></rect>';
  if(groups.length<=14)s+='<text x="'+x.toFixed(1)+'" y="'+(T+plot-Math.max(hr,hf)-8).toFixed(1)+'" text-anchor="middle" class="ad-chart-value">'+odoMoney(g.profit).replace(/,\d\d$/,"")+'</text>';
  s+='<text x="'+x.toFixed(1)+'" y="'+(H-10)+'" text-anchor="middle">'+esc(g.label)+'</text>'});
 const best=groups.reduce((a,g)=>g.profit>a.profit?g:a,groups[0]);
 const summary=title+": "+groups.length+" períodos, de "+groups[0].label+" a "+groups[groups.length-1].label+". Ganhos somam "+odoMoney(groups.reduce((a,g)=>a+g.revenue,0))+", combustível "+odoMoney(groups.reduce((a,g)=>a+g.fuel,0))+". Maior lucro em "+best.label+", "+odoMoney(best.profit)+".";
 return '<div role="img" aria-label="'+esc(summary)+'">'+s+'</svg></div>';
}
function odoSingleChart(groups,key,unit,cls,title){
 if(!groups.length)return '<p class="hint">Sem dados no período.</p>';
 const W=440,H=200,L=44,B=28,T=18,plot=H-B-T,max=Math.max(1,...groups.map(g=>Number(g[key])||0));
 const nice=(()=>{const p=Math.pow(10,Math.floor(Math.log10(max))),r=max/p;return (r>5?10:r>2?5:r>1?2:1)*p})();
 const gw=(W-L-6)/groups.length,bw=Math.max(4,Math.min(28,gw*.55));
 const fmt=v=>v>=1000?(v/1000).toLocaleString("pt-BR",{maximumFractionDigits:1})+" mil":Math.round(v).toLocaleString("pt-BR");
 let svg='<svg viewBox="0 0 '+W+' '+H+'" class="ad-svg" aria-hidden="true">';
 [0,.5,1].forEach(f=>{const v=nice*f,y=T+plot-f*plot;svg+='<line x1="'+L+'" x2="'+W+'" y1="'+y.toFixed(1)+'" y2="'+y.toFixed(1)+'" class="ad-grid-line"/><text x="'+(L-6)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end">'+fmt(v)+'</text>'});
 groups.forEach((g,i)=>{const v=Number(g[key])||0,h=v/nice*plot,x=L+gw*i+gw/2;svg+='<rect x="'+(x-bw/2).toFixed(1)+'" y="'+(T+plot-h).toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+h.toFixed(1)+'" rx="3" class="'+cls+'"><title>'+esc(g.label)+': '+fmt(v)+" "+unit+'</title></rect>';if(groups.length<=8)svg+='<text x="'+x.toFixed(1)+'" y="'+(T+plot-h-5).toFixed(1)+'" text-anchor="middle" class="ad-chart-value">'+fmt(v)+'</text>';if(groups.length<=12||i%2===0)svg+='<text x="'+x.toFixed(1)+'" y="'+(H-8)+'" text-anchor="middle">'+esc(g.label)+'</text>'});
 const top=groups.reduce((a,g)=>(Number(g[key])||0)>(Number(a[key])||0)?g:a,groups[0]);
 return '<div role="img" aria-label="'+esc(title+": total "+fmt(groups.reduce((a,g)=>a+(Number(g[key])||0),0))+" "+unit+"; maior valor em "+top.label+", "+fmt(Number(top[key])||0)+" "+unit+".")+'">'+svg+'</svg></div>';
}
function odoSecondaryCharts(groups,kmId,delId,what){
 if($(kmId))$(kmId).innerHTML=odoSingleChart(groups,"km","km","ad-bar-km","Km rodados por "+what);
 if($(delId))$(delId).innerHTML=odoSingleChart(groups,"deliveries","entregas","ad-bar-del","Entregas por "+what);
}
function odoTable(rows,first){
 return '<table class="ad-table"><thead><tr><th scope="col">'+first+'</th><th scope="col" class="n">Km</th><th scope="col" class="n">Entregas</th><th scope="col" class="n">Ganhos</th><th scope="col" class="n">Combustível</th><th scope="col" class="n">Lucro</th><th scope="col" class="n">Km/entrega</th><th scope="col" class="n">Custo/entrega</th><th scope="col" class="n">Custo/km</th></tr></thead><tbody>'+rows.map(x=>'<tr><td>'+esc(x.label)+'</td><td class="n">'+odoNum(x.km)+'</td><td class="n">'+x.deliveries.toLocaleString("pt-BR")+'</td><td class="n">'+odoMoney(x.revenue)+'</td><td class="n">'+odoMoney(x.fuel)+'</td><td class="n">'+odoMoney(x.profit)+'</td><td class="n">'+odoNum(x.deliveries?x.km/x.deliveries:0)+'</td><td class="n">'+odoMoney(x.deliveries?x.fuel/x.deliveries:0)+'</td><td class="n">'+odoMoney(x.km?x.fuel/x.km:0)+'</td></tr>').join("")+'</tbody></table>';
}
function monthKeysBack(n){const keys=[],d=new Date(todayKeySP().slice(0,7)+"-01T12:00:00");for(let i=0;i<n;i++){keys.unshift(d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"));d.setMonth(d.getMonth()-1)}return keys}
function renderOdoReports(){
 const rows=odometerEntries.slice().sort((a,b)=>b.entry_date.localeCompare(a.entry_date)||String(b.created_at||"").localeCompare(String(a.created_at||"")));
 const today=todayKeySP(),thisMonth=today.slice(0,7),thisYear=today.slice(0,4);
 const monthlyAll=new Map(odoGroup(rows,r=>r.entry_date.slice(0,7)).map(x=>[x.key,x]));
 const zero=key=>({key,km:0,deliveries:0,revenue:0,fuel:0,profit:0});
 /* Resumo */
 let keys,label;
 if(reportPeriod==="month"){keys=[thisMonth];label=odoMonthLong(thisMonth)}
 else if(reportPeriod==="year"){keys=Array.from({length:Number(today.slice(5,7))},(_,i)=>thisYear+"-"+String(i+1).padStart(2,"0"));label=thisYear}
 else{keys=monthKeysBack(6);label="últimos 6 meses"}
 const periodRows=rows.filter(r=>keys.includes(r.entry_date.slice(0,7))&&r.entry_date<=today);
 const t=odoTotals(periodRows);
 const kpis=$("reportKpis");
 if(kpis)kpis.innerHTML='<div class="ad-kpi"><span>Km rodados</span><b>'+odoNum(t.km)+' km</b><small>'+(t.deliveries?odoNum(t.km/t.deliveries)+" km por entrega":"&nbsp;")+'</small></div>'
  +'<div class="ad-kpi"><span>Entregas</span><b>'+t.deliveries.toLocaleString("pt-BR")+'</b><small>'+esc(label)+'</small></div>'
  +'<div class="ad-kpi"><span>Ganhos</span><b>'+odoMoney(t.revenue)+'</b><small>'+(t.deliveries?odoMoney(t.revenue/t.deliveries)+" por entrega":"&nbsp;")+'</small></div>'
  +'<div class="ad-kpi"><span>Combustível</span><b>'+odoMoney(t.fuel)+'</b><small>'+(t.km?odoMoney(t.fuel/t.km)+" por km":"&nbsp;")+'</small></div>'
  +'<div class="ad-kpi"><span>Lucro líquido</span><b>'+odoMoney(t.profit)+'</b><small>'+(t.revenue?Math.round(t.profit/t.revenue*100)+"% dos ganhos":"&nbsp;")+'</small></div>';
 const chart=$("odometerAnnualChart");
 if(chart){
  let groups;
  if(reportPeriod==="month"){const weeks=odoGroup(periodRows,r=>odoWeekStart(r.entry_date)).sort((a,b)=>a.key.localeCompare(b.key));groups=weeks.map(w=>({...w,label:"Sem. "+new Date(w.key+"T12:00:00").toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"})}))}
  else groups=keys.map(k=>({...(monthlyAll.get(k)||zero(k)),label:odoMonthLabel(k)}));
  const title=$("reportChartTitle");if(title)title.textContent=reportPeriod==="month"?"Ganhos e combustível por semana · "+label:"Ganhos e combustível por mês · "+label;
  chart.innerHTML=odoBarChart(groups,"Ganhos e combustível, "+label);
  odoSecondaryCharts(groups,"reportKmChart","reportDeliveriesChart",reportPeriod==="month"?"semana":"mês");
 }
 const yearRows=rows.filter(r=>r.entry_date.startsWith(thisYear)&&r.entry_date<=today),y=odoTotals(yearRows);
 if($("odometerAnnualYear"))$("odometerAnnualYear").textContent=thisYear;
 const stat=(k,v,extra)=>'<div><dt>'+k+'</dt><dd>'+v+(extra?'<small>'+extra+'</small>':'')+'</dd></div>';
 if($("odometerAnnualSummary"))$("odometerAnnualSummary").innerHTML=stat("Km rodados",odoNum(y.km)+" km")+stat("Entregas",y.deliveries.toLocaleString("pt-BR"))+stat("Ganhos",odoMoney(y.revenue))+stat("Combustível",odoMoney(y.fuel))+stat("Lucro líquido",odoMoney(y.profit),y.revenue?Math.round(y.profit/y.revenue*100)+"% dos ganhos":"");
 if($("efficiencyPeriod"))$("efficiencyPeriod").textContent="Período: "+label+".";
 if($("odometerEfficiency"))$("odometerEfficiency").innerHTML=stat("Custo médio por km",odoMoney(t.km?t.fuel/t.km:0))+stat("Custo por entrega",odoMoney(t.deliveries?t.fuel/t.deliveries:0))+stat("Ganho por entrega",odoMoney(t.deliveries?t.revenue/t.deliveries:0))+stat("Ganho por km",odoMoney(t.km?t.revenue/t.km:0));
 /* Lançamentos */
 const monthSel=$("entriesMonth"),vehSel=$("entriesVehicle");
 if(monthSel){const months=[...new Set(rows.map(r=>r.entry_date.slice(0,7)))].sort().reverse();const old=monthSel.value;monthSel.innerHTML=months.map(m=>'<option value="'+m+'">'+esc(odoMonthLong(m))+'</option>').join("")+'<option value="all">Todos os meses</option>';monthSel.value=months.includes(old)||old==="all"?old:(months[0]||"all")}
 if(vehSel){const vs=[...new Set(rows.map(r=>r.vehicle_code).filter(Boolean))].sort();const old=vehSel.value;vehSel.innerHTML='<option value="all">Todos os veículos</option>'+vs.map(v=>'<option>'+esc(v)+'</option>').join("");vehSel.value=vs.includes(old)?old:"all"}
 const fm=monthSel?.value||"all",fv=vehSel?.value||"all";
 const listed=rows.filter(r=>(fm==="all"||r.entry_date.startsWith(fm))&&(fv==="all"||r.vehicle_code===fv));
 const pages=Math.max(1,Math.ceil(listed.length/ENTRIES_PER_PAGE));entriesPage=Math.min(Math.max(1,entriesPage),pages);
 const slice=listed.slice((entriesPage-1)*ENTRIES_PER_PAGE,entriesPage*ENTRIES_PER_PAGE);
 if($("entriesCount"))$("entriesCount").textContent=listed.length.toLocaleString("pt-BR")+(listed.length===1?" lançamento":" lançamentos")+" · "+odometerEntries.length.toLocaleString("pt-BR")+" no total";
 $("odometerHistory").innerHTML=listed.length?'<table class="ad-table"><thead><tr><th scope="col">Data</th><th scope="col">Semana</th><th scope="col">Veículo</th><th scope="col">Origem</th><th scope="col" class="n">KM inicial</th><th scope="col" class="n">KM final</th><th scope="col" class="n">KM rodado</th><th scope="col" class="n">Entregas</th><th scope="col" class="n">Ganhos</th><th scope="col" class="n">Combustível</th><th scope="col" class="n">Lucro</th></tr></thead><tbody>'+slice.map(r=>'<tr'+(odoIsStoreUse(r)?' class="ad-row-muted"':'')+'><td>'+new Date(r.entry_date+"T12:00:00").toLocaleDateString("pt-BR")+'</td><td>'+odoWeekLabel(r.entry_date)+'</td><td>'+esc(r.vehicle_code)+'</td><td>'+(r.journey_id?"Fechamento":r.source_type==="historical"?"Histórico":"Manual")+'</td><td class="n">'+odoNum(r.odometer_start)+'</td><td class="n">'+odoNum(r.odometer_end)+'</td><td class="n">'+odoNum(Number(r.odometer_end)-Number(r.odometer_start))+'</td><td class="n">'+(odoIsStoreUse(r)?'<span class="ad-badge ad-b-muted">'+esc(r.historical_purpose)+'</span>':Number(r.deliveries_count||0))+'</td><td class="n">'+odoMoney(r.revenue)+'</td><td class="n">'+odoMoney(r.fuel_cost)+'</td><td class="n">'+odoMoney(odoRowProfit(r))+'</td></tr>').join("")+'</tbody></table>':'<p class="hint">Nenhum lançamento neste filtro.</p>';
 const pager=$("odometerHistoryPager");
 if(pager)pager.innerHTML=pages>1?'<span>Mostrando '+((entriesPage-1)*ENTRIES_PER_PAGE+1)+'–'+Math.min(listed.length,entriesPage*ENTRIES_PER_PAGE)+' de '+listed.length+'</span><span class="ad-pages"><button type="button" data-entries-page="'+(entriesPage-1)+'"'+(entriesPage===1?" disabled":"")+' aria-label="Página anterior">‹</button><span class="ad-page-now">Página '+entriesPage+' de '+pages+'</span><button type="button" data-entries-page="'+(entriesPage+1)+'"'+(entriesPage===pages?" disabled":"")+' aria-label="Próxima página">›</button></span>':"";
 /* Por semana (segunda a domingo) */
 const weeklyAll=new Map(odoGroup(rows,r=>odoWeekStart(r.entry_date)).map(x=>[x.key,x]));
 const currentWeekStart=odoWeekStart(today),range=$("weeklyRange")?.value||"5";
 const firstDataWeek=[...weeklyAll.keys()].sort()[0]||currentWeekStart;
 const firstAllowed=new Date((range==="all"?firstDataWeek:currentWeekStart)+"T12:00:00");
 if(range!=="all"&&range!=="current")firstAllowed.setDate(firstAllowed.getDate()-7*(Math.max(1,Number(range)||5)-1));
 const weeks=[];for(const c=new Date(firstAllowed);c<=new Date(currentWeekStart+"T12:00:00");c.setDate(c.getDate()+7)){const k=c.toISOString().slice(0,10);weeks.push({...(weeklyAll.get(k)||zero(k)),label:odoWeekLabel(k)})}
 if($("odometerWeeklyChart"))$("odometerWeeklyChart").innerHTML=odoBarChart(weeks.length>16?weeks.slice(-16):weeks,"Ganhos e combustível por semana");
 odoSecondaryCharts((weeks.length>16?weeks.slice(-16):weeks).map(w=>({...w,label:w.label.split(" a ")[0]})),"odometerWeeklyKmChart","odometerWeeklyDeliveriesChart","semana");
 $("odometerWeeklyReport").innerHTML=odoTable(weeks.slice().reverse(),"Semana");
 /* Por mês */
 const mRange=$("monthlyRange")?.value||"12";
 const allMonths=[...monthlyAll.keys()].sort();
 let mKeys=mRange==="current"?[thisMonth]:mRange==="all"?(()=>{const out=[],d=new Date((allMonths[0]||thisMonth)+"-01T12:00:00");while(d<=new Date(thisMonth+"-01T12:00:00")){out.push(d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"));d.setMonth(d.getMonth()+1)}return out})():monthKeysBack(Math.max(1,Number(mRange)||12));
 const months=mKeys.map(k=>({...(monthlyAll.get(k)||zero(k)),label:odoMonthLabel(k),longLabel:odoMonthLong(k)}));
 if($("odometerMonthlyChart"))$("odometerMonthlyChart").innerHTML=odoBarChart(months,"Ganhos e combustível por mês");
 odoSecondaryCharts(months,"odometerMonthlyKmChart","odometerMonthlyDeliveriesChart","mês");
 $("odometerMonthlyReport").innerHTML=odoTable(months.slice().reverse().map(m=>({...m,label:m.longLabel})),"Mês");
 /* Por veículo */
 $("odometerVehicleReport").innerHTML=odoTable(odoGroup(rows,r=>r.vehicle_code).sort((a,b)=>b.km-a.km).map(x=>({...x,label:x.key})),"Veículo");
}
$("weeklyRange")?.addEventListener("change",renderOdoReports);
$("monthlyRange")?.addEventListener("change",renderOdoReports);
$("entriesMonth")?.addEventListener("change",()=>{entriesPage=1;renderOdoReports()});
$("entriesVehicle")?.addEventListener("change",()=>{entriesPage=1;renderOdoReports()});
$("odometerHistoryPager")?.addEventListener("click",e=>{const b=e.target.closest("[data-entries-page]");if(!b||b.disabled)return;entriesPage=Number(b.dataset.entriesPage);renderOdoReports()});
$("reportPeriodButtons")?.addEventListener("click",e=>{const b=e.target.closest("[data-report-period]");if(!b)return;reportPeriod=b.dataset.reportPeriod;document.querySelectorAll("#reportPeriodButtons [data-report-period]").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));renderOdoReports()});
async function loadOdoEntries(){
 const client=backend?.client;
 if(!client){$("odometerHistory").innerHTML='<p class="hint">Entre novamente para conectar ao banco.</p>';return}
 $("odometerHistory").innerHTML='<p class="hint">Carregando lançamentos…</p>';
 try{
  const pageSize=1000,maxRows=100000;
  const allRows=[];
  for(let offset=0;offset<maxRows;offset+=pageSize){
   const {data,error}=await client.from("odometer_entries")
    .select("*")
    .order("entry_date",{ascending:false})
    .order("created_at",{ascending:false})
    .range(offset,offset+pageSize-1);
   if(error)throw error;
   const batch=data||[];
   allRows.push(...batch);
   if(batch.length<pageSize)break;
  }
  odometerEntries=allRows;
  renderOdoReports();
 }catch(error){
  console.error("Falha ao carregar histórico completo de odômetros:",error);
  $("odometerHistory").innerHTML='<p class="hint">Não foi possível carregar todo o histórico de odômetros. Verifique sua conexão, as permissões de leitura no Supabase e tente atualizar. Detalhe: '+esc(error.message||String(error))+'</p>';
 }
}
document.querySelectorAll("[data-fuel-tab]").forEach(b=>b.addEventListener("click",()=>{document.querySelectorAll("[data-fuel-tab]").forEach(x=>{x.classList.toggle("active",x===b);x.setAttribute("aria-selected",String(x===b))});document.querySelectorAll("[data-fuel-panel]").forEach(p=>p.classList.toggle("hidden",p.dataset.fuelPanel!==b.dataset.fuelTab))}));
$("odometerForm")?.addEventListener("input",()=>{const start=Number($("odoStart").value),end=Number($("odoEnd").value);$("odoLiveSummary").textContent=end>=start?"KM rodado: "+odoNum(end-start)+" km · Lucro líquido: "+odoMoney(Number($("odoRevenue").value)-Number($("odoFuel").value)):"O odômetro final não pode ser menor que o inicial."});
$("odometerForm")?.addEventListener("submit",async e=>{e.preventDefault();const form=e.currentTarget;setBusy(form,true);try{const start=Number($("odoStart").value),end=Number($("odoEnd").value);if(end<start)throw new Error("O odômetro final não pode ser menor que o inicial.");const client=backend?.client;if(!client)throw new Error("Sessão do Supabase não está pronta. Entre novamente.");const {error}=await client.from("odometer_entries").insert({entry_date:$("odoDate").value,vehicle_code:$("odoVehicle").value,odometer_start:start,odometer_end:end,deliveries_count:Number($("odoDeliveries").value),revenue:Number($("odoRevenue").value),fuel_cost:Number($("odoFuel").value),created_by:backend.profile?.id});if(error)throw error;form.reset();$("odoDate").value=new Date().toISOString().slice(0,10);$("odoDeliveries").value="0";notify("Lançamento salvo.");await loadOdoEntries()}catch(err){notify("Não foi possível salvar: "+(err.message||err))}finally{setBusy(form,false)}});
$("refreshOdometer")?.addEventListener("click",loadOdoEntries);
$("odoDate")?.setAttribute("value",new Date().toISOString().slice(0,10));
document.querySelector('[data-view="planilha-combustivel"]')?.addEventListener("click",loadOdoEntries);

/* Fechamento manual das taxas diárias, com consumo automático por tipo de veículo. */
const localDateKey = value => {const d=new Date(value);if(Number.isNaN(d.getTime()))return "";const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(d);const v=Object.fromEntries(p.map(x=>[x.type,x.value]));return v.year+"-"+v.month+"-"+v.day};
function completedJourneysForDay(day){return (journeys||[]).filter(j=>j.status==="finished"&&j.finished_at_server&&localDateKey(j.finished_at_server)===day)}
function journeyEfficiency(j){const type=String(j.vehicles?.vehicle_type||"").toLowerCase();return /car|carro|autom[oó]vel/.test(type)?Number($("dailyRatesCarEfficiency")?.value||10):Number($("dailyRatesMotoEfficiency")?.value||30)}
function journeyVehicleType(j){const type=String(j.vehicles?.vehicle_type||"").toLowerCase();return /car|carro|autom[oó]vel/.test(type)?"Carro":"Moto"}
/* Fechamento do dia: a prévia e o salvamento usam o mesmo cálculo (computeClosing).
   Jornadas de uso da loja ficam de fora; jornadas sem odômetro bloqueiam o fechamento;
   ao refazer um dia com jornadas novas, o total de taxas é redistribuído entre todas. */
let closedEntriesByJourney=new Map(),closuresByDay=new Map(),closingPendingDays=[],closingStatusLoaded=false;
const fmtDayBR=day=>new Date(day+"T12:00:00").toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"});
const hasValidOdometer=j=>j.odometer_start!=null&&j.odometer_start!==""&&Number(j.odometer_start)>0&&j.odometer_end!=null&&j.odometer_end!==""&&Number(j.odometer_end)>=Number(j.odometer_start);
function splitCents(total,count){const cents=Math.round(total*100),base=Math.floor(cents/count),extra=cents-base*count;return Array.from({length:count},(_,i)=>(base+(i<extra?1:0))/100)}
async function refreshClosingStatus(){
 const client=backend?.client;if(!client||!admin)return;
 const today=todayKeySP(),sinceDate=new Date(today+"T12:00:00");sinceDate.setDate(sinceDate.getDate()-60);
 const since=sinceDate.toISOString().slice(0,10);
 try{
  const [entriesRes,closuresRes]=await Promise.all([
   client.from("odometer_entries").select("id,journey_id,entry_date,revenue,fuel_cost,average_km_per_liter").not("journey_id","is",null).gte("entry_date",since),
   client.from("daily_journey_rates").select("*").gte("entry_date",since)
  ]);
  if(entriesRes.error)throw entriesRes.error;if(closuresRes.error)throw closuresRes.error;
  closedEntriesByJourney=new Map((entriesRes.data||[]).map(r=>[r.journey_id,r]));
  closuresByDay=new Map((closuresRes.data||[]).map(c=>[c.entry_date,c]));
  closingStatusLoaded=true;
 }catch(err){console.warn("YUP-ENTREGAS: não foi possível consultar os fechamentos",err);return}
 const byDay=new Map();
 journeys.filter(j=>j.status==="finished"&&j.finished_at_server&&j.journey_type!=="store_use"&&!closedEntriesByJourney.has(j.id)).forEach(j=>{const d=localDateKey(j.finished_at_server);if(d>=since&&d<today)byDay.set(d,(byDay.get(d)||0)+1)});
 closingPendingDays=[...byDay.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
 const nav=$("navClosingCount");
 if(nav){nav.hidden=!closingPendingDays.length;nav.textContent=closingPendingDays.length;nav.setAttribute("aria-label",closingPendingDays.length+" dias sem fechamento")}
 const alert=$("closingPending");
 if(alert){
  alert.hidden=!closingPendingDays.length;
  alert.innerHTML=closingPendingDays.length?'<svg class="ad-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/></svg><span><b>'+(closingPendingDays.length===1?"1 dia sem fechamento":closingPendingDays.length+" dias sem fechamento")+':</b> '+closingPendingDays.slice(-5).reverse().map(([d,n])=>'<button type="button" class="ad-link" data-closing-day="'+d+'">'+fmtDayBR(d)+'</button> ('+n+(n===1?" jornada":" jornadas")+')').join(", ")+(closingPendingDays.length>5?" e mais "+(closingPendingDays.length-5)+" dias anteriores":"")+'</span>':"";
 }
}
$("closingPending")?.addEventListener("click",e=>{const b=e.target.closest("[data-closing-day]");if(!b)return;$("dailyRatesDate").value=b.dataset.closingDay;renderDailyRatesPreview();$("dailyRatesFees")?.focus()});
function closingInputs(){return {day:$("dailyRatesDate")?.value||"",fees:Number($("dailyRatesFees")?.value),feesFilled:String($("dailyRatesFees")?.value||"").trim()!=="",price:Number($("dailyRatesFuelPrice")?.value||0),motoEff:Number($("dailyRatesMotoEfficiency")?.value||30),carEff:Number($("dailyRatesCarEfficiency")?.value||10)}}
function computeClosing(input){
 const all=completedJourneysForDay(input.day);
 const store=all.filter(j=>j.journey_type==="store_use"),list=all.filter(j=>j.journey_type!=="store_use");
 const invalid=list.filter(j=>!hasValidOdometer(j));
 const closure=closuresByDay.get(input.day)||null;
 const fresh=list.filter(j=>!closedEntriesByJourney.has(j.id)),already=list.filter(j=>closedEntriesByJourney.has(j.id));
 const effFor=j=>journeyVehicleType(j)==="Carro"?input.carEff:input.motoEff;
 const revenues=list.length&&input.fees>=0?splitCents(input.fees,list.length):[];
 const rows=list.map((j,i)=>{
  const km=hasValidOdometer(j)?Number(j.odometer_end)-Number(j.odometer_start):null;
  const stored=closedEntriesByJourney.get(j.id);
  const fuel=stored?Number(stored.fuel_cost||0):(km==null||!(effFor(j)>0)?null:Number((input.price/effFor(j)*km).toFixed(2)));
  const revenue=stored&&!fresh.length?Number(stored.revenue||0):(revenues[i]??0);
  return {j,km,eff:stored?Number(stored.average_km_per_liter)||effFor(j):effFor(j),fuel,revenue,status:km==null?"invalid":stored?"saved":"new"};
 });
 const mode=!list.length?"empty":invalid.length?"invalid":closure&&!fresh.length?"done":closure?"redo":"new";
 const totals=rows.reduce((a,r)=>({km:a.km+(r.km||0),fuel:a.fuel+(r.fuel||0),revenue:a.revenue+r.revenue}),{km:0,fuel:0,revenue:0});
 return {all,store,list,invalid,closure,fresh,already,rows,mode,totals};
}
function renderDailyRatesPreview(){
 const input=closingInputs(),info=$("dailyRatesDayInfo"),box=$("dailyRatesPreview"),tableBox=$("dailyRatesJourneys"),submit=$("dailyRatesSubmit");
 if(!box)return;
 if(!input.day){if(info)info.textContent="Selecione um dia.";box.innerHTML='<p class="hint">Selecione um dia com jornadas finalizadas.</p>';if(tableBox)tableBox.innerHTML="";if(submit)submit.disabled=true;return}
 const c=computeClosing(input);
 if(c.closure&&!input.feesFilled&&$("dailyRatesFees")){$("dailyRatesFees").value=Number(c.closure.total_delivery_fees||0).toFixed(2);return renderDailyRatesPreview()}
 if(info)info.textContent=c.all.length?c.list.length+(c.list.length===1?" jornada de entrega finalizada":" jornadas de entrega finalizadas")+(c.store.length?" · "+c.store.length+" de uso da loja (fica de fora)":""):"Nenhuma jornada finalizada neste dia.";
 const label=fmtDayBR(input.day);
 let note="";
 if(c.mode==="invalid")note='<p class="ad-note ad-note-bad">'+c.invalid.length+(c.invalid.length===1?" jornada está":" jornadas estão")+' sem odômetro válido ('+c.invalid.map(j=>"#"+(j.order_number||j.id.slice(0,6))).join(", ")+'). Corrija o odômetro antes de fechar o dia, senão o combustível sai errado.</p>';
 else if(c.mode==="done")note='<p class="ad-note ad-note-ok">Dia já fechado com '+c.list.length+' jornadas e '+money(c.closure.total_delivery_fees)+' em taxas. Nada novo para salvar.</p>';
 else if(c.mode==="redo")note='<p class="ad-note">Este dia já foi fechado com '+c.already.length+' jornada(s). Há '+c.fresh.length+' nova(s). Ao salvar, o total de taxas é dividido de novo entre as '+c.list.length+' jornadas e os ganhos já lançados são atualizados.</p>';
 const showValues=c.list.length&&c.mode!=="invalid";
 box.innerHTML=(showValues?'<dl class="ad-sum"><div><dt>Jornadas de entrega</dt><dd>'+c.list.length+'</dd></div><div><dt>Ganho por jornada</dt><dd>'+(input.feesFilled?money(input.fees/c.list.length):"—")+'</dd></div><div><dt>Km rodados</dt><dd>'+c.totals.km.toLocaleString("pt-BR",{maximumFractionDigits:1})+' km</dd></div><div><dt>Combustível estimado</dt><dd>'+money(c.totals.fuel)+'</dd></div><div class="ad-sum-total"><dt>Lucro do dia</dt><dd>'+(input.feesFilled||c.mode==="done"?money(c.totals.revenue-c.totals.fuel):"—")+'</dd></div></dl>':(c.list.length?"":'<p class="hint">Nenhuma jornada de entrega finalizada em '+label+'.</p>'))+note;
 if(submit){submit.disabled=!(c.mode==="new"||c.mode==="redo")||!input.feesFilled;submit.textContent=c.mode==="redo"?"Refazer fechamento de "+label:"Salvar fechamento de "+label}
 const sit={new:'<span class="ad-badge ad-b-open">Nova</span>',saved:'<span class="ad-badge ad-b-done">Já lançada</span>',invalid:'<span class="ad-badge ad-b-bad">Sem odômetro</span>'};
 if(tableBox)tableBox.innerHTML=c.all.length?'<table class="ad-table"><thead><tr><th scope="col">Jornada</th><th scope="col">Entregador</th><th scope="col">Veículo</th><th scope="col" class="n">Km</th><th scope="col" class="n">Consumo</th><th scope="col" class="n">Ganho</th><th scope="col" class="n">Combustível</th><th scope="col" class="n">Lucro</th><th scope="col">Situação</th></tr></thead><tbody>'+c.rows.map(r=>'<tr><td>#'+esc(r.j.order_number||r.j.id.slice(0,6))+'</td><td>'+esc(r.j.drivers?.full_name||"—")+'</td><td>'+esc(r.j.vehicles?.code||r.j.vehicles?.plate||"—")+' <small class="hint">'+journeyVehicleType(r.j)+'</small></td><td class="n">'+(r.km==null?"—":r.km.toLocaleString("pt-BR",{maximumFractionDigits:1}))+'</td><td class="n">'+r.eff+' km/L</td><td class="n">'+(input.feesFilled||r.status==="saved"?money(r.revenue):"—")+'</td><td class="n">'+(r.fuel==null?"—":money(r.fuel))+'</td><td class="n">'+(r.fuel==null||!(input.feesFilled||r.status==="saved")?"—":money(r.revenue-r.fuel))+'</td><td>'+sit[r.status]+'</td></tr>').join("")+c.store.map(j=>'<tr class="ad-row-muted"><td>#'+esc(j.order_number||j.id.slice(0,6))+'</td><td>'+esc(j.drivers?.full_name||"—")+'</td><td>'+esc(j.vehicles?.code||"—")+'</td><td class="n">'+(hasValidOdometer(j)?(Number(j.odometer_end)-Number(j.odometer_start)).toLocaleString("pt-BR"):"—")+'</td><td colspan="4" class="hint">Uso da loja: não entra no rateio</td><td><span class="ad-badge ad-b-muted">Fora</span></td></tr>').join("")+'</tbody></table>':'<p class="hint">As jornadas finalizadas do dia aparecem aqui.</p>';
}
$("dailyRatesDate")?.addEventListener("change",()=>{if($("dailyRatesFees"))$("dailyRatesFees").value="";renderDailyRatesPreview()});
["dailyRatesFees","dailyRatesFuelPrice","dailyRatesMotoEfficiency","dailyRatesCarEfficiency"].forEach(id=>$(id)?.addEventListener("input",renderDailyRatesPreview));
$("previewDailyRates")?.addEventListener("click",async()=>{try{await refresh();await refreshClosingStatus();renderDailyRatesPreview()}catch(e){notify("Não foi possível atualizar as jornadas: "+(e.message||e))}});
$("dailyJourneyRatesForm")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget;setBusy(form,true);
 try{
  const client=backend?.client;if(!client)throw new Error("Sessão do Supabase não está pronta. Entre novamente.");
  const input=closingInputs();
  if(!input.day||!input.feesFilled||input.fees<0||input.price<0||input.motoEff<=0||input.carEff<=0)throw new Error("Confira o dia, o total das taxas, o preço do litro e os consumos da moto e do carro.");
  await refresh();await refreshClosingStatus();
  if(!closingStatusLoaded)throw new Error("Não foi possível consultar os fechamentos já salvos. Tente de novo.");
  const c=computeClosing(input);
  if(c.mode==="empty")throw new Error("Não há jornadas de entrega finalizadas nesse dia.");
  if(c.mode==="invalid")throw new Error("Há jornadas sem odômetro válido. Corrija antes de fechar o dia.");
  if(c.mode==="done")throw new Error("Este dia já está fechado e não há jornadas novas.");
  const avgEff=Number((c.rows.reduce((s,r)=>s+r.eff,0)/c.rows.length).toFixed(2));
  if(!c.closure){
   const {error}=await client.from("daily_journey_rates").insert({entry_date:input.day,total_delivery_fees:input.fees,fuel_price_per_liter:input.price,average_km_per_liter:avgEff,journey_count:c.list.length,created_by:backend.profile?.id,updated_at:new Date().toISOString()});
   if(error)throw error;
  }else{
   const {error}=await client.from("daily_journey_rates").update({total_delivery_fees:input.fees,journey_count:c.list.length,updated_at:new Date().toISOString()}).eq("entry_date",input.day);
   if(error)throw error;
  }
  for(const r of c.rows){
   const stored=closedEntriesByJourney.get(r.j.id);
   if(stored){
    const {error}=await client.from("odometer_entries").update({revenue:r.revenue,daily_fees_total:input.fees}).eq("id",stored.id);if(error)throw error;
   }else{
    const payload={journey_id:r.j.id,entry_date:input.day,vehicle_code:r.j.vehicles?.code||r.j.vehicles?.plate||"N/D",odometer_start:Number(r.j.odometer_start),odometer_end:Number(r.j.odometer_end),deliveries_count:(deliveries||[]).filter(d=>d.journey_id===r.j.id&&d.status==="completed").length,revenue:r.revenue,fuel_cost:r.fuel,daily_fees_total:input.fees,fuel_price_per_liter:input.price,average_km_per_liter:r.eff,created_by:backend.profile?.id};
    const {error}=await client.from("odometer_entries").insert(payload);if(error)throw error;
   }
  }
  notify((c.mode==="redo"?"Fechamento refeito: ":"Fechamento salvo: ")+c.list.length+" jornadas, "+money(input.fees)+" em taxas ("+money(input.fees/c.list.length)+" por jornada).");
  await refreshClosingStatus();await loadOdoEntries();renderDailyRatesPreview();
 }catch(err){notify("Não foi possível fechar o dia: "+(err.message||err))}finally{setBusy(form,false);renderDailyRatesPreview()}
});
if($("dailyRatesDate")&&!$("dailyRatesDate").value){const y=new Date(todayKeySP()+"T12:00:00");y.setDate(y.getDate()-1);$("dailyRatesDate").value=y.toISOString().slice(0,10)}
renderDailyRatesPreview();
if(admin)refreshClosingStatus().then(()=>{if(closingPendingDays.length&&$("dailyRatesDate"))$("dailyRatesDate").value=closingPendingDays[0][0];renderDailyRatesPreview()});


function parseHistoricalCsv(text){
 const lines=String(text).replace(/^\uFEFF/,"").split(/\r?\n/).filter(x=>x.trim());
 if(lines.length<2)throw new Error("O arquivo não contém linhas de dados. Exporte a planilha como CSV e tente novamente.");
 const delimiter=(lines[0].match(/;/g)||[]).length>(lines[0].match(/,/g)||[]).length?";":",";
 const parseLine=line=>{const out=[];let cur="",quoted=false;for(let i=0;i<line.length;i++){const ch=line[i];if(ch==='"'&&line[i+1]==='"'&&quoted){cur+='"';i++}else if(ch==='"')quoted=!quoted;else if(ch===delimiter&&!quoted){out.push(cur.trim());cur=""}else cur+=ch}out.push(cur.trim());return out};
 const head=parseLine(lines[0]).map(x=>x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]/g,""));
 const aliases=[["data"],["semana"],["mes"],["kminicial"],["kmfinal"],["kmrodado"],["quantidadedeentregas","qtddeentregas","qtdentregas"],["ganhosr","ganhos"],["combustivelr","combustivel"],["veiculo"],["lucroliquidor","lucroliquido","lucro"]];
 const indexes=aliases.map(group=>head.findIndex(h=>group.includes(h)));
 if(indexes.some(x=>x<0))throw new Error("Cabeçalho incompatível. São necessárias 11 colunas: Data, Semana, Mês, Km Inicial, Km Final, Km Rodado, Qtd de Entregas, Ganhos (R$), Combustível (R$), Veículo e Lucro Líquido (R$).");
 const out=[],seen=new Set(),issues=[];
 const number=v=>{let s=String(v??"").trim().replace(/R\$/gi,"").replace(/\s/g,"");if(s==="-"||s==="")return NaN;if(s.includes(",")&&s.includes("."))s=s.replace(/\./g,"").replace(",",".");else if(s.includes(","))s=s.replace(",",".");const n=Number(s);return Number.isFinite(n)?n:NaN};
 lines.slice(1).forEach((line,ix)=>{
  const cells=parseLine(line);if(!cells.some(Boolean))return;
  const rawDate=(cells[indexes[0]]||"").replace(/^['"]|['"]$/g,"").trim();let date="";
  if(/^\d{4}-\d{2}-\d{2}$/.test(rawDate))date=rawDate;
  else {const m=rawDate.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);if(m)date=m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0")}
  const vals=indexes.map((j,k)=>k===0?date:cells[j]);
  const start=number(vals[3]),end=number(vals[4]),km=number(vals[5]),deliveriesRaw=String(vals[6]??"").trim(),quantityNumber=deliveriesRaw===""?0:number(deliveriesRaw),historicalPurpose=deliveriesRaw!==""&&!Number.isFinite(quantityNumber)?deliveriesRaw:"",deliveries=historicalPurpose?0:quantityNumber,revenue=number(vals[7]),fuel=number(vals[8]),vehicle=String(vals[9]||"").trim(),profit=number(vals[10]);
  if(!date||![start,end,km,revenue,fuel,profit].every(Number.isFinite)||(!historicalPurpose&&!Number.isFinite(deliveries))||!vehicle){issues.push("Linha "+(ix+2)+": data, números ou veículo inválido.");return}
  if(date<"2026-06-01"||date>new Date().toLocaleDateString("en-CA",{timeZone:"America/Sao_Paulo"})){issues.push("Linha "+(ix+2)+": data fora do período permitido (01/06/2026 até hoje).");return}
  if(end<start||Math.abs(end-start-km)>0.11){issues.push("Linha "+(ix+2)+": KM rodado não corresponde à diferença do odômetro.");return}
  const key=[date,vehicle,start,end,historicalPurpose||deliveries,Number(revenue).toFixed(2),Number(fuel).toFixed(2)].join("|");
  if(seen.has(key))return;seen.add(key);
  out.push({entry_date:date,vehicle_code:vehicle,odometer_start:start,odometer_end:end,deliveries_count:deliveries,historical_purpose:historicalPurpose||null,revenue:Number(revenue.toFixed(2)),fuel_cost:Number(fuel.toFixed(2)),created_by:backend.profile.id,historical_import_key:key,source_type:"historical",historical_driver:"Genérico (Histórico)",historical_week:Number(vals[1])||null,historical_month:Number(vals[2])||Number(date.slice(5,7)),historical_profit:Number(profit.toFixed(2))});
 });
 if(issues.length)throw new Error(issues.slice(0,8).join(" ")+(issues.length>8?" E mais "+(issues.length-8)+" problema(s).":""));
 if(!out.length)throw new Error("Nenhum registro válido foi encontrado. Verifique o cabeçalho e o separador do CSV.");
 return out;
}
function parseHistoricalXlsxRows(sheet){
 const matrix=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:"",blankrows:false});
 if(matrix.length<2)throw new Error("A planilha não contém linhas de dados.");
 const normalize=value=>String(value??"").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^a-z0-9]/g,"");
 const headers=matrix[0].map(normalize);
 const aliases=[["data"],["semana"],["mes"],["kminicial"],["kmfinal"],["kmrodado"],["quantidadedeentregas","qtddeentregas","qtdentregas"],["ganhosr","ganhosrs","ganhos"],["combustivelr","combustivelrs","combustivel"],["veiculo"],["lucroliquidor","lucroliquidors","lucroliquido","lucro"]];
 const indexes=aliases.map(group=>headers.findIndex(h=>group.includes(h)));
 if(indexes.some(i=>i<0))throw new Error("Cabeçalho incompatível. Confira as 11 colunas obrigatórias da planilha histórica.");
 const number=value=>{
  if(typeof value==="number")return Number.isFinite(value)?value:NaN;
  let s=String(value??"").trim().replace(/R\$/gi,"").replace(/\s/g,"");
  if(!s||s==="-")return NaN;
  if(s.includes(",")&&s.includes("."))s=s.replace(/\./g,"").replace(",",".");
  else if(s.includes(","))s=s.replace(",",".");
  const n=Number(s);return Number.isFinite(n)?n:NaN;
 };
 const dateValue=value=>{
  if(value instanceof Date&&!Number.isNaN(value.getTime()))return value.getFullYear()+"-"+String(value.getMonth()+1).padStart(2,"0")+"-"+String(value.getDate()).padStart(2,"0");
  if(typeof value==="number"&&Number.isFinite(value)){
   const d=new Date(Date.UTC(1899,11,30)+Math.floor(value)*86400000);
   return d.getUTCFullYear()+"-"+String(d.getUTCMonth()+1).padStart(2,"0")+"-"+String(d.getUTCDate()).padStart(2,"0");
  }
  const s=String(value??"").trim();
  if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;
  const m=s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})$/);
  if(m){let y=Number(m[3]);if(y<100)y+=y>=70?1900:2000;return y+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0")}
  return "";
 };
 const out=[],seen=new Set(),issues=[];
 matrix.slice(1).forEach((row,ix)=>{
  if(!row.some(v=>v!==""&&v!==null&&v!==undefined))return;
  const vals=indexes.map(i=>row[i]);
  const date=dateValue(vals[0]),start=number(vals[3]),end=number(vals[4]),km=number(vals[5]);
  const dr=String(vals[6]??"").trim(),quantityNumber=dr===""?0:number(vals[6]),historicalPurpose=dr!==""&&!Number.isFinite(quantityNumber)?dr:"",deliveries=historicalPurpose?0:quantityNumber;
  const revenue=number(vals[7]),fuel=number(vals[8]),vehicle=String(vals[9]??"").trim(),profit=number(vals[10]);
  if(!date||![start,end,km,revenue,fuel,profit].every(Number.isFinite)||(!historicalPurpose&&!Number.isFinite(deliveries))||!vehicle){issues.push("Linha "+(ix+2)+": data, números ou veículo inválido.");return}
  if(date<"2026-06-01"||date>new Date().toLocaleDateString("en-CA",{timeZone:"America/Sao_Paulo"})){issues.push("Linha "+(ix+2)+": data fora do período permitido (01/06/2026 até hoje).");return}
  if(end<start||Math.abs(end-start-km)>0.11){issues.push("Linha "+(ix+2)+": KM rodado não corresponde à diferença do odômetro.");return}
  const key=[date,vehicle,start,end,historicalPurpose||deliveries,Number(revenue).toFixed(2),Number(fuel).toFixed(2)].join("|");
  if(seen.has(key))return;seen.add(key);
  out.push({entry_date:date,vehicle_code:vehicle,odometer_start:start,odometer_end:end,deliveries_count:deliveries,historical_purpose:historicalPurpose||null,revenue:Number(revenue.toFixed(2)),fuel_cost:Number(fuel.toFixed(2)),created_by:backend.profile.id,historical_import_key:key,source_type:"historical",historical_driver:"Genérico (Histórico)",historical_week:Number(vals[1])||null,historical_month:Number(vals[2])||Number(date.slice(5,7)),historical_profit:Number(profit.toFixed(2))});
 });
 if(issues.length)throw new Error(issues.slice(0,8).join(" ")+(issues.length>8?" E mais "+issues.length+" problema(s).":""));
 if(!out.length)throw new Error("Nenhum registro válido encontrado no período de 01/06/2026 até hoje.");
 return out;
}
$("historicalImportFile")?.addEventListener("change",async e=>{
 const file=e.target.files?.[0];historicalImportRows=[];$("historicalImportButton").disabled=true;$("historicalImportPreview").innerHTML="";
 if(!file)return;
 try{let text;if(/\.xlsx?$/i.test(file.name)){if(!window.XLSX)throw new Error("Biblioteca Excel não carregou. Atualize a página e tente novamente.");const workbook=XLSX.read(await file.arrayBuffer(),{type:"array",cellDates:true});const firstSheet=workbook.Sheets[workbook.SheetNames[0]];if(!firstSheet)throw new Error("O arquivo Excel não contém nenhuma aba.");historicalImportRows=parseHistoricalXlsxRows(firstSheet);}else{text=await file.text();}if(!/\.xlsx?$/i.test(file.name))historicalImportRows=parseHistoricalCsv(text);const commercialRows=historicalImportRows.filter(r=>!odoIsStoreUse(r)),storeUseRows=historicalImportRows.filter(odoIsStoreUse),totalKm=commercialRows.reduce((sum,r)=>sum+Number(r.odometer_end-r.odometer_start),0),totalDeliveries=commercialRows.reduce((sum,r)=>sum+Number(r.deliveries_count),0),totalRevenue=commercialRows.reduce((sum,r)=>sum+Number(r.revenue),0),totalFuel=commercialRows.reduce((sum,r)=>sum+Number(r.fuel_cost),0),totalProfit=commercialRows.reduce((sum,r)=>sum+Number(r.historical_profit),0),vehicles=[...new Set(historicalImportRows.map(r=>r.vehicle_code))];$("historicalImportStatus").textContent=historicalImportRows.length+" registro(s) válido(s). Revise o resumo e confirme para gravar no banco.";const rows=historicalImportRows.slice(0,8);$("historicalImportPreview").innerHTML='<div class="historical-import-summary"><div><span>Registros</span><strong>'+historicalImportRows.length+'</strong></div><div><span>Uso interno</span><strong>'+storeUseRows.length+'</strong></div><div><span>KM comerciais</span><strong>'+odoNum(totalKm)+' km</strong></div><div><span>Entregas</span><strong>'+totalDeliveries+'</strong></div><div><span>Ganhos</span><strong>'+odoMoney(totalRevenue)+'</strong></div><div><span>Combustível</span><strong>'+odoMoney(totalFuel)+'</strong></div><div><span>Lucro líquido da planilha</span><strong>'+odoMoney(totalProfit)+'</strong></div><div><span>Veículos</span><strong>'+vehicles.map(esc).join(", ")+'</strong></div></div>'+'<table><thead><tr><th>Data</th><th>Veículo</th><th>KM</th><th>Entregas / finalidade</th><th>Ganhos</th><th>Combustível</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+r.entry_date+'</td><td>'+esc(r.vehicle_code)+'</td><td>'+odoNum(r.odometer_end-r.odometer_start)+'</td><td>'+(odoIsStoreUse(r)?esc(r.historical_purpose):r.deliveries_count)+'</td><td>'+odoMoney(r.revenue)+'</td><td>'+odoMoney(r.fuel_cost)+'</td></tr>').join("")+'</tbody></table>'+(historicalImportRows.length>8?'<p class="hint">Prévia das primeiras 8 linhas de '+historicalImportRows.length+'.</p>':"");$("historicalImportButton").disabled=!admin||!historicalImportRows.length}catch(err){$("historicalImportStatus").textContent="Falha na validação: "+err.message;historicalImportRows=[]}
});
$("historicalImportButton")?.addEventListener("click",async()=>{
 if(!admin||!historicalImportRows.length)return;
 const totalRevenue=historicalImportRows.reduce((sum,r)=>sum+Number(r.revenue),0),totalFuel=historicalImportRows.reduce((sum,r)=>sum+Number(r.fuel_cost),0),totalProfit=historicalImportRows.reduce((sum,r)=>sum+Number(r.historical_profit),0);
 if(!confirm("Confirmar importação de "+historicalImportRows.length+" registros históricos?\\nGanhos: "+odoMoney(totalRevenue)+"\\nCombustível: "+odoMoney(totalFuel)+"\\nLucro líquido informado: "+odoMoney(totalProfit)+"\\nRegistros já importados serão ignorados.") )return;
 const button=$("historicalImportButton");button.disabled=true;
 try{const client=backend?.client;if(!client)throw new Error("Supabase não conectado.");
  let inserted=0;
  for(let offset=0;offset<historicalImportRows.length;offset+=250){
   const batch=historicalImportRows.slice(offset,offset+250);
   const {data,error}=await client.from("odometer_entries").upsert(batch,{onConflict:"historical_import_key",ignoreDuplicates:true}).select("id");
   if(error)throw error;
   inserted+=(data||[]).length;
   $("historicalImportStatus").textContent="Enviando ao Supabase… "+Math.min(offset+batch.length,historicalImportRows.length)+" de "+historicalImportRows.length+" registros verificados.";
  }
  const verifiedKeys=new Set();
  for(let offset=0;offset<historicalImportRows.length;offset+=250){
   const keys=historicalImportRows.slice(offset,offset+250).map(r=>r.historical_import_key);
   const {data,error}=await client.from("odometer_entries").select("historical_import_key").in("historical_import_key",keys);
   if(error)throw error;
   (data||[]).forEach(r=>{if(r.historical_import_key)verifiedKeys.add(r.historical_import_key)});
   $("historicalImportStatus").textContent="Conferindo gravação no Supabase… "+Math.min(offset+keys.length,historicalImportRows.length)+" de "+historicalImportRows.length+" chaves verificadas.";
  }
  const verified=historicalImportRows.filter(r=>verifiedKeys.has(r.historical_import_key)).length;
  if(verified<historicalImportRows.length)throw new Error("O Supabase confirmou apenas "+verified+" de "+historicalImportRows.length+" registros. A importação não será marcada como concluída; confira as permissões RLS e a migração.");
  await loadOdoEntries();
  $("historicalImportStatus").textContent="GRAVAÇÃO CONFIRMADA NO SUPABASE: "+verified+" de "+historicalImportRows.length+" registros históricos localizados. "+inserted+" inserido(s) nesta operação; "+(verified-inserted)+" já existiam.";
  notify("Gravação confirmada no Supabase: "+verified+" registros localizados. "+inserted+" novo(s); "+(verified-inserted)+" já existente(s). Relatórios atualizados.");
 }catch(err){$("historicalImportStatus").textContent="Não foi possível importar: "+(err.message||err);button.disabled=false}
});
