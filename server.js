const express = require('express');
const cors    = require('cors');
const path    = require('path');
const fs      = require('fs').promises;
const { existsSync, mkdirSync } = require('fs');
const yaml    = require('js-yaml');
const { v4: uuidv4 } = require('uuid');

const app  = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR  = path.join(__dirname, 'data');
const LOGS_DIR  = path.join(__dirname, 'logs');
const EVENTS_DIR = path.join(__dirname, 'facility_logs');
const SCPS_FILE = path.join(DATA_DIR, 'scps.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

// ─── Cache ───────────────────────────────────────────────────────────────────
const LogCache = new Map();
const EventCache = new Map();

// ─── Bootstrap directories ────────────────────────────────────────────────────
[DATA_DIR, LOGS_DIR, EVENTS_DIR].forEach(d => { if (!existsSync(d)) mkdirSync(d, { recursive: true }); });

// ─── Helpers ─────────────────────────────────────────────────────────────────
async function readSCPs() {
  try { return JSON.parse(await fs.readFile(SCPS_FILE, 'utf8')); }
  catch { return {}; }
}

async function readSettings() {
  try { return JSON.parse(await fs.readFile(SETTINGS_FILE, 'utf8')); }
  catch { 
    return {
      site_title: "☣ SSRP — Test Log System v2",
      site_logo: "☣ SSRP",
      site_sub_logo: "Test Log System — v2.0",
      default_researcher_name: "",
      default_researcher_rank: ""
    };
  }
}

function sanitizeId(id) {
  return String(id || '').replace(/[^a-z0-9-]/gi, '').slice(0, 64);
}

// ─── Casualty / survival helpers ─────────────────────────────────────────────
function calcSurvivalRate(log) {
  const p = log.personnel || {};
  const total = (p.cd||0) + (p.sd||0) + (p.mtf||0) + (p.rrt||0);
  if (!total) return 100;
  const c    = log.casualties || {};
  const lost = (c.terminatedBySecurity||0) + (c.killedBySCP||0) + (c.personnelLost||0);
  return Math.round(((total - Math.min(lost, total)) / total) * 100);
}

// ─── Frontmatter parser / normalizer ─────────────────────────────────────────
function parseFrontmatter(content) {
  const m = content.match(/^---\r?\n([\s\S]+?)\r?\n---/);
  if (!m) return null;
  try { return normalizeLog(yaml.load(m[1])); } catch { return null; }
}

function normalizeLog(d) {
  if (!d) return null;
  return {
    id:               d.id || uuidv4(),
    scp:              String(d.scp || ''),
    requiredClearance: d.requiredClearance ?? d.clearance ?? 1,
    location:         d.location   || 'c1',
    sector:           d.sector     || '',
    equipment:        Object.assign({ scramblers:false, bag:false, lavender:false, cageNeeded:false }, d.equipment),
    personnel:        Object.assign({ cd:0, sd:0, mtf:0, rrt:0 }, d.personnel),
    researcherName:   d.researcher  || d.researcherName || '',
    researcherRank:   d.rank        || d.researcherRank || '',
    ethicsObserver:   !!d.ethicsObserver,
    createdAt:        d.createdAt   || d.date || new Date().toISOString(),
    updatedAt:        d.updatedAt   || new Date().toISOString(),
    finalStatus:      d.finalStatus || 'Success',
    finalSubStatus:   d.finalSubStatus || '',
    survivalRate:     d.survivalRate ?? 100,
    // Alert system
    startAlarmLevel:  d.startAlarmLevel  || 'None',
    endAlarmLevel:    d.endAlarmLevel    || 'None',
    startThreatLevel: d.startThreatLevel || 'Low',
    endThreatLevel:   d.endThreatLevel   || 'Low',
    startCDCAlert:    d.startCDCAlert    || 'Unknown',
    endCDCAlert:      d.endCDCAlert      || 'Unknown',
    // Casualties (v2 model)
    casualties: Object.assign({ terminatedBySecurity:0, killedBySCP:0, personnelLost:0 }, d.casualties),
    timeline:   Array.isArray(d.timeline)   ? d.timeline   : [],
    manualLogs: Array.isArray(d.manualLogs) ? d.manualLogs : [],
    notes:      d.notes || ''
  };
}

// ─── Markdown serialiser ──────────────────────────────────────────────────────
function logToMarkdown(log, scps) {
  const scp      = scps[log.scp] || {};
  const dateStr  = (log.createdAt || '').split('T')[0] || 'N/A';
  const survival = calcSurvivalRate(log);

  const fm = yaml.dump({
    id:               log.id,
    scp:              log.scp,
    scpName:          scp.name || '',
    scpClass:         scp.class || '',
    sector:           scp.sector || log.sector || '',
    requiredClearance: log.requiredClearance,
    location:         log.location,
    researcher:       log.researcherName,
    rank:             log.researcherRank,
    ethicsObserver:   log.ethicsObserver,
    createdAt:        log.createdAt,
    updatedAt:        log.updatedAt,
    finalStatus:      log.finalStatus,
    finalSubStatus:   log.finalSubStatus || '',
    survivalRate:     survival,
    startAlarmLevel:  log.startAlarmLevel,
    endAlarmLevel:    log.endAlarmLevel,
    startThreatLevel: log.startThreatLevel,
    endThreatLevel:   log.endThreatLevel,
    startCDCAlert:    log.startCDCAlert,
    endCDCAlert:      log.endCDCAlert,
    personnel:        log.personnel,
    casualties:       log.casualties,
    equipment:        log.equipment,
    timeline:         log.timeline,
    manualLogs:       log.manualLogs,
    notes:            log.notes || ''
  });

  const tlLines = (log.timeline || []).map(e =>
    `- \`${e.timestamp}\` — **${e.event}**`
  ).join('\n') || '_No events recorded._';

  const mlLines = (log.manualLogs || []).map(e =>
    `- \`${e.timestamp}\` — ${e.text}`
  ).join('\n') || '_No entries._';

  const equipList = Object.entries(log.equipment || {})
    .filter(([,v]) => v)
    .map(([k]) => `- ${{ scramblers:'Scramblers', bag:'Bag', lavender:'Lavender', cageNeeded:'Cage' }[k] || k}`)
    .join('\n') || '- None';

  return [
    '---', fm.trim(), '---', '',
    `# SCP-${log.scp} Test Log`,
    `**CLASSIFIED — FOUNDATION USE ONLY**`, '',
    `## Test Metadata`,
    `| Field | Value |`, `|---|---|`,
    `| SCP | SCP-${log.scp}${scp.name ? ` — ${scp.name}` : ''} |`,
    `| Class | ${(scp.class||'').toUpperCase()} |`,
    `| Sector | ${scp.sector||'N/A'} |`,
    `| Clearance | Level ${log.requiredClearance} |`,
    `| Location | ${(log.location||'').toUpperCase()} |`,
    `| Date | ${dateStr} |`,
    `| Researcher | ${log.researcherName} (${log.researcherRank}) |`,
    `| Ethics Observer | ${log.ethicsObserver ? 'Yes' : 'No'} |`,
    `| Final Status | **${log.finalStatus}**${log.finalSubStatus ? ` — ${log.finalSubStatus}` : ''} |`,
    `| Survival Rate | ${survival}% |`, '',
    `## Alert State`,
    `| Phase | Alarm Level | Threat Level | CDC Alert |`, `|---|---|---|---|`,
    `| **Start** | ${log.startAlarmLevel} | ${log.startThreatLevel} | ${log.startCDCAlert} |`,
    `| **End** | ${log.endAlarmLevel} | ${log.endThreatLevel} | ${log.endCDCAlert} |`, '',
    `## Personnel`,
    `| Class-D | Security | MTF | RRT |`, `|---|---|---|---|`,
    `| ${log.personnel?.cd||0} | ${log.personnel?.sd||0} | ${log.personnel?.mtf||0} | ${log.personnel?.rrt||0} |`, '',
    `## Equipment`, equipList, '',
    `## Timeline`, tlLines, '',
    `## Manual Log Entries`, mlLines, '',
    `## Casualties`,
    `- **Terminated by Security:** ${log.casualties?.terminatedBySecurity||0}`,
    `- **Killed by SCP:** ${log.casualties?.killedBySCP||0}`,
    `- **Other Personnel Lost (SD/MTF/RRT):** ${log.casualties?.personnelLost||0}`,
    `- **Survival Rate:** ${survival}%`, '',
    log.notes ? `## Notes\n\n${log.notes}\n` : '',
    '---', '',
    `*Signed: Researcher ${log.researcherName} | ${log.researcherRank} | ${dateStr}*`,
    `*SSRP Test Log System v2 — ${new Date().toISOString()}*`
  ].join('\n');
}

// ─── Read/Write logs ──────────────────────────────────────────────────────────
async function readAllLogs() {
  const files = await fs.readdir(LOGS_DIR);
  const mds = files.filter(f => f.endsWith('.md'));
  const logs = await Promise.all(mds.map(async f => {
    const id = f.replace('.md', '');
    if (LogCache.has(id)) return LogCache.get(id);
    try {
      const content = await fs.readFile(path.join(LOGS_DIR, f), 'utf8');
      const log = parseFrontmatter(content);
      if (log) LogCache.set(id, log);
      return log;
    } catch { return null; }
  }));
  return logs.filter(Boolean).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

async function readLog(id) {
  id = sanitizeId(id);
  if (LogCache.has(id)) return LogCache.get(id);
  const fp = path.join(LOGS_DIR, `${id}.md`);
  try {
    const content = await fs.readFile(fp, 'utf8');
    const log = parseFrontmatter(content);
    if (log) LogCache.set(id, log);
    return log;
  } catch { return null; }
}

async function saveLog(log, scps) {
  log.survivalRate = calcSurvivalRate(log);
  log.updatedAt    = new Date().toISOString();
  const md = logToMarkdown(log, scps);
  await fs.writeFile(path.join(LOGS_DIR, `${log.id}.md`), md, 'utf8');
  LogCache.set(log.id, log);
  return log;
}

async function deleteLogFile(id) {
  id = sanitizeId(id);
  const fp = path.join(LOGS_DIR, `${id}.md`);
  try {
    await fs.unlink(fp);
    LogCache.delete(id);
    return true;
  } catch { return false; }
}

// ─── Facility Events logic ────────────────────────────────────────────────────

async function readAllEvents() {
  const files = await fs.readdir(EVENTS_DIR);
  const mds = files.filter(f => f.endsWith('.md'));
  const events = await Promise.all(mds.map(async f => {
    const id = f.replace('.md', '');
    if (EventCache.has(id)) return EventCache.get(id);
    try {
      const content = await fs.readFile(path.join(EVENTS_DIR, f), 'utf8');
      const event = yaml.load(content.match(/^---\r?\n([\s\S]+?)\r?\n---/)[1]);
      if (event) EventCache.set(id, event);
      return event;
    } catch { return null; }
  }));
  return events.filter(Boolean).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

async function saveEvent(event) {
  event.updatedAt = new Date().toISOString();
  const fm = yaml.dump(event);
  const md = `---\n${fm.trim()}\n---\n\n# Facility Event: ${event.type}\nLogged on ${event.createdAt}\n`;
  await fs.writeFile(path.join(EVENTS_DIR, `${event.id}.md`), md, 'utf8');
  EventCache.set(event.id, event);
  return event;
}

async function deleteEventFile(id) {
  id = sanitizeId(id);
  const fp = path.join(EVENTS_DIR, `${id}.md`);
  try {
    await fs.unlink(fp);
    EventCache.delete(id);
    return true;
  } catch { return false; }
}

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ─── SCP route ────────────────────────────────────────────────────────────────
app.get('/api/scps', async (req, res) => res.json(await readSCPs()));

// ─── Settings route ───────────────────────────────────────────────────────────
app.get('/api/settings', async (req, res) => res.json(await readSettings()));

// ─── Log routes ───────────────────────────────────────────────────────────────
app.get('/api/logs', async (req, res) => {
  try { res.json(await readAllLogs()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/logs/:id', async (req, res) => {
  const log = await readLog(req.params.id);
  if (!log) return res.status(404).json({ error: 'Not found' });
  res.json(log);
});

// ─── Event routes ─────────────────────────────────────────────────────────────
app.get('/api/events', async (req, res) => {
  try { res.json(await readAllEvents()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/events', async (req, res) => {
  const id = uuidv4();
  const now = new Date().toISOString();
  const event = { ...req.body, id, createdAt: now, updatedAt: now };
  await saveEvent(event);
  res.status(201).json(event);
});

app.delete('/api/events/:id', async (req, res) => {
  if (!await deleteEventFile(req.params.id)) return res.status(404).json({ error: 'Not found' });
  res.json({ deleted: true });
});

app.post('/api/logs', async (req, res) => {
  const scps = await readSCPs();
  const id   = req.body.id || uuidv4();
  if (await readLog(id)) return res.status(409).json({ error: 'Conflict: ID already exists' });
  
  const now  = new Date().toISOString();
  const log  = normalizeLog({ ...req.body, id, createdAt: now, updatedAt: now });
  if (!log) return res.status(400).json({ error: 'Invalid payload' });
  await saveLog(log, scps);
  res.status(201).json(log);
});

app.put('/api/logs/:id', async (req, res) => {
  const existing = await readLog(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const scps    = await readSCPs();
  const updated = normalizeLog({
    ...existing,
    ...req.body,
    id:        existing.id,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString()
  });
  await saveLog(updated, scps);
  res.json(updated);
});

app.delete('/api/logs/:id', async (req, res) => {
  if (!await deleteLogFile(req.params.id)) return res.status(404).json({ error: 'Not found' });
  res.json({ deleted: true });
});

// ─── Export raw .md ───────────────────────────────────────────────────────────
app.get('/api/logs/:id/export', async (req, res) => {
  const id = sanitizeId(req.params.id);
  const fp = path.join(LOGS_DIR, `${id}.md`);
  const log = await readLog(id);
  if (!log) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Content-Type', 'text/markdown');
  res.setHeader('Content-Disposition',
    `attachment; filename="SCP-${log?.scp||'XXX'}-${id.slice(0,8)}.md"`);
  res.sendFile(fp);
});

// ─── Import .md ───────────────────────────────────────────────────────────────
app.post('/api/import', async (req, res) => {
  try {
    const content = req.body?.content || '';
    const log     = parseFrontmatter(content);
    if (!log) return res.status(400).json({ error: 'Could not parse frontmatter' });
    await saveLog(log, await readSCPs());
    res.json({ success: true, log });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── Catchall → SPA ──────────────────────────────────────────────────────────
app.get('*', (req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ─── Boot ─────────────────────────────────────────────────────────────────────
app.listen(PORT, async () => {
  const logs = await readAllLogs();
  console.log(`
╔════════════════════════════════════════════════════╗
║  ☣  SSRP TEST LOG SYSTEM  v2.0  — ONLINE           ║
║  http://localhost:${PORT}                             ║
║  Loaded ${String(logs.length).padEnd(3)} existing log(s) from /logs/        ║
╚════════════════════════════════════════════════════╝
`);
});