/**
 * QNX MedGuard RT — Interactive Clinical Workbench Controller
 * Consumes byte-identical deterministic engine from ./engine/
 */

import {
  SCENARIOS,
  SCENARIO_IDS,
  SLA_LIMITS,
  runScenario,
  createLiveState,
  stepRealtimeState
} from './engine/medguardEngine.js';
import { auditScenarioRun, formatAuditSarif } from './engine/iec62304Audit.js';

const C11_SNIPPET = `/* target-qnx8/medguard_resmgr.c — QNX Neutrino 8.0 POSIX Resource Manager */
dispatch_t *dpp = dispatch_create_channel(-1, DISPATCH_FLAG_NOLOCK);
iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &g_connect_funcs,
                 _RESMGR_IO_NFUNCS, &g_io_funcs);
resmgr_attach(dpp, &rattr, "/dev/medguard", _FTYPE_ANY, 0,
              &g_connect_funcs, &g_io_funcs, &g_attr);

/* 1 kHz closed-loop safety pulse via CLOCK_MONOTONIC timer */
pulse_attach(dpp, 0, MEDGUARD_PULSE_TICK_1KHZ, medguard_pulse_1khz_handler, NULL);
SIGEV_PULSE_INIT(&sev, g_ctx.coid, MEDGUARD_PRIO_INTERLOCK, MEDGUARD_PULSE_TICK_1KHZ, 0);
timer_create(CLOCK_MONOTONIC, &sev, &g_ctx.tick_timer);

/* Eliminate priority inversion (1,680 us -> 94 us, -94.4%) */
pthread_mutexattr_setprotocol(&g_ctx.actuator_mtx_attr, PTHREAD_PRIO_INHERIT);
pthread_mutex_init(&g_ctx.actuator_mtx, &g_ctx.actuator_mtx_attr);

/* Bound background DICOM worker via POSIX SCHED_SPORADIC */
sp.sched_priority               = MEDGUARD_PRIO_DICOM_BURST;   /* 120 */
sp.sched_ss_low_priority        = MEDGUARD_PRIO_SPORADIC_LOW;  /*  40 */
sp.sched_ss_init_budget.tv_nsec = 80000L;   /* 80 us budget */
sp.sched_ss_repl_period.tv_nsec = 1000000L; /* 1 ms period  */
pthread_setschedparam(g_dicom_tid, SCHED_SPORADIC, &sp);`;

let liveState = createLiveState('nominal-or', true);
let currentRun = runScenario('nominal-or', { mitigated: true });
let currentAudit = auditScenarioRun(currentRun);
let streamTimer = null;
let toastTimer = null;

const el = (id) => document.getElementById(id);

function showToast(msg) {
  const t = el('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

const HUMAN_SCENARIOS = {
  'nominal-or': {
    pill: 'Normal Surgery',
    title: 'Normal Surgery: Anesthesia Infusion Pump & Surgical Robot Arm',
    desc: 'Propofol anesthesia is flowing steadily at 42.0 mL/hr while the surgical robot arm holds position at 6.4 Nm. QNX checks both devices 1,000 times per second for instant shutoff.'
  },
  'air-in-line': {
    pill: 'Air Bubble Alert',
    title: 'Air Bubble Detected in IV Line (Instant 112 us Valve Shutoff)',
    desc: 'The ultrasonic sensor catches an 84 uL air bubble (above the 50 uL medical safety limit) as IV line pressure jumps to 286 mmHg. QNX shuts the pinch valve in 112 us before it reaches the patient.'
  },
  'cobot-overtorque': {
    pill: 'Arm Collision',
    title: 'Surgical Robot Arm Collision (Instant 108 us Brake Lock)',
    desc: 'The surgical robot arm hits unexpected resistance at 23.4 Nm (above the 18.0 Nm ISO 13482 patient-safety ceiling). QNX locks the dual safety brakes in 108 us, stopping the arm in under 1.2 mm.'
  },
  'priority-inversion': {
    pill: 'Scan Overload Delay',
    title: 'Background Scan Overload: Unsafe 1,680 us Delay vs. Protected 94 us Shutoff',
    desc: 'A heavy background hospital imaging scan stalls the valve calibration task and delays emergency shutoff to 1,680 us (11.2x over limit). Turning on QNX priority protection slashes shutoff time to 94 us (-94.4%).'
  },
  'watchdog-starvation': {
    pill: 'Sensor Signal Lost',
    title: 'Sensor Signal Lost: Automatic Fail-Safe Lock (126 us)',
    desc: 'Two consecutive sensor heartbeats drop out on the operating-room bus. The QNX watchdog timer automatically closes the infusion valve and locks the robot arm brakes in 126 us.'
  }
};

function formatHumanState(state) {
  if (state === 'NOMINAL') return 'SAFE · MONITORING';
  if (state === 'SLA_BREACH') return 'UNSAFE DELAY';
  if (state === 'FAILSAFE_LOCK') return 'FAIL-SAFE LOCKED';
  return 'SAFETY SHUTOFF';
}

function buildScenarioPills() {
  const bar = el('scenarioPills');
  bar.innerHTML = '';
  for (const id of SCENARIO_IDS) {
    const sc = SCENARIOS[id];
    const h = HUMAN_SCENARIOS[id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'scenario-pill';
    btn.dataset.scenario = id;
    btn.setAttribute('role', 'tab');
    btn.textContent = h ? h.pill : sc.shortLabel;
    btn.addEventListener('click', () => loadScenario(id));
    bar.appendChild(btn);
  }
}

function loadScenario(scenarioId, mitigatedOverride) {
  const cfg = SCENARIOS[scenarioId];
  const mitigated =
    typeof mitigatedOverride === 'boolean' ? mitigatedOverride : cfg.defaultMitigated;
  currentRun = runScenario(scenarioId, { mitigated });
  currentAudit = auditScenarioRun(currentRun);
  liveState = createLiveState(scenarioId, mitigated);
  renderAll();
}

function drawWaveform(svgId, values, opts) {
  const svg = el(svgId);
  if (!svg) return;
  const W = 560;
  const H = 84;
  const padY = 8;
  const { min, max, stroke, fill, threshold, thresholdLabel } = opts;

  const gridLines = [21, 42, 63]
    .map((y) => `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#1E293B" stroke-width="1" />`)
    .join('');

  const vGrid = [112, 224, 336, 448]
    .map((x) => `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="#1E293B" stroke-width="1" stroke-dasharray="2 4" />`)
    .join('');

  const mapY = (v) => {
    const clamped = Math.max(min, Math.min(max, v));
    const ratio = (clamped - min) / (max - min || 1);
    return H - padY - ratio * (H - padY * 2);
  };

  let thresholdSvg = '';
  if (typeof threshold === 'number') {
    const ty = mapY(threshold);
    thresholdSvg = `
      <line x1="0" y1="${ty.toFixed(1)}" x2="${W}" y2="${ty.toFixed(1)}" stroke="#EF4444" stroke-width="1.2" stroke-dasharray="5 4" opacity="0.85" />
      <text x="${W - 6}" y="${Math.max(12, ty - 4).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#FCA5A5">${thresholdLabel}</text>
    `;
  }

  const stepX = values.length > 1 ? W / (values.length - 1) : W;
  const pts = values.map((v, i) => `${(i * stepX).toFixed(1)},${mapY(v).toFixed(1)}`);
  const polyline = pts.join(' ');
  const area = `0,${H} ${polyline} ${W},${H}`;

  const lastPt = pts[pts.length - 1].split(',');

  svg.innerHTML = `
    ${gridLines}
    ${vGrid}
    ${thresholdSvg}
    <polygon points="${area}" fill="${fill}" opacity="0.16" />
    <polyline points="${polyline}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
    <circle cx="${lastPt[0]}" cy="${lastPt[1]}" r="3.4" fill="${stroke}" />
  `;
}

function renderScope() {
  const buf = liveState.buffer;
  const latest = buf[buf.length - 1];
  const isBreach = liveState.snapshot.state === 'SLA_BREACH';
  const isTrip = liveState.snapshot.state !== 'NOMINAL';

  el('scopeTickBadge').textContent = `TICK #${liveState.snapshot.tickSeq}`;
  el('readoutFlow').textContent = latest.infusionFlowMlHr.toFixed(1);
  el('readoutBubble').textContent = liveState.snapshot.airBubbleUl.toFixed(1);
  el('readoutPressure').textContent = latest.linePressureMmHg.toFixed(1);
  el('readoutTorque').textContent = latest.cobotJoint3TorqueNm.toFixed(2);
  el('readoutJitter').textContent = latest.pulseJitterUs.toFixed(1);

  drawWaveform(
    'svgFlow',
    buf.map((s) => s.infusionFlowMlHr),
    {
      min: 0,
      max: 55,
      stroke: isTrip ? '#F87171' : '#14B8A6',
      fill: isTrip ? '#EF4444' : '#14B8A6'
    }
  );

  drawWaveform(
    'svgPressure',
    buf.map((s) => s.linePressureMmHg),
    {
      min: 0,
      max: 320,
      stroke: '#38BDF8',
      fill: '#38BDF8',
      threshold: 260,
      thresholdLabel: '260 mmHg'
    }
  );

  drawWaveform(
    'svgTorque',
    buf.map((s) => s.cobotJoint3TorqueNm),
    {
      min: 0,
      max: 26,
      stroke: '#FBBF24',
      fill: '#F59E0B',
      threshold: SLA_LIMITS.cobotTorqueLimitNm,
      thresholdLabel: '18.0 Nm ISO 13482'
    }
  );

  drawWaveform(
    'svgJitter',
    buf.map((s) => (s.cutoffLatencyUs > 0 && isBreach ? Math.min(450, s.pulseJitterUs) : s.pulseJitterUs)),
    {
      min: 0,
      max: isBreach ? 460 : 180,
      stroke: isBreach ? '#EF4444' : '#34D399',
      fill: isBreach ? '#EF4444' : '#10B981',
      threshold: SLA_LIMITS.cutoffLatencyUs,
      thresholdLabel: '150 us SLA'
    }
  );
}

function renderSchematic() {
  const snap = liveState.snapshot;
  const tripped = snap.state !== 'NOMINAL';
  const color = tripped ? '#DC2626' : '#0D9488';
  const marker = tripped ? 'url(#arrowCrimson)' : 'url(#arrowTeal)';

  el('schematicBadge').textContent = formatHumanState(snap.state);
  el('schematicBadge').className = `chip ${tripped ? 'chip-crimson' : 'chip-teal'}`;

  for (const pid of ['pathPumpToCore', 'pathCobotToCore', 'pathCoreToValve', 'pathCoreToBrake']) {
    const pathEl = el(pid);
    pathEl.setAttribute('stroke', color);
    pathEl.setAttribute('marker-end', marker);
  }
  el('pulseDotLeft').setAttribute('fill', color);
  el('pulseDotRight').setAttribute('fill', color);
  el('boxKernel').setAttribute('stroke', color);
  el('boxValve').setAttribute('stroke', color);
  el('boxBrake').setAttribute('stroke', color);

  el('svgInfusionFlow').textContent = `${snap.infusionFlowMlHr.toFixed(1)} mL/hr`;
  el('svgInfusionFlow').setAttribute('fill', snap.valveClosed ? '#DC2626' : '#0D9488');
  el('svgBubbleVal').textContent = `Air: ${snap.airBubbleUl.toFixed(1)} uL`;

  el('svgTorqueVal').textContent = `${snap.cobotJoint3TorqueNm.toFixed(2)} Nm`;
  el('svgTorqueVal').setAttribute(
    'fill',
    snap.cobotJoint3TorqueNm > SLA_LIMITS.cobotTorqueLimitNm ? '#DC2626' : '#0D9488'
  );

  el('svgKernelPolicy').textContent = `${snap.prioInheritEnabled ? 'PTHREAD_PRIO_INHERIT' : 'PTHREAD_PRIO_NONE'} · ${snap.schedSporadicEnabled ? 'SCHED_SPORADIC' : 'SCHED_RR'}`;
  el('svgKernelTiming').textContent = `Delay ${snap.pulseJitterUs.toFixed(1)} us · Shutoff ${snap.lastCutoffUs.toFixed(1)} us`;
  el('svgKernelTiming').setAttribute('fill', snap.state === 'SLA_BREACH' ? '#FCA5A5' : '#2DD4BF');

  el('svgValveStatus').textContent = snap.valveClosed ? 'CLOSED (STOPPED)' : 'OPEN (FLOWING)';
  el('svgValveStatus').setAttribute('fill', snap.valveClosed ? '#DC2626' : '#0D9488');

  el('svgBrakeStatus').textContent = snap.cobotBrakeLatched ? 'LOCKED (STOPPED)' : 'FREE (GUIDED)';
  el('svgBrakeStatus').setAttribute('fill', snap.cobotBrakeLatched ? '#DC2626' : '#0D9488');

  el('svgPpsSummary').textContent = `${formatHumanState(snap.state)} · ${snap.deadlineMisses} missed checks`;
  el('svgPpsSummary').setAttribute('fill', tripped ? '#DC2626' : '#0D9488');
}

function renderKpisAndHeader() {
  const snap = liveState.snapshot;
  const audit = currentAudit;
  const sc = currentRun.scenario;
  const h = HUMAN_SCENARIOS[liveState.scenarioId];

  // Active pill styling
  document.querySelectorAll('.scenario-pill').forEach((btn) => {
    const active = btn.dataset.scenario === liveState.scenarioId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  // Top status pill
  const pill = el('systemStatusPill');
  const pillText = el('systemStatusText');
  if (snap.state === 'NOMINAL') {
    pill.className = 'status-pill status-nominal';
    pillText.textContent = 'SAFETY MONITOR ACTIVE · 1,000 Hz';
  } else if (snap.state === 'SLA_BREACH') {
    pill.className = 'status-pill status-tripped';
    pillText.textContent = `UNSAFE DELAY · ${snap.lastCutoffUs.toFixed(0)} us`;
  } else if (snap.state === 'FAILSAFE_LOCK') {
    pill.className = 'status-pill status-warn';
    pillText.textContent = `FAIL-SAFE LOCK · ${snap.lastCutoffUs.toFixed(0)} us`;
  } else {
    pill.className = 'status-pill status-tripped';
    pillText.textContent = `SAFE SHUTOFF · ${snap.lastCutoffUs.toFixed(0)} us`;
  }

  // Scenario banner
  el('scenarioTitle').textContent = h ? h.title : sc.title;
  el('scenarioDesc').textContent = h ? h.desc : sc.clinicalContext;
  el('scenarioBanner').classList.toggle('banner-crimson', snap.state !== 'NOMINAL');

  // KPI 1: Cutoff Latency
  const cutoffEl = el('kpiCutoffVal');
  cutoffEl.textContent = `${snap.lastCutoffUs.toFixed(1)} us`;
  cutoffEl.className = `kpi-value mono ${snap.lastCutoffUs > SLA_LIMITS.cutoffLatencyUs ? 'val-crimson' : 'val-teal'}`;
  el('kpiCutoffSub').textContent =
    snap.lastCutoffUs === 0
      ? 'Ready & monitoring · 0 missed checks'
      : snap.lastCutoffUs <= SLA_LIMITS.cutoffLatencyUs
        ? `Instant shutoff verified (< 150 us limit)`
        : `EXCEEDS 150 us LIMIT · ${snap.deadlineMisses} missed checks`;

  // KPI 2: Pulse Jitter
  const jitterEl = el('kpiJitterVal');
  jitterEl.textContent = `${snap.pulseJitterUs.toFixed(1)} us`;
  jitterEl.className = `kpi-value mono ${snap.pulseJitterUs > SLA_LIMITS.pulseJitterP99Us ? 'val-crimson' : 'val-teal'}`;
  el('kpiJitterSub').textContent =
    snap.pulseJitterUs <= SLA_LIMITS.pulseJitterP99Us
      ? 'Steady QNX 1 kHz safety heartbeat'
      : 'Dangerous timing delay from scan overload';

  // KPI 3: Kernel Policy
  const polEl = el('kpiPolicyVal');
  polEl.textContent = snap.prioInheritEnabled ? 'Priority Boost ON' : 'Unprotected (Off)';
  polEl.className = `kpi-value kpi-value-sm ${snap.prioInheritEnabled ? 'val-teal' : 'val-crimson'}`;
  el('kpiPolicySub').textContent = snap.schedSporadicEnabled
    ? 'PTHREAD_PRIO_INHERIT · SCHED_SPORADIC'
    : 'PTHREAD_PRIO_NONE · SCHED_RR (unbounded)';

  // KPI 4: Compliance Verdict
  const verdEl = el('kpiVerdictVal');
  verdEl.textContent = `${audit.passedCount} / ${audit.totalRules} ${audit.allRulesPass ? 'PASS' : 'FAIL'}`;
  verdEl.className = `kpi-value mono ${audit.allRulesPass ? 'val-teal' : 'val-crimson'}`;
  el('kpiVerdictSub').textContent =
    audit.verdict === 'PASS'
      ? 'All pump & robot safety checks passed'
      : 'Safety alert active (see checklist below)';
}

function renderAuditAndInspectors() {
  el('certDigestBadge').textContent = currentAudit.certificateDigest;

  const tbody = el('auditTableBody');
  tbody.innerHTML = currentAudit.rules
    .map(
      (r) => `
      <tr>
        <td><span class="rule-badge">${r.id}</span></td>
        <td>${r.clause}</td>
        <td class="mono">${r.measured}</td>
        <td class="mono">${r.threshold}</td>
        <td><span class="${r.passed ? 'status-pass' : 'status-fail'}">${r.passed ? 'PASS' : 'FAIL'}</span></td>
      </tr>`
    )
    .join('');

  el('inspectorPps').textContent = liveState.ppsText;
  el('inspectorSlog2').textContent = liveState.slog2Lines.join('\n');
  el('inspectorC11').textContent = C11_SNIPPET;
}

function renderAll() {
  renderKpisAndHeader();
  renderScope();
  renderSchematic();
  renderAuditAndInspectors();
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function wireControls() {
  el('btnPlayPause').addEventListener('click', () => {
    liveState.paused = !liveState.paused;
    el('btnPlayPause').textContent = liveState.paused ? 'Resume Monitor' : 'Pause Monitor';
    showToast(liveState.paused ? 'Live sensor feed paused' : 'Live sensor feed resumed');
  });

  el('btnInjectBubble').addEventListener('click', () => {
    loadScenario('air-in-line', true);
    showToast('Air bubble triggered (84 uL) - IV pinch valve closed in 112 us');
  });

  el('btnInjectCollision').addEventListener('click', () => {
    loadScenario('cobot-overtorque', true);
    showToast('Robot arm collision triggered (23.4 Nm) - brakes locked in 108 us');
  });

  el('btnInjectInversion').addEventListener('click', () => {
    loadScenario('priority-inversion', false);
    showToast('Background scan overload active: shutoff delayed to 1,680 us (unsafe)');
  });

  el('btnApplyPiFix').addEventListener('click', () => {
    loadScenario('priority-inversion', true);
    showToast('QNX Priority Protection ON - shutoff time cut to 94 us (-94.4%)');
  });

  el('btnResetSafe').addEventListener('click', () => {
    loadScenario('nominal-or', true);
    showToast('Reset to Normal Surgery - safety monitor active at 1,000 Hz');
  });

  el('btnCompareBefore').addEventListener('click', () => {
    loadScenario('priority-inversion', false);
    showToast('Showing unsafe delay without QNX protection (1,680 us)');
  });

  el('btnCompareAfter').addEventListener('click', () => {
    loadScenario('priority-inversion', true);
    showToast('Showing protected QNX shutoff (94 us, 0 missed checks)');
  });

  el('btnExportJson').addEventListener('click', () => {
    const payload = JSON.stringify(
      {
        ...currentAudit,
        ppsSnapshot: liveState.ppsText,
        slog2Lines: liveState.slog2Lines
      },
      null,
      2
    );
    downloadFile(`qnx-medguard-iec62304-${liveState.scenarioId}.json`, payload, 'application/json');
    showToast(`Exported IEC 62304 certificate JSON (${currentAudit.certificateDigest})`);
  });

  el('btnExportSarif').addEventListener('click', () => {
    const sarif = JSON.stringify(formatAuditSarif(currentAudit), null, 2);
    downloadFile(`qnx-medguard-${liveState.scenarioId}.sarif`, sarif, 'application/sarif+json');
    showToast(`Exported SARIF v2.1.0 audit (${liveState.scenarioId})`);
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => {
        const isMe = b === btn;
        b.classList.toggle('active', isMe);
        b.setAttribute('aria-selected', String(isMe));
      });
      el('inspectorPps').classList.toggle('hidden', target !== 'pps');
      el('inspectorSlog2').classList.toggle('hidden', target !== 'slog2');
      el('inspectorC11').classList.toggle('hidden', target !== 'c11');
    });
  });
}

function startRealtimeLoop() {
  clearInterval(streamTimer);
  streamTimer = setInterval(() => {
    if (liveState.paused) return;
    liveState = stepRealtimeState(liveState);
    renderScope();
    el('inspectorPps').textContent = liveState.ppsText;
  }, 180);
}

buildScenarioPills();
wireControls();
renderAll();
startRealtimeLoop();
