import {chart} from './charts.js';
const $ = id => document.getElementById(id);
const labels = {
  pages:'Total pages',fast:'Fast capacity',slow:'Slow capacity',accesses:'Accesses',page_size:'Page size (B)',
  fast_ns:'Fast latency (ns)',slow_ns:'Slow latency (ns)',migration_ns:'Migration (ns/page)',
  bandwidth:'Bandwidth (B/ns, 0 off)',sample:'Sample every N accesses',batch:'Samples per batch',
  frequency_period:'Frequency cooling (samples)',momentum_period:'Momentum cooling (samples)',
  momentum_threshold:'Momentum threshold',second_interval:'Second chance (accesses)',second_chance:'Second chance (0/1)',
  promo:'Promotion watermark',demote:'Demotion target',shift:'Shift after access',hashes:'Hash functions',
  counters:'Frequency slots (0 auto)',momentum_min:'Minimum momentum slots',seed:'Seed',error:'Filter sizing p',
  skew:'Zipf skew',workload:'Workload',algorithm:'Algorithm'
};
const algorithms={blocked:'HybridTier · blocked CBF',standard:'HybridTier · standard CBF',exact:'HybridTier · exact',
  frequency:'Frequency only',momentum:'Momentum only',lru:'LRU',static:'Static placement'};
const workloads={dynamic:'Dynamic hot set',static:'Static hot set',uniform:'Uniform',zipf:'Zipfian',
  sequential:'Sequential',bursty:'Bursty',trace:'CSV trace'};
const input = {};
const number = new Intl.NumberFormat(undefined,{maximumFractionDigits:4});
const fmt = n => n==null ? '—' : number.format(n);
const say = message => $('status').textContent = message;
let trace, traceRows=0, run, runConfig, index=0, timer, selected, revision=0, busy=false, benchBusy=false;
let benchmarks, autoplay=false;
let migrationsByPage = new Map();
const glossary={
  'Virtual memory':'A process sees an address space that the OS and hardware map onto physical memory.',
  'Memory pages':'Fixed-size units of virtual memory mapping. This simulator stores page metadata rather than page contents.',
  'Memory tiering':'Placement of pages across memory with different latency, bandwidth, or capacity.',
  'CXL memory':'Memory attached through Compute Express Link, accessible by the host CPU.',
  'NUMA':'Memory access time depends on the processor and the memory node that owns the data.',
  'Hot and cold pages':'Hot pages have frequent or intense accesses. Cold pages receive comparatively little traffic.',
  'Access frequency':'A history of sampled accesses that decays slowly.',
  'Access momentum':'A second access count that cools quickly to reveal short-term bursts.',
  'Exponential decay and cooling':'Each cooling pass halves prior counts, so older samples steadily lose influence.',
  'Counting Bloom filter':'Hash addresses into shared counters and use their minimum as an estimate.',
  'Blocked Counting Bloom filter':'Map every counter for a key into a single cache-line-sized block.',
  'Page promotion':'Move a page into the fast tier. A full tier may need a coordinated swap.',
  'Page demotion':'Move a page into the slow tier to make room for hotter pages.',
  'Second chance':'Save a historical score and revisit the page before evicting it.',
  'Metadata overhead':'Storage occupied by the policy’s counters, queues, page state, and tracking records.',
  'Spatial locality':'Fetching a cache line also fetches neighboring bytes. Blocking places related counters together.',
  'PEBS sampling':'Intel hardware can record selected events with address information. Here C++ samples a software trace.'
};
function definitionList(node, items){
  node.replaceChildren();
  for(const [key,value] of items){
    const label=document.createElement('dt'), datum=document.createElement('dd');
    label.textContent=key;datum.textContent=value;node.append(label,datum);
  }
}
function options(node, values) {
  node.replaceChildren();
  for(const [value,name] of Object.entries(values)) node.add(new Option(name,value));
}
function fill(defaults){
  const primary=['workload','algorithm','pages','page_size','fast','slow','accesses','shift','seed'];
  for(const key of [...primary,...Object.keys(labels).filter(item=>!primary.includes(item))]){
    const label=document.createElement('label');
    label.textContent=labels[key];
    const values=key==='algorithm'?algorithms:key==='workload'?workloads:null;
    const field=document.createElement(values?'select':'input');
    if(values) options(field,values);
    else {field.type='number';field.step=['error','skew'].includes(key)?'any':'1';field.min=0;field.required=true;}
    field.value=defaults[key];
    input[key]=field;
    label.append(field);
    $(primary.includes(key)?'primary':'advanced').append(label);
  }
  $('start').disabled=false;$('benchmark').disabled=false;
}
function config(){
  if(!$('config').reportValidity()) throw Error('Check the configuration fields.');
  return Object.fromEntries(Object.entries(input).map(([k,v])=>[k,v.tagName==='SELECT'?v.value:v.valueAsNumber]));
}
async function api(path, data, form=false){
  const response=await fetch(path,data===undefined?{}:{method:'POST',
    headers:form?{}:{'Content-Type':'application/json'},body:form?data:JSON.stringify(data)});
  const result=await response.json();
  if(!response.ok) throw Error(result.error || 'Request failed.');
  return result;
}
function updateControls(){
  const ended=!run || index>=run.frames.length-1;
  $('pause').disabled=!autoplay;
  $('resume').disabled=ended || autoplay;
  $('step').disabled=ended || autoplay;
}
function stop(){
  clearTimeout(timer);
  autoplay=false;
  updateControls();
}
function play(){
  if(!run || index>=run.frames.length-1){stop();return;}
  autoplay=true;updateControls();
  timer=setTimeout(()=>{
    index++;render();
    play();
  },Number($('speed').value));
}
const messages = ['Fast hit ratio','Mean latency','Promotions','Demotions','Policy metadata','Accesses'];
function cards(values){
  $('cards').replaceChildren(...messages.map((name,i)=>{
    const item=document.createElement('article'), label=document.createElement('small'), value=document.createElement('strong');
    item.className='panel card';label.textContent=name;value.textContent=values?.[i]??'—';
    item.append(label,value);return item;
  }));
}
function list(node,items){
  node.replaceChildren(...items.map(value=>{const row=document.createElement('li');row.textContent=value;return row;}));
}
function textEvent(event){
  return `#${fmt(event.at)} · ${event.kind.replaceAll('_',' ')}${event.page<0?'':` · p${event.page}`} · ${event.reason}`;
}
function render(){
  const f=run.frames[index], started=index>0;
  const frameData=run.frames.slice(0,index+1);
  const events=[];
  for(let i=index-1;i>=0 && events.length<32;i--){
    const batch=run.frames[i].following;
    for(let j=batch.length-1;j>=0 && events.length<32;j--) events.push(batch[j]);
  }
  const result=run.metrics;
  $('position').textContent=`${fmt(f.at)} / ${fmt(result.accesses)} accesses`;
  cards([started?fmt(100*f.hit_ratio)+'%':'—',started?fmt(f.latency_ns)+' ns':'—',
    fmt(f.promotions),fmt(f.demotions),fmt(result.policy_bytes)+' B',fmt(f.at)]);
  $('fastCount').textContent=`${fmt(f.fast)} / ${fmt(runConfig.fast)} pages`;
  $('slowCount').textContent=`${fmt(f.slow)} / ${fmt(runConfig.slow)} pages`;
  const cells=[[],[]];
  for(const row of f.pages){
    const [id,fast,, ,chance,moved,hot]=row;
    const cell=document.createElement('button');
    const recent=started && Math.abs(moved)>run.frames[index-1].at;
    const tone=recent?(moved>0?'promoted':'demoted'):chance?'chance':hot?'hot':'cold';
    cell.className='cell '+tone;cell.textContent=id;cell.title=`Page ${id} · ${tone}`;
    cell.setAttribute('aria-pressed',id===selected);
    cell.onclick=()=>{selected=id;$('page').value=id;render();};
    cells[fast].push(cell);
  }
  $('fast').replaceChildren(...cells[1]);$('slow').replaceChildren(...cells[0]);
  const page=f.pages.find(row=>row[0]===selected);
  if(page){
    const history=[];
    const migrations=migrationsByPage.get(selected)??[];
    for(let i=migrations.length-1;i>=0 && history.length<30;i--)
      if(migrations[i].at<=f.at) history.push(migrations[i]);
    definitionList($('inspect'),[
      ['Page',selected],['Virtual address','0x'+(selected*runConfig.page_size).toString(16)],
      ['Page size',fmt(runConfig.page_size)+' B'],['Tier',page[1]?'Fast · DRAM':'Slow · CXL'],
      ['Frequency estimate',page[2]],['Momentum estimate',page[3]],['Classification',page[6]?'Hot':'Cold'],
      ['Second chance',page[4]?'Pending':'—'],['Last migration',history[0]?.reason??'—']
    ]);
    list($('history'),history.slice(0,30).map(textEvent));
  }
  list($('events'),events.slice(0,32).map(textEvent));
  const timeline=$('timeline');timeline.replaceChildren();
  const timeSeries=(name,key,scale=1,frames=frameData)=>({name,points:frames.map(row=>[row.at,row[key]*scale])});
  chart(timeline,'Fast-tier hit ratio (%)',[timeSeries('Window hit ratio','hit_ratio',100,frameData.slice(1))],run.shift);
  chart(timeline,'Mean modeled latency (ns)',[timeSeries('Window mean','latency_ns',1,frameData.slice(1))],run.shift);
  chart(timeline,'Tier occupancy (pages)',[timeSeries('DRAM','fast'),timeSeries('CXL','slow')],run.shift);
  chart(timeline,'Migrations (cumulative)',[timeSeries('Promotions','promotions'),timeSeries('Demotions','demotions')],run.shift);
  if(run.shift)chart(timeline,'Adaptation to new hot set (%)',[timeSeries('New set in DRAM','phase_coverage',100)],run.shift);
  chart(timeline,`Page ${selected} tracker estimates`,[2,3].map((key,i)=>({
    name:i?'Momentum':'Frequency',points:frameData.map(row=>[row.at,row.pages.find(p=>p[0]===selected)?.[key]])
  })),run.shift);
  definitionList($('metrics'),index===run.frames.length-1
    ? Object.entries(result).map(([key,value])=>[key.replaceAll('_',' '),typeof value==='number'?fmt(value):value??'—'])
    : [['Status','Available when playback reaches the final frame']]);
  updateControls();
}
function clearPlayback(){
  stop();run=undefined;index=0;migrationsByPage.clear();$('position').textContent='Awaiting a run';
  $('page').disabled=true;$('page').replaceChildren();
  for(const id of ['fast','slow','events','inspect','history','timeline','metrics'])$(id).replaceChildren();
  $('fastCount').textContent='—';$('slowCount').textContent='—';cards();updateControls();
}
$('config').onsubmit=async event=>{
  event.preventDefault();
  const token=++revision;
  clearPlayback();busy=true;$('start').disabled=true;say('Computing C++ simulation…');
  try{
    const settings=config();
    const payload=await api('/api/simulation/start',{config:settings,trace});
    if(token!==revision)return;
    run=payload;runConfig=settings;
    const visible = new Set(run.frames[0].pages.map(page=>page[0]));
    for(const frame of run.frames) for(const e of frame.following){
      if(!visible.has(e.page) || (e.kind!=='promote' && e.kind!=='demote'))continue;
      if(!migrationsByPage.has(e.page)) migrationsByPage.set(e.page,[]);
      migrationsByPage.get(e.page).push(e);
    }
    selected=run.frames[0].pages[0][0];
    options($('page'),Object.fromEntries(run.frames[0].pages.map(page=>[page[0],page[0]])));
    $('page').disabled=false;say('Playback ready. Step advances one recorded frame.');
    render();play();
  }catch(error){if(token===revision)say(error.message);}
  finally{busy=false;$('start').disabled=benchBusy;}
};
$('pause').onclick=stop;$('resume').onclick=play;
$('step').onclick=()=>{if(run && index<run.frames.length-1){stop();index++;render();}};
$('speed').onchange=()=>{if(autoplay){stop();play();}};
$('reset').onclick=()=>{++revision;clearPlayback();say('Playback reset.');};
$('page').onchange=()=>{selected=Number($('page').value);render();};
$('trace').onchange=async ()=>{
  const file=$('trace').files[0];
  if(!file){trace=undefined;return;}
  const body=new FormData();body.append('file',file);
  try{
    const data=await api('/api/trace/upload',body,true);
    trace=data.trace;traceRows=data.rows;input.workload.value='trace';input.accesses.value=traceRows;
    say(`Loaded ${fmt(traceRows)} trace accesses.`);
  }catch(error){trace=undefined;say(error.message);}
};
for(const tab of document.querySelectorAll('[data-tab]'))tab.onclick=()=>{
  for(const other of document.querySelectorAll('[data-tab]')){
    const active=other===tab;
    other.classList.toggle('active',active);other.setAttribute('aria-current',active?'page':'false');
    $(other.dataset.tab).classList.toggle('hidden',!active);
  }
};
function renderComparison(){
  const container=$('comparison');container.replaceChildren();
  const runSeries=(key,scale=1)=>benchmarks.map(r=>({name:algorithms[r.algorithm],
    points:r.series.filter(frame=>frame.at>0).map(f=>[f.at,f[key]*scale])}));
  chart(container,'Modeled latency over time (ns)',runSeries('latency_ns'),benchmarks[0].shift);
  if(benchmarks[0].shift)chart(container,'Hot-set adaptation (%)',runSeries('phase_coverage',100),benchmarks[0].shift);
  const bars=(key,rows=benchmarks)=>rows.map((r,i)=>({name:algorithms[r.algorithm],bar:true,points:[[i+1,r.metrics[key]]]}));
  chart(container,'Total policy metadata (B)',bars('policy_bytes'));
  chart(container,'CBF locality (logical lines)',bars('metadata_lines',benchmarks.filter(r=>['standard','blocked'].includes(r.algorithm))));
  const keys=['algorithm','hit_ratio','average_ns','migration_cost_ns','policy_bytes','adaptation_accesses','execution_ms'];
  $('results').replaceChildren();
  const header=$('results').createTHead().insertRow();
  for(const key of keys){const th=document.createElement('th');th.textContent=key.replaceAll('_',' ');header.append(th);}
  const body=$('results').createTBody();
  for(const r of benchmarks){
    const row=body.insertRow();
    for(const key of keys)row.insertCell().textContent=key==='algorithm'?algorithms[r.algorithm]:fmt(r.metrics[key]);
  }
}
$('benchmark').onclick=async ()=>{
  if(busy){say('A simulation is still computing.');return;}
  benchBusy=true;$('benchmark').disabled=true;$('start').disabled=true;say('Comparing seven C++ policies…');
  try{
    benchmarks=(await api('/api/benchmark',{config:config(),trace})).runs;
    renderComparison();$('exportJson').disabled=false;$('exportCsv').disabled=false;
    say('Benchmark complete. JSON and CSV exports are ready.');
  }catch(error){say(error.message);}
  finally{benchBusy=false;$('benchmark').disabled=false;$('start').disabled=false;}
};
function download(name,contents,type){
  const link=document.createElement('a'), url=URL.createObjectURL(new Blob([contents],{type}));
  link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('exportJson').onclick=()=>download('hybridtier-comparison.json',JSON.stringify(benchmarks,null,2),'application/json');
$('exportCsv').onclick=()=>{
  const keys=Object.keys(benchmarks[0].metrics);
  download('hybridtier-comparison.csv',['algorithm,'+keys.join(','),...benchmarks.map(r=>
    [r.algorithm,...keys.map(key=>r.metrics[key]??'')].join(','))].join('\n'),'text/csv');
};
$('demo').onsubmit=async event=>{
  event.preventDefault();
  const values=Object.fromEntries(new FormData(event.target));
  try{
    const payload=await api('/api/bloom/demo',{type:values.type,page:Number(values.page),
      increments:Number(values.increments),coolings:Number(values.coolings)});
    $('demoInfo').textContent=`Hash positions ${payload.positions.join(' · ')} · ${payload.bytes} bytes allocated`;
    list($('demoSteps'),payload.steps.map(step=>`${step.operation} → [${step.counters.join(', ')}] → GET ${step.get}`));
  }catch(error){$('demoInfo').textContent=error.message;}
};
cards();definitionList($('glossary'),Object.entries(glossary));
try{fill(await api('/api/default-config'));say('Ready to simulate. The default workload changes its hot set halfway through.');}
catch(error){say(error.message);}

