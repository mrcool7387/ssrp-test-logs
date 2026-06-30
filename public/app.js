'use strict';

// ═══════════════════════════════════════════════════════════════════════════════
// I18N SYSTEM
// ═══════════════════════════════════════════════════════════════════════════════

let API_BASE = (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.protocol === 'capacitor:' ||
    window.location.protocol === 'http:' && window.location.port !== '3000' // Likely Capacitor on Android
) ? 'http://127.0.0.1:3000' : '';

console.log('CORE: API_BASE set to', API_BASE || '(relative)');

function toggleErrorAdvanced() {
    const adv = document.getElementById('errorAdvanced');
    if (adv) {
        adv.classList.toggle('hidden');
        if (!adv.classList.contains('hidden')) {
            document.getElementById('errorIpInput').value = API_BASE || window.location.origin;
        }
    }
}

function updateApiBase() {
    const newVal = document.getElementById('errorIpInput').value.trim();
    if (newVal) {
        API_BASE = newVal;
        toast(`API_BASE updated to: ${API_BASE}`, 'success');
        toggleErrorAdvanced();
    }
}

const I18n = {
    lang: 'en',
    data: {},

    async init() {
        const params = new URLSearchParams(window.location.search);
        this.lang = params.get('lang') || 'en';
        try {
            // Locales are bundled with the app, use relative path
            const res = await fetch(`./locales/${this.lang}.json`);
            if (!res.ok) throw new Error(`Locale "${this.lang}" not found (HTTP ${res.status})`);
            this.data = await res.json();
        } catch (err) {
            console.warn(`Failed to load locale "${this.lang}", falling back to "en".`, err);
            try {
                const res = await fetch('./locales/en.json');
                if (!res.ok) throw new Error(`English fallback failed (HTTP ${res.status})`);
                this.data = await res.json();
            } catch (fallbackErr) {
                showError(fallbackErr, 'LOCALE_LOAD_ERROR');
                throw fallbackErr;
            }
        }
        this.translatePage();
    },

    t(key, params = {}) {
        const keys = key.split('.');
        let val = this.data;
        for (const k of keys) {
            val = val[k];
            if (val === undefined) return key;
        }
        if (typeof val !== 'string') return key;
        for (const [pk, pv] of Object.entries(params)) {
            val = val.replace(`{${pk}}`, pv);
        }
        return val;
    },

    translatePage() {
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
                el.placeholder = this.t(key);
            } else {
                el.textContent = this.t(key);
            }
        });
        document.title = this.t('app.title');
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════════

const TIMELINE_EVENTS = [
    'Test started', 'Moved into C1', 'Moved into C2',
    'Moved into CX', 'Moved into LCX', 'Entered chamber', 'Test done'
];

const ALARM_OPTS = [
    { v: 'None', l: 'alerts.none', c: 'muted' },
    { v: 'Class-D', l: 'alerts.cd_alarm', c: 'orange' },
    { v: 'Chaos Insurgency', l: 'alerts.ci_alarm', c: 'green' },
    { v: 'Breach', l: 'alerts.breach', c: 'red' },
    { v: 'Site Lockdown', l: 'alerts.lockdown', c: 'blue' }
];
const THREAT_OPTS = [
    { v: 'Low', l: 'alerts.low', c: 'green' },
    { v: 'Medium', l: 'alerts.medium', c: 'yellow' },
    { v: 'High', l: 'alerts.high', c: 'red' }
];
const CDC_OPTS = [
    { v: 'Unknown', l: 'alerts.unknown', c: 'muted' },
    { v: 'On', l: 'alerts.on', c: 'red' },
    { v: 'Off', l: 'alerts.off', c: 'green' }
];

const SUBSTATUS_MAP = {
    Success: ['CD back to CDC', 'CD Terminated', 'Other'],
    Aborted: ['Site Alarm', 'Other Breach', 'Security Risk', 'Technical Failure', 'Inactivity', 'Other'],
    Failed: ['SCP Breach', 'All Personnel Died', 'Researcher Died', 'Useless Test Data', 'Other']
};

const ALERT_CSS_MAP = {
    'None': 'none', 'Class-D': 'cd-alarm', 'Chaos Insurgency': 'ci-alarm',
    'Breach': 'breach', 'Site Lockdown': 'lockdown',
    'Low': 'low', 'Medium': 'medium', 'High': 'high',
    'Unknown': 'none', 'On': 'breach', 'Off': 'low'
};

// ═══════════════════════════════════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════════════════════════════════

const S = {
    logs: [],
    events: [],
    scps: {},
    settings: {},
    currentId: null,
    editMode: false,

    // Working log state
    w: {
        scp: '',
        timeline: [],
        manualLogs: [],
        // Segmented bar values
        startAlarmLevel: 'None',
        startThreatLevel: 'Low',
        startCDCAlert: 'Unknown',
        currentAlarmLevel: 'None',
        currentThreatLevel: 'Low',
        currentCDCAlert: 'Unknown',
        finalStatus: 'Success',
        finalSubStatus: '',
        // Casualty state
        termSec: 0,
        termScp: 0,
        persLost: 0,
        // Derived from SCP
        requiredClearance: 1,
        location: 'c1'
    },

    timer: { interval: null, startTime: null, running: false }
};

const INITIAL_STATE = JSON.stringify(S.w);

// ═══════════════════════════════════════════════════════════════════════════════
// API
// ═══════════════════════════════════════════════════════════════════════════════

const API = {
    async req(method, path, body) {
        const opts = { method, headers: { 'Content-Type': 'application/json' } };
        if (body !== undefined) opts.body = JSON.stringify(body);
        try {
            const res = await fetch(`${API_BASE}${path}`, opts);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            return data;
        } catch (err) {
            console.error('API Error:', err);
            // Detect connection failures (Failed to fetch, network error, etc.)
            if (err.name === 'TypeError' || err.message.includes('fetch') || err.message.includes('NetworkError')) {
                showError(new Error(`Unable to reach site server at ${API_BASE}. Please ensure you are connected to the facility network (VPN/Tailscale) and the server is active.`), 'CONNECTION_REFUSED');
            } else {
                toast(err.message, 'error');
            }
            throw err;
        }
    },
    logs: () => API.req('GET', '/api/logs'),
    scps: () => API.req('GET', '/api/scps'),
    events: () => API.req('GET', '/api/events'),
    settings: () => API.req('GET', '/api/settings'),
    getLog: id => API.req('GET', `/api/logs/${id}`),
    create: payload => API.req('POST', '/api/logs', payload),
    createEvent: payload => API.req('POST', '/api/events', payload),
    update: (id, pl) => API.req('PUT', `/api/logs/${id}`, pl),
    remove: id => API.req('DELETE', `/api/logs/${id}`),
    removeEvent: id => API.req('DELETE', `/api/events/${id}`)
};

async function loadAll() {
    [S.logs, S.scps, S.events, S.settings] = await Promise.all([API.logs(), API.scps(), API.events(), API.settings()]);
}

function applySettings() {
    if (S.settings.site_title) document.title = S.settings.site_title;
    if (S.settings.site_logo) document.querySelectorAll('.logo-mark').forEach(el => el.textContent = S.settings.site_logo);
    if (S.settings.site_sub_logo) document.querySelectorAll('.logo-sub').forEach(el => el.textContent = S.settings.site_sub_logo);
}

// ═══════════════════════════════════════════════════════════════════════════════
// SEGMENTED BAR HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

function buildSegBar(id, opts, currentVal, handler, size = '') {
    return `<div class="seg-bar${size ? ' seg-bar-' + size : ''}" id="${id}">
    ${opts.map(o => `<button class="seg-btn${currentVal === o.v ? ' active' : ''}"
      data-value="${o.v}" data-color="${o.c}"
      onclick="${handler} '${o.v.replace(/'/g, "\\'")}')">
      ${o.l ? I18n.t(o.l) : o.v}
    </button>`).join('')}
  </div>`;
}

function buildNumberSegBar(id, max, currentVal, handler) {
    let html = `<div class="seg-bar-num" id="${id}">`;
    for (let i = 0; i <= max; i++) {
        html += `<button class="seg-btn${currentVal === i ? ' active' : ''}" 
      data-value="${i}" onclick="${handler} ${i})">${i}</button>`;
    }
    html += `</div>`;
    return html;
}

function syncSegBar(id, newVal) {
    document.querySelectorAll(`#${id} .seg-btn`).forEach(btn => {
        btn.classList.toggle('active', btn.dataset.value === newVal);
    });
}

// ═══════════════════════════════════════════════════════════════════════════════
// ALERT SYSTEM
// ═══════════════════════════════════════════════════════════════════════════════

const Alerts = {
    renderStartRows() {
        const el = document.getElementById('startAlertRows');
        if (!el) return;
        el.innerHTML = [
            { label: I18n.t('form.alarm_level'), id: 'segStartAlarm', opts: ALARM_OPTS, val: () => S.w.startAlarmLevel, fn: "Alerts.setStart('alarm'," },
            { label: I18n.t('form.threat_level'), id: 'segStartThreat', opts: THREAT_OPTS, val: () => S.w.startThreatLevel, fn: "Alerts.setStart('threat'," },
            { label: I18n.t('form.cdc_alert'), id: 'segStartCDC', opts: CDC_OPTS, val: () => S.w.startCDCAlert, fn: "Alerts.setStart('cdc'," }
        ].map(r => `<div class="alert-row">
        <span class="alert-row-label">${r.label}</span>
        ${buildSegBar(r.id, r.opts, r.val(), r.fn)}
      </div>`).join('');
    },

    renderLiveRows() {
        const el = document.getElementById('liveAlertRows');
        if (!el) return;
        el.innerHTML = [
            { label: I18n.t('form.alarm_level'), id: 'segLiveAlarm', opts: ALARM_OPTS, val: () => S.w.currentAlarmLevel, fn: "Alerts.setLive('alarm'," },
            { label: I18n.t('form.threat_level'), id: 'segLiveThreat', opts: THREAT_OPTS, val: () => S.w.currentThreatLevel, fn: "Alerts.setLive('threat'," },
            { label: I18n.t('form.cdc_alert'), id: 'segLiveCDC', opts: CDC_OPTS, val: () => S.w.currentCDCAlert, fn: "Alerts.setLive('cdc'," }
        ].map(r => `<div class="alert-row">
        <span class="alert-row-label">${r.label}</span>
        ${buildSegBar(r.id, r.opts, r.val(), r.fn)}
      </div>`).join('');
        this._updateLiveEnabled();
    },

    setStart(field, value) {
        const map = { alarm: 'startAlarmLevel', threat: 'startThreatLevel', cdc: 'startCDCAlert' };
        S.w[map[field]] = value;
        const segIds = { alarm: 'segStartAlarm', threat: 'segStartThreat', cdc: 'segStartCDC' };
        syncSegBar(segIds[field], value);
        // Also sync live bars if not started
        if (!S.timer.running) {
            const liveMap = { alarm: 'currentAlarmLevel', threat: 'currentThreatLevel', cdc: 'currentCDCAlert' };
            S.w[liveMap[field]] = value;
            const liveIds = { alarm: 'segLiveAlarm', threat: 'segLiveThreat', cdc: 'segLiveCDC' };
            syncSegBar(liveIds[field], value);
            if (field === 'alarm') updateCurrentAlarmDisplay();
            else if (field === 'threat') ThreatMP.updateCurrentDisplay();
            else if (field === 'cdc') CDCMP.updateCurrentDisplay();
        }
    },

    setLive(field, value) {
        const liveMap = { alarm: 'currentAlarmLevel', threat: 'currentThreatLevel', cdc: 'currentCDCAlert' };
        const labelMap = { alarm: I18n.t('form.alarm_level'), threat: I18n.t('form.threat_level'), cdc: I18n.t('form.cdc_alert') };
        const old = S.w[liveMap[field]];
        if (old === value) return;
        S.w[liveMap[field]] = value;
        const liveIds = { alarm: 'segLiveAlarm', threat: 'segLiveThreat', cdc: 'segLiveCDC' };
        syncSegBar(liveIds[field], value);
        if (field === 'alarm') updateCurrentAlarmDisplay();
        else if (field === 'threat') ThreatMP.updateCurrentDisplay();
        else if (field === 'cdc') CDCMP.updateCurrentDisplay();
        // Auto-log if test is running
        if (S.timer.running) {
            Timeline.addEvent(I18n.t('form.changed', { field: labelMap[field].toUpperCase(), value }), 'alert');
        }
    },

    _updateLiveEnabled() {
        const running = S.timer.running;
        document.querySelectorAll('#liveAlertRows .seg-btn').forEach(b => { b.disabled = false; });
        const dot = document.getElementById('liveAlertDot');
        const status = document.getElementById('liveAlertStatus');
        if (dot) {
            dot.classList.toggle('inactive', !running);
            if (status) status.textContent = running
                ? I18n.t('form.live_alert_status')
                : I18n.t('form.live_alert_idle');
        }
        const bar = document.getElementById('quickAlertBar');
        if (bar) bar.classList.toggle('live-active', running);
    },

    _alarmColor(value) {
        const map = {
            'None': '--alarm-none',
            'Class-D': '--alarm-cd',
            'Chaos Insurgency': '--alarm-ci',
            'Breach': '--alarm-breach',
            'Site Lockdown': '--alarm-lockdown'
        };
        return map[value] || '--text';
    },

    _alarmBgColor(value) {
        const map = {
            'None': '--alarm-bg-none',
            'Class-D': '--alarm-bg-cd',
            'Chaos Insurgency': '--alarm-bg-ci',
            'Breach': '--alarm-bg-breach',
            'Site Lockdown': '--alarm-bg-lockdown'
        };
        return map[value] || '--text';
    },

    syncLiveFromStart() {
        S.w.currentAlarmLevel = S.w.startAlarmLevel;
        S.w.currentThreatLevel = S.w.startThreatLevel;
        S.w.currentCDCAlert = S.w.startCDCAlert;
        syncSegBar('segLiveAlarm', S.w.currentAlarmLevel);
        syncSegBar('segLiveThreat', S.w.currentThreatLevel);
        syncSegBar('segLiveCDC', S.w.currentCDCAlert);
        updateCurrentAlertDisplays();
    }
};

function updateCurrentAlertDisplays() {
    updateCurrentAlarmDisplay();
    ThreatMP.updateCurrentDisplay();
    CDCMP.updateCurrentDisplay();
}

function updateCurrentAlarmDisplay() {
    const el = document.getElementById('currentAlarmDisplay');
    if (!el) return;
    el.textContent = `${I18n.t('form.alarm_prefix')}${S.w.currentAlarmLevel}`;
    el.style.color = `var(${Alerts._alarmColor(S.w.currentAlarmLevel)})`;
    el.style.background = `var(${Alerts._alarmBgColor(S.w.currentAlarmLevel)})`;
    el.style.borderColor = `var(${Alerts._alarmColor(S.w.currentAlarmLevel)})`;
    el.classList.toggle('active', S.w.currentAlarmLevel !== 'None');
}

// ═══════════════════════════════════════════════════════════════════════════════
// SCP AUTOCOMPLETE / IDENTITY HEADER
// ═══════════════════════════════════════════════════════════════════════════════

const ScpSearch = {
    _focusIdx: -1,

    filter() {
        const q = document.getElementById('scpSearchInput').value.trim().toLowerCase();
        const drop = document.getElementById('scpAutocomplete');
        if (!q) { drop.classList.add('hidden'); this._focusIdx = -1; return; }

        const matches = Object.entries(S.scps)
            .filter(([num, d]) =>
                num.includes(q) || (d.name || '').toLowerCase().includes(q) || `scp-${num}`.includes(q)
            )
            .slice(0, 10);

        if (!matches.length) { drop.classList.add('hidden'); return; }

        drop.innerHTML = matches.map(([num, d]) => `
      <div class="scp-ac-item" onclick="ScpSearch.select('${num}')" data-num="${num}">
        <div>
          <span class="scp-ac-num">SCP-${num}</span>
          ${d.name ? `<span class="scp-ac-name"> — ${d.name}</span>` : ''}
        </div>
        <span class="scp-ac-class-badge ${d.class || ''}">${(d.class || '').toUpperCase()}</span>
      </div>`).join('');
        drop.classList.remove('hidden');
        this._focusIdx = -1;
    },

    keyNav(e) {
        const drop = document.getElementById('scpAutocomplete');
        const items = drop.querySelectorAll('.scp-ac-item');
        if (drop.classList.contains('hidden') || !items.length) {
            if (e.key === 'Enter') this._trySelectInput();
            return;
        }
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            this._focusIdx = Math.min(this._focusIdx + 1, items.length - 1);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            this._focusIdx = Math.max(this._focusIdx - 1, 0);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const focused = this._focusIdx >= 0 ? items[this._focusIdx] : items[0];
            if (focused) this.select(focused.dataset.num);
            return;
        } else if (e.key === 'Escape') {
            drop.classList.add('hidden'); return;
        }
        items.forEach((it, i) => it.classList.toggle('focused', i === this._focusIdx));
    },

    _trySelectInput() {
        const q = document.getElementById('scpSearchInput').value.trim();
        const num = q.replace(/^scp-?/i, '');
        if (S.scps[num]) this.select(num);
    },

    select(num) {
        const data = S.scps[num];
        if (!data) return;
        S.w.scp = num;
        document.getElementById('scpSearchInput').value = `SCP-${num} — ${data.name || ''}`;
        document.getElementById('scpAutocomplete').classList.add('hidden');

        // Set derived fields
        S.w.requiredClearance = data.clearance;
        S.w.location = data.location;
        Form.updateClearance();

        // Render SSRP-style identity header
        this.renderHeader(num, data);
    },

    renderHeader(num, data) {
        const classStr = (data.class || '').toLowerCase();
        const sector = data.sector ? `SECTOR — ${data.sector}` : '';

        document.getElementById('scpIdentityBlock').innerHTML = `
      <div class="scp-identity class-${classStr}">
        <div class="scp-id-num">
          <span class="chevron">›</span>SCP-${num}
        </div>
        <div>
          <div class="scp-id-name">${data.name || ''}</div>
          <div class="scp-id-class ${classStr}">${classStr.toUpperCase()}</div>
          <div class="scp-id-meta">
            ${sector ? `<span><span class="dot"></span>${sector}</span>` : ''}
            <span><span class="dot"></span>CLEARANCE LEVEL ${data.clearance}</span>
            <span><span class="dot"></span>${(data.location || '').toUpperCase()}</span>
          </div>
        </div>
      </div>`;

        // Badge in section header
        document.getElementById('scpClassDisplay').innerHTML =
            `<span class="class-badge ${classStr}">${classStr.toUpperCase()}</span>`;
    },

    clear() {
        document.getElementById('scpSearchInput').value = '';
        document.getElementById('scpIdentityBlock').innerHTML = '';
        document.getElementById('scpClassDisplay').innerHTML = '';
        document.getElementById('scpAutocomplete').classList.add('hidden');
        S.w.scp = '';
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// TIMER
// ═══════════════════════════════════════════════════════════════════════════════

const Timer = {
    start() {
        if (S.timer.running) return;
        const now = new Date().toISOString();
        S.timer.startTime = now;
        S.timer.running = true;

        // Sync live alert bars from start values
        Alerts.syncLiveFromStart();
        Alerts._updateLiveEnabled();

        // Log "Test started"
        Timeline.addEvent('Test started', 'start');

        // Mark btn
        const startBtn = document.querySelector('.tl-btn[data-event="Test started"]');
        if (startBtn) { startBtn.disabled = true; startBtn.classList.add('fired'); }

        document.getElementById('btnStartTest').classList.add('hidden');
        document.getElementById('btnStopTest').classList.remove('hidden');
        document.getElementById('timerDisplay').classList.add('running');
        document.getElementById('timerStatus').textContent = I18n.t('form.timer_progress');
        document.getElementById('timerStartedAt').textContent = `${I18n.t('form.started_at')}${now.replace('T', ' ').slice(0, 19)}${I18n.t('form.utc')}`;

        S.timer.interval = setInterval(() => this._tick(), 1000);
        this._tick();
    },

    stop() {
        if (!S.timer.running) return;
        S.timer.running = false;
        clearInterval(S.timer.interval);
        S.timer.interval = null;

        Timeline.addEvent('Test stopped', 'end');
        Alerts._updateLiveEnabled();

        document.getElementById('timerDisplay').classList.remove('running');
        document.getElementById('timerStatus').textContent = I18n.t('form.timer_stopped');
        document.getElementById('btnStopTest').classList.add('hidden');
        document.getElementById('btnStartTest').classList.remove('hidden');
        document.getElementById('btnStartTest').textContent = '▶ ' + I18n.t('form.resume_test');
    },

    reset() {
        this.stop();
        clearInterval(S.timer.interval);
        S.timer = { interval: null, startTime: null, running: false };
        document.getElementById('timerDisplay').textContent = '00:00';
        document.getElementById('timerDisplay').classList.remove('running');
        document.getElementById('timerStatus').textContent = I18n.t('form.timer_awaiting');
        document.getElementById('timerStartedAt').textContent = '';
        document.getElementById('btnStartTest').textContent = '▶ ' + I18n.t('form.start_test');
        document.getElementById('btnStopTest').classList.add('hidden');
        document.getElementById('btnStartTest').classList.remove('hidden');
        document.querySelectorAll('.tl-btn').forEach(b => {
            b.disabled = true; b.classList.remove('fired');
        });
        Alerts._updateLiveEnabled();
    },

    _tick() {
        if (!S.timer.startTime) return;
        const sec = Math.floor((Date.now() - new Date(S.timer.startTime)) / 1000);
        const mm = String(Math.floor(sec / 60)).padStart(2, '0');
        const ss = String(sec % 60).padStart(2, '0');
        document.getElementById('timerDisplay').textContent = `${mm}:${ss}`;
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// TIMELINE
// ═══════════════════════════════════════════════════════════════════════════════

const Timeline = {
    renderButtons() {
        const container = document.getElementById('timelineButtons');
        if (!container) return;
        container.innerHTML = TIMELINE_EVENTS.map(ev =>
            `<button class="tl-btn" data-event="${ev}" disabled onclick="Timeline.addEvent('${ev}','event')">${I18n.t('timeline.' + ev.toLowerCase().replace(/ /g, '_'))}</button>`
        ).join('');
    },

    addEvent(event, type = 'event', ts) {
        const timestamp = ts || new Date().toISOString();
        const entry = { event, timestamp, type };

        if (type === 'manual') {
            S.w.manualLogs.push({ text: event, timestamp });
        } else {
            S.w.timeline.push(entry);
        }

        // Mark button as fired for standard events
        if (type === 'event') {
            const btn = document.querySelector(`.tl-btn[data-event="${event}"]`);
            if (btn && event !== 'Test started') {
                btn.disabled = false; // enable first then fire
            }
            if (btn) { btn.disabled = true; btn.classList.add('fired'); }
        }

        // Enable remaining buttons when test starts
        if (event === 'Test started') {
            document.querySelectorAll('.tl-btn').forEach(b => {
                if (!b.classList.contains('fired')) b.disabled = false;
            });
        }

        this.renderFeed();

        // Auto-log CD termed to feed with special type
        if (event.includes('Terminated by Security') || event.includes('TERM')) {
            // Already typed correctly
        }
    },

    addManual() {
        const input = document.getElementById('fManualEntry');
        const text = input.value.trim();
        if (!text) return;
        this.addEvent(text, 'manual');
        input.value = '';
        toast(I18n.t('toasts.entry_logged'), 'success');
    },

    renderFeed() {
        const feed = document.getElementById('activityFeed');
        if (!feed) return;
        const all = [
            ...S.w.timeline.map(e => {
                if (e.type) return e;
                // Fallback for old logs
                let type = 'event';
                if (e.event.includes('CHANGED') || e.event.includes('GEÄNDERT')) type = 'alert';
                else if (e.event === 'Test started' || e.event === 'Test gestartet') type = 'start';
                else if (e.event === 'Test stopped' || e.event === 'Test gestoppt') type = 'end';
                return { ...e, type };
            }),
            ...S.w.manualLogs.map(e => ({ event: e.text, timestamp: e.timestamp, type: 'manual' }))
        ].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

        if (!all.length) {
            feed.innerHTML = `<div class="text-mid" style="text-align:center;padding:16px;font-size:11px">${I18n.t('dashboard.no_entries')}</div>`;
            return;
        }

        feed.innerHTML = all.map(e => {
            const ts = new Date(e.timestamp).toISOString().slice(11, 19);
            // Try to translate standard events
            let displayEv = e.event;
            const tlKey = 'timeline.' + e.event.toLowerCase().replace(/ /g, '_');
            const trans = I18n.t(tlKey);
            if (trans !== tlKey) displayEv = trans;

            return `<div class="feed-entry">
        <span class="feed-ts">[${ts}]</span>
        <span class="feed-ev type-${e.type}">${escHtml(displayEv)}</span>
      </div>`;
        }).join('');
        feed.scrollTop = feed.scrollHeight;
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// CASUALTY LOGIC
// ═══════════════════════════════════════════════════════════════════════════════

const Casualty = {
    renderAll() {
        const cdTotal = parseInt(document.getElementById('fCd').value) || 0;
        const sd = parseInt(document.getElementById('fSd').value) || 0;
        const mtf = parseInt(document.getElementById('fMtf').value) || 0;
        const rrt = parseInt(document.getElementById('fRrt').value) || 0;
        const persMax = sd + mtf + rrt;

        // Enforce bounds
        S.w.termSec = Math.min(S.w.termSec, cdTotal);
        S.w.termScp = Math.min(S.w.termScp, cdTotal - S.w.termSec);
        S.w.persLost = Math.min(S.w.persLost, persMax);

        // Render bars
        const secEl = document.getElementById('segTermSec');
        const scpEl = document.getElementById('segTermScp');
        const persEl = document.getElementById('segPersonnelLost');

        if (secEl) secEl.innerHTML = buildNumberSegBar('barTermSec', cdTotal, S.w.termSec, 'Casualty.setTermSec(');
        if (scpEl) scpEl.innerHTML = buildNumberSegBar('barTermScp', cdTotal - S.w.termSec, S.w.termScp, 'Casualty.setTermScp(');
        if (persEl) persEl.innerHTML = buildNumberSegBar('barPersLost', persMax, S.w.persLost, 'Casualty.setPersLost(');

        // Update labels
        const capSec = document.getElementById('capSecUsed');
        const capScp = document.getElementById('capScpUsed');
        const capPer = document.getElementById('capPersMax');

        if (capSec) capSec.textContent = `${S.w.termSec} / ${cdTotal}`;
        if (capScp) capScp.textContent = `${S.w.termScp} / ${cdTotal}`;
        if (capPer) capPer.textContent = `${S.w.persLost} / ${persMax}`;

        this.updateSurvival();
    },

    setTermSec(val) {
        if (S.w.termSec === val) return;
        S.w.termSec = val;
        if (S.timer.running) Timeline.addEvent(I18n.t('form.termed_security', { val }), 'termed');
        this.renderAll();
    },

    setTermScp(val) {
        if (S.w.termScp === val) return;
        S.w.termScp = val;
        if (S.timer.running) Timeline.addEvent(I18n.t('form.termed_scp', { val }), 'termed');
        this.renderAll();
    },

    setPersLost(val) {
        if (S.w.persLost === val) return;
        S.w.persLost = val;
        this.renderAll();
    },

    updateSurvival() {
        const cd = parseInt(document.getElementById('fCd').value) || 0;
        const sd = parseInt(document.getElementById('fSd').value) || 0;
        const mtf = parseInt(document.getElementById('fMtf').value) || 0;
        const rrt = parseInt(document.getElementById('fRrt').value) || 0;
        const total = cd + sd + mtf + rrt;
        if (total === 0) { this._setSurvival(100); return; }
        const lost = S.w.termSec + S.w.termScp + S.w.persLost;
        const rate = Math.round(((total - Math.min(lost, total)) / total) * 100);
        this._setSurvival(rate);
    },

    _setSurvival(rate) {
        const color = rate >= 75 ? 'var(--success)' : rate >= 40 ? 'var(--warning)' : 'var(--danger)';
        const el = document.getElementById('survivalPct');
        const bar = document.getElementById('survivalBar');
        if (el) { el.textContent = `${rate}%`; el.style.color = color; }
        if (bar) { bar.style.width = `${rate}%`; bar.style.background = color; }
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// FORM
// ═══════════════════════════════════════════════════════════════════════════════

const Form = {
    _buildFinalStatusBar() {
        const bar = document.getElementById('finalStatusBar');
        if (!bar) return;
        bar.innerHTML = buildSegBar('segFinalStatus',
            [
                { v: 'Success', l: '✅ Success', c: 'green' },
                { v: 'Aborted', l: '⚠ Aborted', c: 'yellow' },
                { v: 'Failed', l: '❌ Failed', c: 'red' }
            ],
            S.w.finalStatus, 'Form.setFinalStatus(', 'lg');
    },

    setFinalStatus(value) {
        S.w.finalStatus = value;
        S.w.finalSubStatus = '';
        syncSegBar('segFinalStatus', value);
        this._buildSubStatusBar(value);
    },

    _buildSubStatusBar(status) {
        const section = document.getElementById('subStatusSection');
        const bar = document.getElementById('subStatusBar');
        if (!section || !bar) return;
        const opts = SUBSTATUS_MAP[status];
        if (!opts || !opts.length) { section.classList.add('hidden'); return; }
        section.classList.remove('hidden');
        const colorMap = { Success: 'green', Aborted: 'yellow', Failed: 'red' };
        bar.innerHTML = buildSegBar('segSubStatus',
            opts.map(o => ({ v: o, l: 'substatus.' + o, c: colorMap[status] || 'muted' })),
            S.w.finalSubStatus, 'Form.setSubStatus(');
    },

    setSubStatus(value) {
        S.w.finalSubStatus = value;
        syncSegBar('segSubStatus', value);
    },

    updateClearance() {
        const level = parseInt(S.w.requiredClearance) || 0;
        const bar = document.getElementById('clearanceBar');
        if (!bar) return;
        let html = '';
        for (let i = 1; i <= 5; i++) {
            html += `<div class="cl-dot${i <= level ? ' active' : ''}" data-level="${i}"></div>`;
        }
        html += `<span style="margin-left:6px;font-size:10px;color:var(--text-dim);letter-spacing:1px">CLEARANCE LEVEL ${level}</span>`;
        bar.innerHTML = html;
    },

    updateSig() {
        const name = document.getElementById('fResearcher').value || 'N/A';
        const rank = document.getElementById('fRank').value || 'N/A';
        const date = new Date().toISOString().split('T')[0];
        const el = document.getElementById('sigBlock');
        if (el) el.innerHTML = `
      <span class="sig-line">
        Signed: <span class="sig-name">Researcher ${escHtml(name)}</span>
        &nbsp;|&nbsp; ${escHtml(rank)}
        &nbsp;|&nbsp; <span style="color:var(--text-dim)">${date}</span>
      </span>`;
    },

    _buildPayload() {
        return {
            scp: S.w.scp,
            requiredClearance: S.w.requiredClearance,
            location: S.w.location,
            equipment: {
                scramblers: document.getElementById('fScramblers').checked,
                bag: document.getElementById('fBag').checked,
                lavender: document.getElementById('fLavender').checked,
                cageNeeded: document.getElementById('fCage').checked
            },
            researcherName: document.getElementById('fResearcher').value.trim(),
            researcherRank: document.getElementById('fRank').value.trim(),
            ethicsObserver: document.getElementById('fEthics').checked,
            personnel: {
                cd: parseInt(document.getElementById('fCd').value) || 0,
                sd: parseInt(document.getElementById('fSd').value) || 0,
                mtf: parseInt(document.getElementById('fMtf').value) || 0,
                rrt: parseInt(document.getElementById('fRrt').value) || 0
            },
            startAlarmLevel: S.w.startAlarmLevel,
            startThreatLevel: S.w.startThreatLevel,
            startCDCAlert: S.w.startCDCAlert,
            endAlarmLevel: S.w.currentAlarmLevel,
            endThreatLevel: S.w.currentThreatLevel,
            endCDCAlert: S.w.currentCDCAlert,
            timeline: S.w.timeline,
            manualLogs: S.w.manualLogs,
            casualties: {
                terminatedBySecurity: S.w.termSec,
                killedBySCP: S.w.termScp,
                personnelLost: S.w.persLost
            },
            finalStatus: S.w.finalStatus,
            finalSubStatus: S.w.finalSubStatus,
            notes: document.getElementById('fNotes').value.trim()
        };
    },

    async submit() {
        const payload = this._buildPayload();
        if (!payload.scp) { toast(I18n.t('toasts.select_scp'), 'error'); return; }
        if (!payload.researcherName) { toast(I18n.t('toasts.enter_name'), 'error'); return; }
        try {
            if (S.editMode && S.currentId) {
                await API.update(S.currentId, payload);
                toast(I18n.t('toasts.log_updated'), 'success');
            } else {
                await API.create(payload);
                toast(I18n.t('toasts.log_submitted'), 'success');
            }
            Timer.reset();
            await Views.showDashboard();
        } catch (err) { toast(err.message, 'error'); }
    },

    async saveDraft() {
        const payload = this._buildPayload();
        if (!payload.scp) { toast(I18n.t('toasts.select_scp'), 'error'); return; }
        try {
            if (S.editMode && S.currentId) {
                await API.update(S.currentId, payload);
            } else {
                const saved = await API.create(payload);
                S.currentId = saved.id;
                S.editMode = true;
            }
            toast(I18n.t('toasts.draft_saved'), 'success');
        } catch (err) { toast(err.message, 'error'); }
    },

    _fill(log) {
        if (log.scp && S.scps[log.scp]) {
            document.getElementById('scpSearchInput').value = `SCP-${log.scp} — ${S.scps[log.scp].name || ''}`;
            ScpSearch.renderHeader(log.scp, S.scps[log.scp]);
            document.getElementById('scpClassDisplay').innerHTML =
                `<span class="class-badge ${S.scps[log.scp].class || ''}">${(S.scps[log.scp].class || '').toUpperCase()}</span>`;
        }
        S.w.scp = log.scp || '';

        S.w.requiredClearance = log.requiredClearance || 0;
        S.w.location = log.location || 'c1';

        document.getElementById('fScramblers').checked = !!log.equipment?.scramblers;
        document.getElementById('fBag').checked = !!log.equipment?.bag;
        document.getElementById('fLavender').checked = !!log.equipment?.lavender;
        document.getElementById('fCage').checked = !!log.equipment?.cageNeeded;
        document.getElementById('fResearcher').value = log.researcherName || '';
        document.getElementById('fRank').value = log.researcherRank || '';
        document.getElementById('fCd').value = log.personnel?.cd ?? 1;
        document.getElementById('fSd').value = log.personnel?.sd ?? 2;
        document.getElementById('fMtf').value = log.personnel?.mtf ?? 2;
        document.getElementById('fRrt').value = log.personnel?.rrt ?? 0;
        document.getElementById('fEthics').checked = !!log.ethicsObserver;
        document.getElementById('fNotes').value = log.notes || '';

        // Alert state
        S.w.startAlarmLevel = log.startAlarmLevel || 'None';
        S.w.startThreatLevel = log.startThreatLevel || 'Low';
        S.w.startCDCAlert = log.startCDCAlert || 'Unknown';
        S.w.currentAlarmLevel = log.endAlarmLevel || 'None';
        S.w.currentThreatLevel = log.endThreatLevel || 'Low';
        S.w.currentCDCAlert = log.endCDCAlert || 'Unknown';

        S.w.finalStatus = log.finalStatus || 'Success';
        S.w.finalSubStatus = log.finalSubStatus || '';
        S.w.timeline = log.timeline || [];
        S.w.manualLogs = log.manualLogs || [];

        // Casualty state
        S.w.termSec = log.casualties?.terminatedBySecurity ?? 0;
        S.w.termScp = log.casualties?.killedBySCP ?? 0;
        S.w.persLost = log.casualties?.personnelLost ?? 0;

        this.updateClearance();
        Casualty.renderAll();
        this.updateSig();
        this._buildFinalStatusBar();
        this._buildSubStatusBar(S.w.finalStatus);
        Timeline.renderFeed();
        updateCurrentAlarmDisplay();
    },

    _clear() {
        S.w = JSON.parse(INITIAL_STATE);
        ScpSearch.clear();

        document.getElementById('fScramblers').checked = false;
        document.getElementById('fBag').checked = false;
        document.getElementById('fLavender').checked = false;
        document.getElementById('fCage').checked = false;
        document.getElementById('fResearcher').value = S.settings.default_researcher_name || '';
        document.getElementById('fRank').value = S.settings.default_researcher_rank || '';
        document.getElementById('fCd').value = '1';
        document.getElementById('fSd').value = '2';
        document.getElementById('fMtf').value = '2';
        document.getElementById('fRrt').value = '0';
        document.getElementById('fEthics').checked = false;
        document.getElementById('fNotes').value = '';
        this.updateClearance();
        Casualty.renderAll();
        this.updateSig();
        this._buildFinalStatusBar();
        this._buildSubStatusBar('Success');
        Timeline.renderFeed();
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// VIEWS
// ═══════════════════════════════════════════════════════════════════════════════

const Views = {
    async showDashboard() {
        Timer.reset();
        try {
            await loadAll();
        } catch (err) {
            console.error('Failed to load dashboard data:', err);
            toast(I18n.t('toasts.server_error'), 'error');
        }
        Dashboard.render();
        _setView('viewDashboard');
    },

    showCreate(existingLog = null) {
        S.editMode = !!existingLog;
        S.currentId = existingLog?.id ?? null;
        Timer.reset();

        document.getElementById('createTitle').textContent = existingLog ? I18n.t('app.edit_test_log') : I18n.t('app.new_test_log');

        Form._clear();
        if (existingLog) Form._fill(existingLog);

        Alerts.renderStartRows();
        Alerts.renderLiveRows();
        Timeline.renderButtons();

        // Re-sync seg bars after rendering
        syncSegBar('segStartAlarm', S.w.startAlarmLevel);
        syncSegBar('segStartThreat', S.w.startThreatLevel);
        syncSegBar('segStartCDC', S.w.startCDCAlert);
        syncSegBar('segLiveAlarm', S.w.currentAlarmLevel);
        syncSegBar('segLiveThreat', S.w.currentThreatLevel);
        syncSegBar('segLiveCDC', S.w.currentCDCAlert);

        _setView('viewCreate');
    },

    async showDetail(id) {
        Timer.reset();
        S.currentId = id;
        const log = S.logs.find(l => l.id === id);
        if (!log) { toast('Log not found', 'error'); return; }
        Detail.render(log);
        _setView('viewDetail');
    }
};

function _setView(id) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ═══════════════════════════════════════════════════════════════════════════════
// DASHBOARD
// ═══════════════════════════════════════════════════════════════════════════════

const Dashboard = {
    render() {
        const search = document.getElementById('filterSearch').value.toLowerCase();
        const status = document.getElementById('filterStatus').value;
        const cls = document.getElementById('filterClass').value;
        const alarm = document.getElementById('filterAlarm').value;
        const breachOnly = document.getElementById('filterBreachOnly')?.checked;

        // 0. Update UI state (Breach button)
        const activeBreaches = Breach.getActiveBreaches();
        const endBtn = document.getElementById('endBreachBtn');
        if (endBtn) {
            if (activeBreaches.length > 0) endBtn.classList.remove('hidden');
            else endBtn.classList.add('hidden');
        }

        // 1. Filter Logs
        const filteredLogs = S.logs.filter(l => {
            const scp = S.scps[l.scp] || {};
            const nameHit = `scp-${l.scp} ${l.researcherName} ${scp.name || ''}`.toLowerCase().includes(search);
            const statHit = !status || l.finalStatus === status;
            const clsHit = !cls || scp.class === cls;
            const alarmHit = !alarm || l.endAlarmLevel === alarm || l.startAlarmLevel === alarm;
            const breachHit = !breachOnly || l.finalSubStatus === 'SCP Breach';
            return nameHit && statHit && clsHit && alarmHit && breachHit;
        }).map(l => ({ ...l, _type: 'log' }));

        // 2. Filter Events
        const filteredEvents = S.events.filter(ev => {
            const scp = S.scps[ev.scp] || {};
            const nameHit = `scp-${ev.scp} ${ev.researcherName} ${scp.name || ''}`.toLowerCase().includes(search);
            const statHit = !status || ev.type === status || (status === 'Failed' && ev.type === 'BREACH'); // Breach is a failure
            const clsHit = !cls || scp.class === cls || (ev.scp === 'NUKE' && !cls) || (ev.type === 'BROADCAST' && !cls);
            const alarmHit = !alarm || (alarm === 'Breach' && ev.type === 'BREACH');
            const breachHit = !breachOnly || ev.type === 'BREACH' || ev.type === 'CDC_RIOT' || ev.type === 'BREACH_END';
            return nameHit && statHit && clsHit && alarmHit && breachHit;
        }).map(ev => ({ ...ev, _type: 'event' }));

        // 3. Combine and Sort
        const combined = [...filteredLogs, ...filteredEvents].sort((a, b) =>
            new Date(b.createdAt) - new Date(a.createdAt)
        );

        document.getElementById('dashLogCount').textContent =
            I18n.t('dashboard.total_entries', { count: combined.length });
        document.getElementById('dashDate').textContent =
            new Date().toISOString().replace('T', ' ').slice(0, 19) + I18n.t('form.utc');

        const grid = document.getElementById('logGrid');
        if (!combined.length) {
            grid.innerHTML = `<div class="empty-state">
        <span class="big">☣</span>
        <p>${!S.logs.length && !S.events.length ? I18n.t('dashboard.no_logs') : I18n.t('dashboard.no_entries')}</p>
      </div>`;
            return;
        }

        grid.innerHTML = combined.map(item =>
            item._type === 'log' ? this._cardHtml(item) : this._eventCardHtml(item)
        ).join('');
    },

    _eventCardHtml(ev) {
        const type = (ev.type || 'EVENT').toLowerCase();
        const date = ev.createdAt ? ev.createdAt.replace('T', ' ').slice(0, 16) + ' UTC' : '—';
        const scp = S.scps[ev.scp] || {};

        let icon = '📡';
        if (ev.type === 'WARHEAD') icon = '☢';
        if (ev.type === 'BREACH') icon = '⚠️';
        if (ev.type === 'CDC_RIOT') icon = '🟠';
        if (ev.type === 'BREACH_END') icon = '✔️';

        return `
    <div class="log-card event-card status-${type}">
      <div class="log-card-top">
        <span class="card-scp-num">${icon} ${ev.type}</span>
        <div class="card-badges">
          <span class="status-pill ${type}">${ev.type}</span>
        </div>
      </div>
      <div class="log-card-body">
        <div class="card-meta">
          <strong>${ev.researcherName || '—'}</strong> · ${ev.researcherRank || ''}
          <br>${date}
        </div>
        <div class="event-status-box">
          ${ev.status}
        </div>
        ${(ev.type === 'BREACH' || ev.type === 'BREACH_END') && ev.scp ? `
          <div class="scp-identity-mini class-${scp.class || ''}">
            <strong>SCP-${ev.scp}</strong> ${scp.name || ''}
          </div>
        ` : ''}
      </div>
      <div class="log-card-foot" onclick="event.stopPropagation()">
        <button class="btn btn-danger btn-xs" onclick="Dashboard.deleteEvent('${ev.id}')">✕ ${I18n.t('app.delete')}</button>
      </div>
    </div>`;
    },

    async deleteEvent(id) {
        //! IMPLEMENT OWN CONFIRM DIALOG FOR EVENTS
        try {
            const ev = S.events.find(e => e.id === id);
            if (!ev) return;

            // Find linked event
            let linkedId = null;
            if (ev.type === 'BREACH' || ev.type === 'CDC_RIOT' || ev.type === 'BREACH_END') {
                if (ev.linkedEventId) {
                    linkedId = ev.linkedEventId;
                } else {
                    // If it's a BREACH or CDC_RIOT, find the BREACH_END that points to it
                    const linked = S.events.find(e => e.type === 'BREACH_END' && e.linkedEventId === id);
                    if (linked) linkedId = linked.id;
                }
            }

            await API.removeEvent(id);
            if (linkedId) {
                await API.removeEvent(linkedId);
            }

            toast(I18n.t('toasts.event_deleted'));
            await loadAll();
            this.render();
        } catch (err) { toast(err.message, 'error'); }
    },

    _cardHtml(log) {
        const scp = S.scps[log.scp] || {};
        const status = (log.finalStatus || 'unknown').toLowerCase();
        const date = log.createdAt ? log.createdAt.replace('T', ' ').slice(0, 16) + ' UTC' : '—';
        const surv = log.survivalRate ?? 100;
        const survCls = surv >= 75 ? 'text-success' : surv >= 40 ? 'text-warning' : 'text-danger';

        const alarmChip = (label, val) =>
            val && val !== 'None' && val !== 'Low' && val !== 'Unknown'
                ? `<span class="alert-chip ${ALERT_CSS_MAP[val] || 'none'}">${val === 'Chaos Insurgency' ? 'C.I.' : val}</span>`
                : '';

        return `
    <div class="log-card status-${status}" onclick="Views.showDetail('${log.id}')">
      <div class="log-card-top">
        <span class="card-scp-num">SCP-${log.scp || '???'}</span>
        <div class="card-badges">
          ${scp.class ? `<span class="class-badge ${scp.class}">${scp.class.toUpperCase()}</span>` : ''}
          <span class="status-pill ${status}">${I18n.t('statuses.' + status)}${log.finalSubStatus ? ` — ${I18n.t('substatus.' + log.finalSubStatus)}` : ''}</span>
        </div>
      </div>
      <div class="log-card-body">
        <div class="card-meta">
          <strong>${log.researcherName || '—'}</strong>
          ${log.researcherRank ? `· ${log.researcherRank}` : ''}
          <br>${date}<br>
          ${(log.location || '').toUpperCase()} · CL ${log.requiredClearance} ·
          <span class="${survCls}">Surv. ${surv}%</span>
        </div>
        <div class="personnel-badges">
          <span class="badge badge-cd">CD ${log.personnel?.cd || 0}</span>
          <span class="badge badge-sd">SD ${log.personnel?.sd || 0}</span>
          <span class="badge badge-mtf">MTF ${log.personnel?.mtf || 0}</span>
          <span class="badge badge-rrt">RRT ${log.personnel?.rrt || 0}</span>
        </div>
        <div class="card-alert-strip">
          ${alarmChip('alarm', log.endAlarmLevel)}
          ${log.endThreatLevel !== 'Low' ? `<span class="alert-chip ${ALERT_CSS_MAP[log.endThreatLevel] || 'none'}">THREAT: ${log.endThreatLevel}</span>` : ''}
          ${log.endCDCAlert !== 'Unknown' ? `<span class="alert-chip ${ALERT_CSS_MAP[log.endCDCAlert] || 'none'}">CDC: ${log.endCDCAlert}</span>` : ''}
        </div>
      </div>
      <div class="log-card-foot" onclick="event.stopPropagation()">
        <button class="btn btn-ghost btn-xs" onclick="Views.showDetail('${log.id}')">${I18n.t('app.view')}</button>
        <button class="btn btn-ghost btn-xs" onclick="Dashboard.editLog('${log.id}')">${I18n.t('app.edit')}</button>
        <button class="btn btn-ghost btn-xs" onclick="Dashboard.exportLog('${log.id}')">${I18n.t('app.export')}</button>
        <button class="btn btn-danger btn-xs" onclick="Dashboard.deleteLog('${log.id}')">✕</button>
      </div>
    </div>`;
    },

    async editLog(id) {
        const log = S.logs.find(l => l.id === id);
        if (!log) return;
        Views.showCreate(log);
    },

    exportLog(id) {
        const a = document.createElement('a');
        a.href = `/api/logs/${id}/export`;
        a.click();
    },

    async deleteLog(id) {
        if (!confirm(I18n.t('app.delete') + '?')) return;
        try {
            await API.remove(id);
            toast(I18n.t('toasts.log_deleted'));
            await loadAll();
            this.render();
        } catch (err) { toast(err.message, 'error'); }
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// DETAIL VIEW
// ═══════════════════════════════════════════════════════════════════════════════

const Detail = {
    render(log) {
        const scp = S.scps[log.scp] || {};
        const date = log.createdAt?.split('T')[0] || '—';
        const surv = log.survivalRate ?? 100;
        const survColor = surv >= 75 ? 'var(--success)' : surv >= 40 ? 'var(--warning)' : 'var(--danger)';
        const status = (log.finalStatus || 'unknown').toLowerCase();
        const classStr = (scp.class || '');

        const allEvents = [
            ...(log.timeline || []).map(e => {
                if (e.type) return e;
                let type = 'event';
                if (e.event.includes('CHANGED') || e.event.includes('GEÄNDERT')) type = 'alert';
                else if (e.event.includes('started') || e.event.includes('gestartet')) type = 'start';
                else if (e.event.includes('stopped') || e.event.includes('gestoppt')) type = 'end';
                return { ...e, type };
            }),
            ...(log.manualLogs || []).map(e => ({ event: e.text, timestamp: e.timestamp, type: 'manual' }))
        ].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

        const feedHtml = allEvents.map(e => {
            const ts = new Date(e.timestamp).toISOString().replace('T', ' ').slice(0, 19);
            return `<div class="feed-entry"><span class="feed-ts">[${ts}]</span><span class="feed-ev type-${e.type}">${escHtml(e.event)}</span></div>`;
        }).join('') || `<div class="text-mid" style="font-size:11px;text-align:center;padding:16px">${I18n.t('form.no_events')}</div>`;

        const alertCard = (label, startVal, endVal, color) =>
            `<div class="detail-alert-card">
        <div class="dac-label">${label}</div>
        <div class="dac-val">
          <span class="alert-chip ${ALERT_CSS_MAP[startVal] || 'none'}">START: ${startVal}</span>
          &nbsp;→&nbsp;
          <span class="alert-chip ${ALERT_CSS_MAP[endVal] || 'none'}">END: ${endVal}</span>
        </div>
      </div>`;

        document.getElementById('detailContent').innerHTML = `
      ${scp.class ? `
      <div class="scp-identity class-${classStr}" style="margin-bottom:14px">
        <div class="scp-id-num"><span class="chevron">›</span>SCP-${log.scp}</div>
        <div>
          <div class="scp-id-name">${scp.name || ''}</div>
          <div class="scp-id-class ${classStr}">${classStr.toUpperCase()}</div>
          <div class="scp-id-meta">
            ${scp.sector ? `<span><span class="dot"></span>${I18n.t('form.sector')} — ${scp.sector}</span>` : ''}
            <span><span class="dot"></span>${I18n.t('form.clearance')} ${log.requiredClearance}</span>
            <span><span class="dot"></span>${(log.location || '').toUpperCase()}</span>
          </div>
        </div>
        <div style="margin-left:auto;display:flex;flex-direction:column;align-items:flex-end;gap:6px">
          <span class="status-pill ${status}">${I18n.t('statuses.' + status) || log.finalStatus}${log.finalSubStatus ? ` — ${I18n.t('substatus.' + log.finalSubStatus)}` : ''}</span>
          <span style="font-size:11px;color:var(--text-dim)">${date}</span>
        </div>
      </div>` : ''}

      <div class="detail-grid">
        <div>
          <div class="section">
            <div class="section-header"><span class="section-title">${I18n.t('form.pre_start').split(' — ')[1]}</span></div>
            <div class="section-body" style="font-size:12px">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px 16px">
                <span class="text-dim">${I18n.t('form.researcher_name')}</span><span>${escHtml(log.researcherName || '—')} · ${escHtml(log.researcherRank || '')}</span>
                <span class="text-dim">${I18n.t('form.ethics_observer')}</span><span>${log.ethicsObserver ? '✓ ' + I18n.t('form.yes') : '— ' + I18n.t('form.no')}</span>
                <span class="text-dim">${I18n.t('form.special_equipment')}</span><span>${_equipStr(log.equipment)}</span>
              </div>
            </div>
          </div>

          <div class="section">
            <div class="section-header"><span class="section-title">${I18n.t('form.personnel_researcher').split(' — ')[1]}</span></div>
            <div class="section-body">
              <div class="personnel-badges">
                <span class="badge badge-cd">CD ${log.personnel?.cd || 0}</span>
                <span class="badge badge-sd">SD ${log.personnel?.sd || 0}</span>
                <span class="badge badge-mtf">MTF ${log.personnel?.mtf || 0}</span>
                <span class="badge badge-rrt">RRT ${log.personnel?.rrt || 0}</span>
              </div>
            </div>
          </div>

          <div class="section">
            <div class="section-header"><span class="section-title">Alert State</span></div>
            <div class="section-body">
              <div class="detail-alert-grid">
                ${alertCard(I18n.t('form.alarm_level'), log.startAlarmLevel, log.endAlarmLevel)}
                ${alertCard(I18n.t('form.threat_level'), log.startThreatLevel, log.endThreatLevel)}
                ${alertCard(I18n.t('form.cdc_alert'), log.startCDCAlert, log.endCDCAlert)}
              </div>
            </div>
          </div>

          <div class="section">
            <div class="section-header"><span class="section-title">${I18n.t('form.casualties_performance').split(' — ')[1]}</span></div>
            <div class="section-body" style="font-size:12px">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px 16px">
                <span class="text-dim">${I18n.t('form.casualties.terminated')}</span><span style="color:var(--sd)">${log.casualties?.terminatedBySecurity || 0}</span>
                <span class="text-dim">${I18n.t('form.casualties.killed_scp')}</span><span style="color:var(--danger)">${log.casualties?.killedBySCP || 0}</span>
                <span class="text-dim">${I18n.t('form.casualties.personnel_lost').split(' (')[0]}</span><span style="color:var(--mtf)">${log.casualties?.personnelLost || 0}</span>
              </div>
              <div class="survival-meter mt-8">
                <div class="survival-row">
                  <span class="text-dim" style="font-size:10px;letter-spacing:1px;text-transform:uppercase">${I18n.t('form.casualties.survival_rate')}</span>
                  <span style="font-family:var(--font-hud);font-size:22px;color:${survColor}">${surv}%</span>
                </div>
                <div class="survival-bar-wrap">
                  <div class="survival-bar-fill" style="width:${surv}%;background:${survColor}"></div>
                </div>
              </div>
            </div>
          </div>

          ${log.notes ? `<div class="section">
            <div class="section-header"><span class="section-title">${I18n.t('form.notes')}</span></div>
            <div class="section-body" style="font-size:12px;white-space:pre-wrap">${escHtml(log.notes)}</div>
          </div>` : ''}
        </div>

        <div>
          <div class="section" style="height:100%">
            <div class="section-header"><span class="section-title">${I18n.t('form.timeline_events').split(' — ')[1]}</span></div>
            <div class="section-body">
              <div class="activity-feed" style="max-height:460px">${feedHtml}</div>
            </div>
          </div>
        </div>
      </div>

      <div class="sig-block mt-14">
        <div class="sig-line">Signed: <span class="sig-name">Researcher ${escHtml(log.researcherName || 'N/A')}</span> &nbsp;|&nbsp; ${escHtml(log.researcherRank || 'N/A')} &nbsp;|&nbsp; <span class="text-dim">${date}</span></div>
        <div style="font-size:10px;color:var(--text-dim);margin-top:3px">Log ID: ${log.id}</div>
      </div>`;
    },

    export() { if (S.currentId) Dashboard.exportLog(S.currentId); },
    async edit() {
        const log = S.logs.find(l => l.id === S.currentId);
        if (log) Views.showCreate(log);
    },
    async delete() {
        if (S.currentId) await Dashboard.deleteLog(S.currentId);
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// BREACH & NUKE SYSTEM
// ═══════════════════════════════════════════════════════════════════════════════

const Breach = {
    selectedScp: null,
    showModal() { document.getElementById('breachModal').classList.remove('hidden'); },
    closeModal() { document.getElementById('breachModal').classList.add('hidden'); this.selectedScp = null; document.getElementById('breachScpSearch').value = ''; document.getElementById('breachSelectedInfo').innerHTML = ''; },
    filter() {
        const q = document.getElementById('breachScpSearch').value.trim().toLowerCase();
        const drop = document.getElementById('breachAutocomplete');
        if (!q) { drop.classList.add('hidden'); return; }
        const matches = Object.entries(S.scps).filter(([num, d]) => num.includes(q) || (d.name || '').toLowerCase().includes(q)).slice(0, 10);
        if (!matches.length) { drop.classList.add('hidden'); return; }
        drop.innerHTML = matches.map(([num, d]) => `<div class="scp-ac-item" onclick="Breach.select('${num}')"><span>SCP-${num}</span> <span class="scp-ac-name">${d.name || ''}</span></div>`).join('');
        drop.classList.remove('hidden');
        this._focusIdx = -1;
    },
    _focusIdx: -1,
    keyNav(e) {
        const drop = document.getElementById('breachAutocomplete');
        const items = drop.querySelectorAll('.scp-ac-item');
        if (drop.classList.contains('hidden') || !items.length) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); this._focusIdx = Math.min(this._focusIdx + 1, items.length - 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); this._focusIdx = Math.max(this._focusIdx - 1, 0); }
        else if (e.key === 'Enter') { e.preventDefault(); const focused = this._focusIdx >= 0 ? items[this._focusIdx] : items[0]; if (focused) focused.click(); return; }
        else if (e.key === 'Escape') { drop.classList.add('hidden'); return; }
        items.forEach((it, i) => it.classList.toggle('focused', i === this._focusIdx));
    },
    select(num) {
        const data = S.scps[num];
        this.selectedScp = num;
        document.getElementById('breachScpSearch').value = `SCP-${num}`;
        document.getElementById('breachAutocomplete').classList.add('hidden');
        document.getElementById('breachSelectedInfo').innerHTML = `<div class="scp-identity class-${data.class || ''}" style="padding:10px; margin-top:5px"><div class="scp-id-num" style="font-size:24px">SCP-${num}</div><div class="scp-id-name" style="font-size:14px">${data.name || ''}</div></div>`;
    },
    async submit() {
        if (!this.selectedScp) { toast(I18n.t('toasts.select_scp'), 'error'); return; }
        const payload = {
            type: 'BREACH',
            scp: this.selectedScp,
            researcherName: 'SITE-SECURITY',
            researcherRank: 'AUTOMATED-ALERT',
            status: 'Containment Breach',
            createdAt: new Date().toISOString()
        };
        try {
            await API.createEvent(payload);
            toast(I18n.t('toasts.breach_logged'), 'success');
            this.closeModal();
            await loadAll();
            Dashboard.render();
        } catch (err) { toast(err.message, 'error'); }
    },
    async submitCDCRiot() {
        const payload = {
            type: 'CDC_RIOT',
            researcherName: 'SITE-SECURITY',
            researcherRank: 'AUTOMATED-ALERT',
            status: 'CDC Riot / Civil Unrest',
            createdAt: new Date().toISOString()
        };
        try {
            await API.createEvent(payload);
            toast(I18n.t('toasts.cdc_riot_logged'), 'success');
            await loadAll();
            Dashboard.render();
        } catch (err) { toast(err.message, 'error'); }
    },
    showEndModal() {
        const activeBreaches = this.getActiveBreaches();
        const list = document.getElementById('activeBreachList');
        if (!activeBreaches.length) {
            list.innerHTML = `<p>${I18n.t('events.no_active_breaches') || 'No active breaches.'}</p>`;
        } else {
            list.innerHTML = activeBreaches.map(b => {
                const scp = S.scps[b.scp] || {};
                const name = b.type === 'CDC_RIOT' ? I18n.t('events.cdc_riot') : `<strong>SCP-${b.scp}</strong> ${scp.name || ''}`;
                const cls = b.type === 'CDC_RIOT' ? 'class-cdc' : `class-${scp.class || ''}`;
                return `
                    <div class="scp-identity-mini ${cls} flex justify-between items-center" style="padding:10px">
                        <span>${name}</span>
                        <button class="btn btn-success btn-xs" onclick="Breach.submitEnd('${b.id}', '${b.scp || ''}')">${I18n.t('events.log_breach_end')}</button>
                    </div>
                `;
            }).join('');
        }
        document.getElementById('breachEndModal').classList.remove('hidden');
    },
    closeEndModal() { document.getElementById('breachEndModal').classList.add('hidden'); },
    getActiveBreaches() {
        const breaches = S.events.filter(e => e.type === 'BREACH' || e.type === 'CDC_RIOT');
        const endedIds = S.events.filter(e => e.type === 'BREACH_END').map(e => e.linkedEventId);
        return breaches.filter(b => !endedIds.includes(b.id));
    },
    async submitEnd(breachId, scpNum) {
        const payload = {
            type: 'BREACH_END',
            scp: scpNum,
            linkedEventId: breachId,
            researcherName: 'SITE-SECURITY',
            researcherRank: 'AUTOMATED-ALERT',
            status: 'Breach Terminated',
            createdAt: new Date().toISOString()
        };
        try {
            await API.createEvent(payload);
            toast(I18n.t('toasts.breach_ended'), 'success');
            this.closeEndModal();
            await loadAll();
            Dashboard.render();
        } catch (err) { toast(err.message, 'error'); }
    }
};

const Nuke = {
    showModal() { document.getElementById('nukeModal').classList.remove('hidden'); },
    closeModal() { document.getElementById('nukeModal').classList.add('hidden'); },
    async submit(message) {
        const payload = {
            type: 'WARHEAD',
            scp: 'NUKE',
            researcherName: 'SITE-COMMAND',
            researcherRank: 'ALPHA-WARHEAD',
            status: message,
            createdAt: new Date().toISOString()
        };
        try {
            await API.createEvent(payload);
            toast(I18n.t('toasts.nuke_logged'), 'warning');
            this.closeModal();
            await loadAll();
            Dashboard.render();
        } catch (err) { toast(err.message, 'error'); }
    }
};

const AlarmsMP = {
    showModal() {
        this._renderOptions();
        document.getElementById('alarmsModal').classList.remove('hidden');
    },
    closeModal() {
        document.getElementById('alarmsModal').classList.add('hidden');
    },
    _colorVar(value) {
        const map = {
            'None': '--alarm-none',
            'Class-D': '--alarm-cd',
            'Chaos Insurgency': '--alarm-ci',
            'Breach': '--alarm-breach',
            'Site Lockdown': '--alarm-lockdown'
        };
        return map[value] || '--text';
    },
    _renderOptions() {
        const grid = document.getElementById('alarmsGrid');
        if (!grid) return;
        const mainAlarms = ALARM_OPTS.filter(opt => opt.v !== 'None');
        const noneAlarm = ALARM_OPTS.find(opt => opt.v === 'None');
        grid.innerHTML = mainAlarms.map(opt => {
            const color = this._colorVar(opt.v);
            return `<button class="btn btn-ghost" style="height:80px; display:flex; align-items:center; justify-content:center; text-align:center; padding:0 12px; flex-direction:column; border:1px solid var(--border-3); color:var(${color}); border-color:var(${color});" onclick="AlarmsMP.submit('${opt.v.replace(/'/g, "\\'")}')">
                        <span style="font-size:16px; font-weight:700">${I18n.t(opt.l)}</span>
                    </button>`;
        }).join('') + (noneAlarm ? `
                    <button class="btn btn-ghost" style="grid-column:1/-1; height:48px; display:flex; align-items:center; justify-content:center; text-align:center; border:1px solid var(--border-3); color:var(--text-dim);" onclick="AlarmsMP.submit('None')">
                        <span style="font-size:13px">${I18n.t(noneAlarm.l)}</span>
                    </button>` : '');
    },
    async submit(value) {
        const payload = {
            type: 'ALARM',
            scp: 'SITE',
            researcherName: 'SITE-CONTROL',
            researcherRank: 'ALARM-CONSOLE',
            status: `Set Alarm to '${value}'`,
            createdAt: new Date().toISOString()
        };
        try {
            await API.createEvent(payload);
            toast(`${value} alarm logged`, value === 'None' ? 'success' : 'warning');
            S.w.currentAlarmLevel = value;
            updateCurrentAlarmDisplay();
            this.closeModal();
            await loadAll();
            Dashboard.render();
        } catch (err) { toast(err.message, 'error'); }
    }
};

const ThreatMP = {
    showModal() {
        this._renderOptions();
        document.getElementById('threatModal').classList.remove('hidden');
    },
    closeModal() {
        document.getElementById('threatModal').classList.add('hidden');
    },
    _colorVar(value) {
        const map = {
            'Low': '--threat-low',
            'Medium': '--threat-med',
            'High': '--threat-high'
        };
        return map[value] || '--text';
    },
    _renderOptions() {
        const grid = document.getElementById('threatGrid');
        if (!grid) return;
        grid.innerHTML = THREAT_OPTS.map(opt => {
            const color = this._colorVar(opt.v);
            return `<button class="btn btn-ghost" style="height:80px; display:flex; align-items:center; justify-content:center; text-align:center; padding:0 12px; flex-direction:column; border:1px solid var(--border-3); color:var(${color}); border-color:var(${color});" onclick="ThreatMP.submit('${opt.v.replace(/'/g, "\\'")}')">
                        <span style="font-size:16px; font-weight:700">${I18n.t(opt.l)}</span>
                    </button>`;
        }).join('');
    },
    _displayColor(value) {
        const map = {
            'Low': '--threat-low',
            'Medium': '--threat-med',
            'High': '--threat-high'
        };
        return map[value] || '--text';
    },
    _displayBgColor(value) {
        const map = {
            'Low': '--threat-bg-low',
            'Medium': '--threat-bg-med',
            'High': '--threat-bg-high'
        };
        return map[value] || '--text';
    },
    updateCurrentDisplay() {
        const el = document.getElementById('currentThreatDisplay');
        if (!el) return;
        el.textContent = `${I18n.t('form.threat_prefix')}${S.w.currentThreatLevel}`;
        el.style.color = `var(${this._displayColor(S.w.currentThreatLevel)})`;
        el.style.background = `var(${this._displayBgColor(S.w.currentThreatLevel)})`;
        el.style.borderColor = `var(${this._displayColor(S.w.currentThreatLevel)})`;
        el.classList.toggle('active', S.w.currentThreatLevel !== 'Low');
    },
    async submit(value) {
        const payload = {
            type: 'THREAT',
            scp: 'SITE',
            researcherName: 'SITE-CONTROL',
            researcherRank: 'THREAT-CONSOLE',
            status: `Set Threat to '${value}'`,
            createdAt: new Date().toISOString()
        };
        try {
            await API.createEvent(payload);
            toast(`${value} threat logged`, 'warning');
            S.w.currentThreatLevel = value;
            this.updateCurrentDisplay();
            this.closeModal();
            await loadAll();
            Dashboard.render();
        } catch (err) { toast(err.message, 'error'); }
    }
};

const CDCMP = {
    showModal() {
        this._renderOptions();
        document.getElementById('cdcModal').classList.remove('hidden');
    },
    closeModal() {
        document.getElementById('cdcModal').classList.add('hidden');
    },
    _colorVar(value) {
        const map = {
            'On': '--cdc-on',
            'Off': '--cdc-off'
        };
        return map[value] || '--text';
    },
    _displayColor(value) {
        const map = {
            'Unknown': '--cdc-unknown',
            'On': '--cdc-on',
            'Off': '--cdc-off'
        };
        return map[value] || '--text';
    },
    _displayBgColor(value) {
        const map = {
            'Unknown': '--cdc-bg-unknown',
            'On': '--cdc-bg-on',
            'Off': '--cdc-bg-off'
        };
        return map[value] || '--text';
    },
    updateCurrentDisplay() {
        const el = document.getElementById('currentCDCDisplay');
        if (!el) return;
        el.textContent = `${I18n.t('form.cdc_prefix')}${S.w.currentCDCAlert}`;
        el.style.color = `var(${this._displayColor(S.w.currentCDCAlert)})`;
        el.style.background = `var(${this._displayBgColor(S.w.currentCDCAlert)})`;
        el.style.borderColor = `var(${this._displayColor(S.w.currentCDCAlert)})`;
        el.classList.toggle('active', S.w.currentCDCAlert !== 'Unknown');
    },
    _renderOptions() {
        const grid = document.getElementById('cdcGrid');
        if (!grid) return;
        const opts = CDC_OPTS.filter(opt => opt.v !== 'Unknown');
        grid.innerHTML = opts.map(opt => {
            const color = this._colorVar(opt.v);
            return `<button class="btn btn-ghost" style="height:80px; display:flex; align-items:center; justify-content:center; text-align:center; padding:0 12px; flex-direction:column; border:1px solid var(--border-3); color:var(${color}); border-color:var(${color});" onclick="CDCMP.submit('${opt.v.replace(/'/g, "\\'")}')">
                        <span style="font-size:16px; font-weight:700">${I18n.t(opt.l)}</span>
                    </button>`;
        }).join('');
    },
    async submit(value) {
        const payload = {
            type: 'CDC',
            scp: 'SITE',
            researcherName: 'SITE-CONTROL',
            researcherRank: 'CDC-CONSOLE',
            status: value,
            createdAt: new Date().toISOString()
        };
        try {
            await API.createEvent(payload);
            toast(`${value} CDC alert logged`, value === 'Off' ? 'success' : 'warning');
            S.w.currentCDCAlert = value;
            this.updateCurrentDisplay();
            this.closeModal();
            await loadAll();
            Dashboard.render();
        } catch (err) { toast(err.message, 'error'); }
    }
};

const Broadcast = {
    showModal() { document.getElementById('broadcastModal').classList.remove('hidden'); },
    closeModal() { document.getElementById('broadcastModal').classList.add('hidden'); document.getElementById('fBroadcastContent').value = ''; },
    async submit() {
        const content = document.getElementById('fBroadcastContent').value.trim();
        if (!content) { toast(I18n.t('toasts.broadcast_placeholder'), 'error'); return; }
        const payload = {
            type: 'BROADCAST',
            scp: 'AUDIO',
            researcherName: 'SITE-COMMS',
            researcherRank: 'BROADCAST',
            status: content,
            createdAt: new Date().toISOString()
        };
        try {
            await API.createEvent(payload);
            toast(I18n.t('toasts.broadcast_logged'), 'info');
            this.closeModal();
            await loadAll();
            Dashboard.render();
        } catch (err) { toast(err.message, 'error'); }
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// UI HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

const UI = {
    showImport() {
        document.getElementById('importModal').classList.remove('hidden');
        document.getElementById('importTextarea').value = '';
    },
    closeImport() { document.getElementById('importModal').classList.add('hidden'); },
    async submitImport() {
        const content = document.getElementById('importTextarea').value.trim();
        if (!content) { toast(I18n.t('toasts.import_pasted'), 'error'); return; }
        try {
            const res = await fetch(`${API_BASE}/api/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            toast(I18n.t('toasts.log_imported'), 'success');
            this.closeImport();
            await Views.showDashboard();
        } catch (err) { toast(err.message, 'error'); }
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// UTILITIES
// ═══════════════════════════════════════════════════════════════════════════════

function escHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function _equipStr(eq) {
    if (!eq) return I18n.t('alerts.none');
    const items = [];
    if (eq.scramblers) items.push('Scramblers');
    if (eq.bag) items.push('Bag');
    if (eq.lavender) items.push('Lavender');
    if (eq.cageNeeded) items.push('Cage');
    return items.length ? items.join(', ') : I18n.t('alerts.none');
}

function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = (type === 'error' ? '✕ ' : type === 'success' ? '✓ ' : '') + msg;
    document.getElementById('toastContainer').appendChild(el);
    setTimeout(() => el.remove(), 3000);
}

function showError(err, type = 'RUNTIME_ERROR') {
    const overlay = document.getElementById('errorOverlay');
    const typeEl = document.getElementById('errorType');
    const msgEl = document.getElementById('errorMessage');
    if (!overlay || !typeEl || !msgEl) return;

    typeEl.textContent = type;
    msgEl.textContent = err.message || String(err);
    overlay.classList.remove('hidden');
}

// Close import modal on backdrop
document.getElementById('importModal').addEventListener('click', e => {
    if (e.target.id === 'importModal') UI.closeImport();
});

// Close autocomplete on outside click
document.addEventListener('click', e => {
    if (!e.target.closest('.scp-search-wrap'))
        document.getElementById('scpAutocomplete')?.classList.add('hidden');
});

// ═══════════════════════════════════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════════════════════════════════

(async () => {
    console.log('SSRP: Booting System...');
    try {
        await I18n.init();
        await loadAll();
        applySettings();
        Dashboard.render();
        updateCurrentAlertDisplays();
        console.log('SSRP: System Online');
    } catch (err) {
        console.error('SSRP: Fatal Error during boot:', err);
        showError(err, 'SYSTEM_BOOT_FAILURE');
    }
})();