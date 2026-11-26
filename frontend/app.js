import {chart, clearChartInstances} from './charts.js';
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

const algorithms = {
  blocked:'HybridTier · blocked CBF',
  lru:'LRU',
  frequency:'Frequency only',
  momentum:'Momentum only'
};

const allAlgorithms = {
  blocked:'HybridTier · blocked CBF',
  standard:'HybridTier · standard CBF',
  exact:'HybridTier · exact',
  frequency:'Frequency only',
  momentum:'Momentum only',
  lru:'LRU',
  static:'Static placement'
};

const workloads = {
  dynamic:'Dynamic hot set',
  zipf:'Zipfian',
  uniform:'Uniform',
  sequential:'Sequential',
  bursty:'Bursty',
  static:'Static hot set'
};

const input = {};
const number = new Intl.NumberFormat(undefined, {maximumFractionDigits: 4});
const fmt = n => n == null ? '—' : number.format(n);
const say = message => $('status').textContent = message;

let trace, traceRows = 0, run, runConfig, index = 0, timer, selected, revision = 0, busy = false, benchBusy = false;
let benchmarks, autoplay = false;
let migrationsByPage = new Map();
let presetsData = {};

const glossary = {
  'Virtual memory': 'A process sees an address space that the OS and hardware map onto physical memory.',
  'Memory pages': 'Fixed-size units of virtual memory mapping. This simulator stores page metadata rather than page contents.',
  'Memory tiering': 'Placement of pages across memory with different latency, bandwidth, or capacity.',
  'CXL memory': 'Memory attached through Compute Express Link, accessible by the host CPU.',
  'NUMA': 'Memory access time depends on the processor and the memory node that owns the data.',
  'Hot and cold pages': 'Hot pages have frequent or intense accesses. Cold pages receive comparatively little traffic.',
  'Access frequency': 'A history of sampled accesses that decays slowly.',
  'Access momentum': 'A second access count that cools quickly to reveal short-term bursts.',
  'Exponential decay and cooling': 'Each cooling pass halves prior counts, so older samples steadily lose influence.',
  'Counting Bloom filter': 'Hash addresses into shared counters and use their minimum as an estimate.',
  'Blocked Counting Bloom filter': 'Map every counter for a key into a single cache-line-sized block.',
  'Page promotion': 'Move a page into the fast tier. A full tier may need a coordinated swap.',
  'Page demotion': 'Move a page into the slow tier to make room for hotter pages.',
  'Second chance': 'Save a historical score and revisit the page before evicting it.',
  'Metadata overhead': 'Storage occupied by the policy’s counters, queues, page state, and tracking records.',
  'Spatial locality': 'Fetching a cache line also fetches neighboring bytes. Blocking places related counters together.',
  'PEBS sampling': 'Intel hardware can record selected events with address information. Here C++ samples a software trace.'
};

function definitionList(node, items) {
  node.replaceChildren();
  for (const [key, value] of items) {
    const label = document.createElement('dt'), datum = document.createElement('dd');
    label.textContent = key;
    datum.textContent = value;
    node.append(label, datum);
  }
}

function options(node, values) {
  node.replaceChildren();
  for (const [value, name] of Object.entries(values)) node.add(new Option(name, value));
}

function applyPreset(name) {
  const p = presetsData[name];
  if (!p) return;
  for (const [k, v] of Object.entries(p.config)) {
    if (input[k]) input[k].value = v;
  }
}

function fill(defaults) {
  const primary = ['algorithm', 'workload', 'accesses', 'fast', 'slow_ns', 'migration_ns', 'sample'];
  for (const key of [...primary, ...Object.keys(labels).filter(item => !primary.includes(item))]) {
    const label = document.createElement('label');
    label.textContent = labels[key];
    const values = key === 'algorithm' ? algorithms : key === 'workload' ? workloads : null;
    const field = document.createElement(values ? 'select' : 'input');
    if (values) options(field, values);
    else {
      field.type = 'number';
      field.step = ['error', 'skew'].includes(key) ? 'any' : '1';
      field.min = 0;
      field.required = true;
    }
    field.value = defaults[key];
    field.oninput = () => { if ($('preset')) $('preset').value = 'custom'; };
    input[key] = field;
    label.append(field);
    $(primary.includes(key) ? 'primary' : 'advanced').append(label);
  }
  if ($('preset')) $('preset').onchange = () => { applyPreset($('preset').value); };
  $('start').disabled = false;
  $('benchmark').disabled = false;
}

function config() {
  if (!$('config').reportValidity()) throw Error('Check the configuration fields.');
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v.tagName === 'SELECT' ? v.value : v.valueAsNumber]));
}

async function api(path, data, form = false) {
  const response = await fetch(path, data === undefined ? {} : {
    method: 'POST',
    headers: form ? {} : {'Content-Type': 'application/json'},
    body: form ? data : JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Request failed.');
  return result;
}

function updateControls() {
  const ended = !run || index >= run.frames.length - 1;
  $('pause').disabled = !autoplay;
  $('resume').disabled = ended || autoplay;
  $('step').disabled = ended || autoplay;
  if ($('scrubber')) {
    $('scrubber').disabled = !run;
    if (run) {
      $('scrubber').max = run.frames.length - 1;
      $('scrubber').value = index;
    } else {
      $('scrubber').max = 0;
      $('scrubber').value = 0;
    }
  }
}

function stop() {
  clearTimeout(timer);
  autoplay = false;
  updateControls();
}

function play() {
  if (!run || index >= run.frames.length - 1) {
    stop();
    return;
  }
  autoplay = true;
  updateControls();
  timer = setTimeout(() => {
    index++;
    render();
    play();
  }, Number($('speed').value));
}

const messages = ['Fast Hit Ratio', 'Effective AMAT', 'Total Migrations', 'Policy Metadata'];
function cards(values) {
  $('cards').replaceChildren(...messages.map((name, i) => {
    const item = document.createElement('article'), label = document.createElement('small'), value = document.createElement('strong');
    item.className = 'card';
    label.textContent = name;
    value.textContent = values?.[i] ?? '—';
    item.append(label, value);
    return item;
  }));
}

function listEvents(node, items) {
  node.replaceChildren(...items.map(ev => {
    const row = document.createElement('li');
    const badge = document.createElement('span');
    badge.className = 'badge ' + ev.badgeClass;
    badge.textContent = ev.badge;
    const desc = document.createElement('span');
    desc.textContent = ev.text;
    row.append(badge, desc);
    return row;
  }));
}

function textEvent(event) {
  const kind = event.kind.toLowerCase();
  let badgeClass = 'badge-sample';
  if (kind.includes('promote')) badgeClass = 'badge-promote';
  else if (kind.includes('demote')) badgeClass = 'badge-demote';
  else if (kind.includes('cool')) badgeClass = 'badge-cool';
  else if (kind.includes('shift')) badgeClass = 'badge-shift';

  return {
    badge: event.kind.replaceAll('_', ' ').toUpperCase(),
    badgeClass,
    text: `#${fmt(event.at)}${event.page < 0 ? '' : ` · p${event.page}`} · ${event.reason}`
  };
}

function render() {
  if (!run || !run.frames || !run.frames[index]) return;
  const f = run.frames[index], started = index > 0;
  const frameData = run.frames.slice(0, index + 1);
  const events = [];
  for (let i = index - 1; i >= 0 && events.length < 30; i--) {
    const batch = run.frames[i].following;
    for (let j = batch.length - 1; j >= 0 && events.length < 30; j--) events.push(batch[j]);
  }
  const result = run.metrics;
  $('position').textContent = `${fmt(f.at)} / ${fmt(result.accesses)} accesses`;

  const effectiveAmat = started && f.at > 0
    ? fmt((f.latency_ns * f.at + (f.promotions + f.demotions) * (runConfig.migration_ns || 0)) / f.at) + ' ns'
    : '—';
  const totalMigs = fmt(f.promotions + f.demotions);
  const metadataKb = fmt((result.policy_bytes || 0) / 1024) + ' KB';

  cards([
    started ? fmt(100 * f.hit_ratio) + '%' : '—',
    effectiveAmat,
    totalMigs,
    metadataKb
  ]);

  $('fastCount').textContent = `${fmt(f.fast)} / ${fmt(runConfig.fast)} pages`;
  $('slowCount').textContent = `${fmt(f.slow)} / ${fmt(runConfig.slow)} pages`;

  const cells = [[], []];
  for (const row of f.pages) {
    const [id, fast, , , chance, moved, hot] = row;
    const cell = document.createElement('button');
    const recent = started && Math.abs(moved) > run.frames[index - 1].at;
    const tone = recent ? (moved > 0 ? 'promoted' : 'demoted') : chance ? 'chance' : hot ? 'hot' : 'cold';
    cell.className = 'cell ' + tone;
    cell.textContent = id;
    cell.title = `Page ${id} · ${tone}`;
    cell.setAttribute('aria-pressed', id === selected);
    cell.onclick = () => { selected = id; $('page').value = id; render(); };
    cells[fast].push(cell);
  }
  $('fast').replaceChildren(...cells[1]);
  $('slow').replaceChildren(...cells[0]);

  const page = f.pages.find(row => row[0] === selected);
  if (page) {
    const history = [];
    const migrations = migrationsByPage.get(selected) ?? [];
    for (let i = migrations.length - 1; i >= 0 && history.length < 30; i--)
      if (migrations[i].at <= f.at) history.push(migrations[i]);
    definitionList($('inspect'), [
      ['Page', selected],
      ['Virtual address', '0x' + (selected * runConfig.page_size).toString(16)],
      ['Page size', fmt(runConfig.page_size) + ' B'],
      ['Tier', page[1] ? 'Fast · DRAM' : 'Slow · CXL'],
      ['Frequency estimate', page[2]],
      ['Momentum estimate', page[3]],
      ['Classification', page[6] ? 'Hot' : 'Cold'],
      ['Second chance', page[4] ? 'Pending' : '—'],
      ['Last migration', history[0]?.reason ?? '—']
    ]);
  }

  listEvents($('events'), events.slice(0, 30).map(textEvent));

  const timeline = $('timeline');
  const timeSeries = (name, key, scale = 1, frames = frameData) => ({name, points: frames.map(row => [row.at, row[key] * scale])});

  // Graph 1: Fast-Tier Hit Ratio Over Time
  chart(timeline, 'hit-ratio', 'Fast-Tier Hit Ratio Over Time (%)', [timeSeries('Hit ratio', 'hit_ratio', 100, frameData.slice(1))], run.shift, {xLabel: 'Access Count', yLabel: 'Hit Ratio %'});

  // Graph 2: Effective AMAT vs. Access Latency Over Time
  const amatSeries = {
    name: 'Effective AMAT (incl. migrations)',
    points: frameData.slice(1).map(row => {
      const accessCost = row.latency_ns * row.at;
      const migCost = (row.promotions + row.demotions) * (runConfig.migration_ns || 0);
      return [row.at, row.at > 0 ? (accessCost + migCost) / row.at : row.latency_ns];
    })
  };
  chart(timeline, 'latency-amat', 'Effective AMAT vs. Access Latency Over Time (ns)', [
    timeSeries('Pure access latency', 'latency_ns', 1, frameData.slice(1)),
    amatSeries
  ], run.shift, {xLabel: 'Access Count', yLabel: 'Latency (ns)'});

  definitionList($('metrics'), index === run.frames.length - 1
    ? Object.entries({
        'hit ratio': fmt(100 * result.hit_ratio) + '%',
        'average access latency (ns)': fmt(result.average_ns) + ' ns',
        'effective AMAT with migration (ns)': fmt(result.service_cost_ns / (result.accesses || 1)) + ' ns',
        'access cost (ns)': fmt(result.access_cost_ns) + ' ns',
        'migration cost (ns)': fmt(result.migration_cost_ns) + ' ns',
        'total service cost (ns)': fmt(result.service_cost_ns) + ' ns',
        'promotions': fmt(result.promotions),
        'demotions': fmt(result.demotions),
        'policy bytes': fmt(result.policy_bytes) + ' B',
        'adaptation accesses': result.adaptation_accesses == null ? '—' : fmt(result.adaptation_accesses),
        'metadata lines': fmt(result.metadata_lines),
        'execution time': fmt(result.execution_ms) + ' ms',
        'trace fingerprint': result.trace_fingerprint
      })
    : [['Status', 'Available when playback reaches the final frame']]);

  updateControls();
}

function clearPlayback() {
  stop();
  run = undefined;
  index = 0;
  migrationsByPage.clear();
  $('position').textContent = 'Awaiting run';
  $('page').disabled = true;
  $('page').replaceChildren();
  for (const id of ['fast', 'slow', 'events', 'inspect', 'timeline', 'metrics']) $(id).replaceChildren();
  clearChartInstances();
  $('fastCount').textContent = '—';
  $('slowCount').textContent = '—';
  cards();
  updateControls();
}

$('config').onsubmit = async event => {
  event.preventDefault();
  const token = ++revision;
  clearPlayback();
  busy = true;
  $('start').disabled = true;
  say('Computing simulation in C++…');

  try {
    const settings = config();
    const payload = await api('/api/simulation/start', {config: settings, trace});
    if (token !== revision) return;
    run = payload;
    runConfig = settings;
    const visible = new Set(run.frames[0].pages.map(page => page[0]));
    for (const frame of run.frames) for (const e of frame.following) {
      if (!visible.has(e.page) || (e.kind !== 'promote' && e.kind !== 'demote')) continue;
      if (!migrationsByPage.has(e.page)) migrationsByPage.set(e.page, []);
      migrationsByPage.get(e.page).push(e);
    }
    selected = run.frames[0].pages[0][0];
    options($('page'), Object.fromEntries(run.frames[0].pages.map(page => [page[0], page[0]])));
    $('page').disabled = false;
    say('Simulation complete. Timeline scrubber ready.');
    render();
    play();
  } catch (error) {
    if (token === revision) say(error.message);
  } finally {
    busy = false;
    $('start').disabled = benchBusy;
  }
};

$('pause').onclick = stop;
$('resume').onclick = play;
$('step').onclick = () => {
  if (run && index < run.frames.length - 1) {
    stop();
    index++;
    render();
  }
};
$('speed').onchange = () => { if (autoplay) { stop(); play(); } };
$('reset').onclick = () => { ++revision; clearPlayback(); say('Playback reset.'); };
$('page').onchange = () => { selected = Number($('page').value); render(); };

if ($('scrubber')) {
  $('scrubber').oninput = () => {
    if (run) {
      stop();
      index = Number($('scrubber').value);
      render();
    }
  };
}

$('trace').onchange = async () => {
  const file = $('trace').files[0];
  if (!file) { trace = undefined; return; }
  const body = new FormData();
  body.append('file', file);
  try {
    const data = await api('/api/trace/upload', body, true);
    trace = data.trace;
    traceRows = data.rows;
    input.workload.value = 'trace';
    input.accesses.value = traceRows;
    say(`Loaded ${fmt(traceRows)} trace accesses.`);
  } catch (error) {
    trace = undefined;
    say(error.message);
  }
};

for (const tab of document.querySelectorAll('[data-tab]')) {
  tab.onclick = () => {
    for (const other of document.querySelectorAll('[data-tab]')) {
      const active = other === tab;
      other.classList.toggle('active', active);
      other.setAttribute('aria-current', active ? 'page' : 'false');
      $(other.dataset.tab).classList.toggle('hidden', !active);
    }
  };
}

function renderComparison() {
  const container = $('comparison');
  container.replaceChildren();

  // Graph 3: Baseline Policy Comparison (Hit Ratio, Effective AMAT & Migrations)
  const bars = (key, rows = benchmarks, fn = (r => r.metrics[key])) => rows.map((r, i) => ({
    name: allAlgorithms[r.algorithm] || r.algorithm,
    bar: true,
    points: [[i + 1, fn(r)]]
  }));

  chart(container, 'comp-hit', 'Baseline Comparison: Fast-Tier Hit Ratio (%)', bars('hit_ratio', benchmarks, r => 100 * r.metrics.hit_ratio), 0, {xLabel: 'Policies', yLabel: 'Hit Ratio %'});
  chart(container, 'comp-amat', 'Baseline Comparison: Effective AMAT (ns)', bars('amat', benchmarks, r => r.metrics.service_cost_ns / (r.metrics.accesses || 1)), 0, {xLabel: 'Policies', yLabel: 'AMAT (ns)'});
  chart(container, 'comp-migs', 'Baseline Comparison: Total Migrations', bars('migrations', benchmarks, r => r.metrics.promotions + r.metrics.demotions), 0, {xLabel: 'Policies', yLabel: 'Migrations'});

  const keys = ['algorithm', 'hit_ratio', 'average_ns', 'amat', 'migration_cost_ns', 'promotions', 'demotions', 'policy_bytes', 'adaptation_accesses', 'execution_ms'];
  $('results').replaceChildren();
  const header = $('results').createTHead().insertRow();
  for (const key of keys) {
    const th = document.createElement('th');
    th.textContent = key === 'amat' ? 'effective amat (ns)' : key.replaceAll('_', ' ');
    header.append(th);
  }
  const body = $('results').createTBody();
  for (const r of benchmarks) {
    const row = body.insertRow();
    for (const key of keys) {
      let val = key === 'algorithm' ? (allAlgorithms[r.algorithm] || r.algorithm) : key === 'amat' ? (r.metrics.service_cost_ns / (r.metrics.accesses || 1)) : r.metrics[key];
      row.insertCell().textContent = key === 'algorithm' ? val : fmt(val);
    }
  }
}

async function runComparisonSuite(algos, label) {
  if (busy) { say('Simulation is currently running.'); return; }
  benchBusy = true;
  $('benchmark').disabled = true;
  $('start').disabled = true;
  if ($('compareBaselines')) $('compareBaselines').disabled = true;
  say(label);
  try {
    benchmarks = (await api('/api/benchmark', {config: config(), trace, algorithms: algos})).runs;
    renderComparison();
    $('exportJson').disabled = false;
    $('exportCsv').disabled = false;
    say('Benchmark complete. Ready.');
  } catch (error) {
    say(error.message);
  } finally {
    benchBusy = false;
    $('benchmark').disabled = false;
    $('start').disabled = false;
    if ($('compareBaselines')) $('compareBaselines').disabled = false;
  }
}

$('benchmark').onclick = () => runComparisonSuite(Object.keys(allAlgorithms), 'Evaluating 7 candidate policies in C++…');
if ($('compareBaselines')) $('compareBaselines').onclick = () => runComparisonSuite(['lru', 'frequency', 'momentum', 'blocked'], 'Comparing baselines (LRU vs HybridTier)…');

function download(name, contents, type) {
  const link = document.createElement('a'), url = URL.createObjectURL(new Blob([contents], {type}));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('exportJson').onclick = () => download('hybridtier-comparison.json', JSON.stringify(benchmarks, null, 2), 'application/json');
$('exportCsv').onclick = () => {
  const keys = Object.keys(benchmarks[0].metrics);
  download('hybridtier-comparison.csv', ['algorithm,' + keys.join(','), ...benchmarks.map(r =>
    [r.algorithm, ...keys.map(key => r.metrics[key] ?? '')].join(','))].join('\n'), 'text/csv');
};

$('demo').onsubmit = async event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.target));
  try {
    const payload = await api('/api/bloom/demo', {
      type: values.type,
      page: Number(values.page),
      increments: Number(values.increments),
      coolings: Number(values.coolings)
    });
    $('demoInfo').textContent = `Hash positions ${payload.positions.join(' · ')} · ${payload.bytes} bytes allocated`;
    listEvents($('demoSteps'), payload.steps.map(step => ({
      badgeClass: 'badge-sample',
      badge: step.operation.toUpperCase(),
      text: `→ [${step.counters.join(', ')}] → GET ${step.get}`
    })));
  } catch (error) {
    $('demoInfo').textContent = error.message;
  }
};

cards();
definitionList($('glossary'), Object.entries(glossary));

try {
  const [defaults, presets] = await Promise.all([api('/api/default-config'), api('/api/presets')]);
  presetsData = presets;
  fill(defaults);
  say('Workbench ready. Default workload contains dynamic hot-set phase shift at 50k accesses.');
} catch (error) {
  say(error.message);
}
