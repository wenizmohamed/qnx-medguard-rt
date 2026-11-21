import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  SCENARIOS,
  SCENARIO_IDS,
  SLA_LIMITS,
  FAULT_MASKS,
  runScenario,
  comparePrioInherit,
  createLiveState,
  stepRealtimeState
} from '../src/medguardEngine.js';
import {
  AUDIT_RULES,
  auditScenarioRun,
  formatAuditMarkdown,
  formatAuditSarif
} from '../src/iec62304Audit.js';
import { formatPpsState, parsePpsObject, formatSlog2Lines } from '../src/ppsParser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(ROOT, 'cli', 'medguard-cli.mjs');

function runCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout?.toString('utf-8') || '',
      stderr: err.stderr?.toString('utf-8') || ''
    };
  }
}

/* ============================================================================
 * 1. Scenario Catalog & Deterministic Engine Tests
 * ============================================================================ */

test('01. Catalog defines exactly 5 required clinical/robotics scenarios', () => {
  assert.deepEqual(SCENARIO_IDS, [
    'nominal-or',
    'air-in-line',
    'cobot-overtorque',
    'priority-inversion',
    'watchdog-starvation'
  ]);
  for (const id of SCENARIO_IDS) {
    assert.ok(SCENARIOS[id].title.length > 10);
    assert.ok(SCENARIOS[id].clinicalContext.length > 20);
  }
});

test('02. Unknown scenario throws descriptive error', () => {
  assert.throws(() => runScenario('nonexistent-scenario'), /Unknown scenario/);
});

test('03. Engine output is 100% deterministic across repeated runs', () => {
  for (const id of SCENARIO_IDS) {
    const a = runScenario(id);
    const b = runScenario(id);
    assert.deepEqual(a.samples, b.samples);
    assert.deepEqual(a.snapshot, b.snapshot);
    assert.equal(a.ppsText, b.ppsText);
  }
});

test('04. Nominal OR scenario maintains safe infusion flow and low torque', () => {
  const run = runScenario('nominal-or');
  assert.equal(run.snapshot.state, 'NOMINAL');
  assert.equal(run.snapshot.verdict, 'PASS');
  assert.equal(run.snapshot.valveClosed, false);
  assert.equal(run.snapshot.cobotBrakeLatched, false);
  assert.equal(run.metrics.cutoffLatencyUs, 0);
  assert.ok(run.metrics.p99JitterUs <= SLA_LIMITS.pulseJitterP99Us);
  assert.equal(run.samples.length, 60);
});

test('05. Air-in-line bubble hazard triggers < 120 us valve cutoff and stops flow', () => {
  const run = runScenario('air-in-line');
  assert.equal(run.snapshot.state, 'TRIPPED_SAFE');
  assert.equal(run.snapshot.verdict, 'SAFETY_TRIP');
  assert.equal(run.snapshot.faultMask, FAULT_MASKS.AIR_BUBBLE);
  assert.ok(run.metrics.peakBubbleUl > SLA_LIMITS.airBubbleLimitUl);
  assert.ok(run.metrics.cutoffLatencyUs > 0 && run.metrics.cutoffLatencyUs < 120);
  assert.equal(run.snapshot.valveClosed, true);
  assert.equal(run.snapshot.cobotBrakeLatched, true);
  assert.equal(run.snapshot.infusionFlowMlHr, 0);
});

test('06. Cobot Joint-3 over-torque > 18 Nm latches ISO 13482 brake within SLA', () => {
  const run = runScenario('cobot-overtorque');
  assert.equal(run.snapshot.state, 'TRIPPED_SAFE');
  assert.equal(run.snapshot.faultMask, FAULT_MASKS.COBOT_OVERTORQUE);
  assert.ok(run.metrics.peakTorqueNm > SLA_LIMITS.cobotTorqueLimitNm);
  assert.ok(run.metrics.cutoffLatencyUs <= SLA_LIMITS.cutoffLatencyUs);
  assert.equal(run.snapshot.cobotBrakeLatched, true);
  assert.equal(run.snapshot.valveClosed, true);
});

test('07. Priority inversion unmitigated breaches 150 us SLA at 1,680 us', () => {
  const run = runScenario('priority-inversion', { mitigated: false });
  assert.equal(run.snapshot.state, 'SLA_BREACH');
  assert.equal(run.snapshot.prioInheritEnabled, false);
  assert.equal(run.snapshot.schedSporadicEnabled, false);
  assert.equal(run.metrics.cutoffLatencyUs, 1680);
  assert.equal(run.metrics.p99JitterUs, 412);
  assert.equal(run.metrics.deadlineMisses, 14);
  assert.equal(run.metrics.slaCutoffCompliant, false);
});

test('08. Priority inversion mitigated with PTHREAD_PRIO_INHERIT + SCHED_SPORADIC hits 94 us', () => {
  const run = runScenario('priority-inversion', { mitigated: true });
  assert.equal(run.snapshot.state, 'TRIPPED_SAFE');
  assert.equal(run.snapshot.verdict, 'PASS');
  assert.equal(run.snapshot.prioInheritEnabled, true);
  assert.equal(run.snapshot.schedSporadicEnabled, true);
  assert.equal(run.metrics.cutoffLatencyUs, 94);
  assert.equal(run.metrics.p99JitterUs, 12.4);
  assert.equal(run.metrics.deadlineMisses, 0);
  assert.equal(run.metrics.slaCutoffCompliant, true);
});

test('09. Watchdog heartbeat drop enters FAILSAFE_LOCK with dual-channel latch', () => {
  const run = runScenario('watchdog-starvation');
  assert.equal(run.snapshot.state, 'FAILSAFE_LOCK');
  assert.equal(run.snapshot.faultMask, FAULT_MASKS.WDG_STARVATION);
  assert.equal(run.snapshot.missedWdgPulses, 2);
  assert.ok(run.metrics.cutoffLatencyUs <= SLA_LIMITS.cutoffLatencyUs);
  assert.equal(run.snapshot.valveClosed, true);
  assert.equal(run.snapshot.cobotBrakeLatched, true);
});

test('10. comparePrioInherit() reports exact -94.4% latency reduction', () => {
  const cmp = comparePrioInherit();
  assert.equal(cmp.before.worstCutoffUs, 1680);
  assert.equal(cmp.after.worstCutoffUs, 94);
  assert.equal(cmp.delta.cutoffReductionPct, 94.4);
  assert.equal(cmp.delta.deadlineMissesEliminated, 14);
  assert.equal(cmp.before.slaCompliant, false);
  assert.equal(cmp.after.slaCompliant, true);
});

/* ============================================================================
 * 2. Live Realtime Oscilloscope State Transitions
 * ============================================================================ */

test('11. createLiveState() initializes 60-sample rolling buffer', () => {
  const st = createLiveState('nominal-or', true);
  assert.equal(st.buffer.length, 60);
  assert.equal(st.paused, false);
  assert.equal(st.snapshot.state, 'NOMINAL');
});

test('12. stepRealtimeState() advances tick sequence while keeping fixed 60-sample window', () => {
  let st = createLiveState('nominal-or', true);
  const initialTick = st.snapshot.tickSeq;
  st = stepRealtimeState(st);
  st = stepRealtimeState(st);
  assert.equal(st.buffer.length, 60);
  assert.equal(st.snapshot.tickSeq, initialTick + 2);
  assert.ok(st.snapshot.infusionFlowMlHr > 40 && st.snapshot.infusionFlowMlHr < 44);
});

test('13. stepRealtimeState() keeps flow at 0.0 mL/hr when tripped safe', () => {
  let st = createLiveState('air-in-line', true);
  for (let i = 0; i < 5; i++) st = stepRealtimeState(st);
  assert.equal(st.snapshot.infusionFlowMlHr, 0);
  assert.equal(st.snapshot.valveClosed, true);
  assert.equal(st.snapshot.cobotBrakeLatched, true);
});

test('14. stepRealtimeState() preserves high jitter during unmitigated SLA_BREACH', () => {
  let st = createLiveState('priority-inversion', false);
  st = stepRealtimeState(st);
  const last = st.buffer[st.buffer.length - 1];
  assert.ok(last.pulseJitterUs >= 300);
});

/* ============================================================================
 * 3. QNX PPS & slog2 Parser / Serializer Tests
 * ============================================================================ */

test('15. formatPpsState() and parsePpsObject() round-trip all typed attributes', () => {
  const run = runScenario('cobot-overtorque');
  const parsed = parsePpsObject(run.ppsText);
  assert.equal(parsed.objectName, 'state');
  assert.equal(parsed.attributes.state, 'TRIPPED_SAFE');
  assert.equal(parsed.attributes.valve_closed, true);
  assert.equal(parsed.attributes.cobot_brake_latched, true);
  assert.equal(parsed.attributes.prio_inherit, true);
  assert.equal(parsed.attributes.sched_sporadic, true);
  assert.equal(parsed.attributes.last_cutoff_us, 108);
});

test('16. parsePpsObject() parses json-encoded PPS attributes safely', () => {
  const raw = '@custom\nmeta:json:{"channel":2,"ok":true}\ncount:n:42\nflag:b:false\n';
  const parsed = parsePpsObject(raw);
  assert.equal(parsed.objectName, 'custom');
  assert.deepEqual(parsed.attributes.meta, { channel: 2, ok: true });
  assert.equal(parsed.attributes.count, 42);
  assert.equal(parsed.attributes.flag, false);
});

test('17. formatSlog2Lines() formats QNX slog2info lines with timestamps and codes', () => {
  const lines = formatSlog2Lines([{ tsMs: 1026, sev: 'CRITICAL', code: 1002, msg: 'TEST_MSG' }]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /medguard_resmgr\.1004/);
  assert.match(lines[0], /1002\s+CRITICAL\s+TEST_MSG/);
});

/* ============================================================================
 * 4. IEC 62304 / ISO 13482 Audit & SARIF v2.1.0 Tests
 * ============================================================================ */

test('18. AUDIT_RULES defines rules MED001 through MED006', () => {
  assert.deepEqual(
    AUDIT_RULES.map((r) => r.id),
    ['MED001', 'MED002', 'MED003', 'MED004', 'MED005', 'MED006']
  );
});

test('19. Nominal OR passes all 6 IEC 62304 / ISO 13482 rules with exitCode 0', () => {
  const audit = auditScenarioRun(runScenario('nominal-or'));
  assert.equal(audit.allRulesPass, true);
  assert.equal(audit.passedCount, 6);
  assert.equal(audit.exitCode, 0);
  assert.match(audit.certificateDigest, /^qnx8-iec62304-[0-9a-f]{16}$/);
});

test('20. Air-in-line passes all 6 interlock rules while returning SAFETY_TRIP exitCode 2', () => {
  const audit = auditScenarioRun(runScenario('air-in-line'));
  assert.equal(audit.allRulesPass, true);
  assert.equal(audit.verdict, 'SAFETY_TRIP');
  assert.equal(audit.exitCode, 2);
});

test('21. Cobot over-torque passes MED005 because brake latched within 150 us', () => {
  const audit = auditScenarioRun(runScenario('cobot-overtorque'));
  const med005 = audit.rules.find((r) => r.id === 'MED005');
  assert.equal(med005.passed, true);
  assert.equal(audit.exitCode, 2);
});

test('22. Unmitigated priority inversion fails MED001, MED002, MED003, MED004, MED005', () => {
  const audit = auditScenarioRun(runScenario('priority-inversion', { mitigated: false }));
  assert.equal(audit.allRulesPass, false);
  assert.equal(audit.exitCode, 2);
  const failedIds = audit.rules.filter((r) => !r.passed).map((r) => r.id);
  assert.ok(failedIds.includes('MED001'));
  assert.ok(failedIds.includes('MED002'));
  assert.ok(failedIds.includes('MED003'));
  assert.ok(failedIds.includes('MED004'));
  assert.ok(failedIds.includes('MED005'));
});

test('23. Mitigated priority inversion passes all 6 rules and flips exitCode to 0', () => {
  const audit = auditScenarioRun(runScenario('priority-inversion', { mitigated: true }));
  assert.equal(audit.allRulesPass, true);
  assert.equal(audit.passedCount, 6);
  assert.equal(audit.exitCode, 0);
  assert.equal(audit.verdict, 'PASS');
});

test('24. Watchdog drop passes MED006 fail-safe dual-channel latch verification', () => {
  const audit = auditScenarioRun(runScenario('watchdog-starvation'));
  const med006 = audit.rules.find((r) => r.id === 'MED006');
  assert.equal(med006.passed, true);
  assert.equal(audit.exitCode, 2);
});

test('25. Certificate digest is deterministic for identical audit input', () => {
  const a = auditScenarioRun(runScenario('air-in-line'));
  const b = auditScenarioRun(runScenario('air-in-line'));
  assert.equal(a.certificateDigest, b.certificateDigest);
});

test('26. formatAuditMarkdown() includes markdown table with all 6 rules', () => {
  const md = formatAuditMarkdown(auditScenarioRun(runScenario('priority-inversion', { mitigated: false })));
  assert.match(md, /# QNX MedGuard RT/);
  for (const id of ['MED001', 'MED002', 'MED003', 'MED004', 'MED005', 'MED006']) {
    assert.ok(md.includes(`\`${id}\``));
  }
});

test('27. formatAuditSarif() produces valid SARIF v2.1.0 for unmitigated breach', () => {
  const sarif = formatAuditSarif(auditScenarioRun(runScenario('priority-inversion', { mitigated: false })));
  assert.equal(sarif.version, '2.1.0');
  assert.match(sarif.$schema, /sarif-2\.1\.0/);
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.rules.length, 6);
  assert.ok(sarif.runs[0].results.length >= 4);
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, 'target-qnx8/medguard_resmgr.c');
});

test('28. formatAuditSarif() emits 0 results for clean nominal-or PASS', () => {
  const sarif = formatAuditSarif(auditScenarioRun(runScenario('nominal-or')));
  assert.equal(sarif.runs[0].results.length, 0);
});

test('29. formatAuditSarif() emits informative note result on safe clinical trip', () => {
  const sarif = formatAuditSarif(auditScenarioRun(runScenario('air-in-line')));
  assert.equal(sarif.runs[0].results.length, 1);
  assert.equal(sarif.runs[0].results[0].level, 'note');
});

/* ============================================================================
 * 5. Zero-Dep CLI End-to-End Tests
 * ============================================================================ */

test('30. CLI --list outputs JSON array of all 5 scenarios and exits 0', () => {
  const res = runCli(['--list']);
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.length, 5);
});

test('31. CLI --compare-pi outputs before/after benchmark JSON and exits 0', () => {
  const res = runCli(['--compare-pi']);
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.delta.cutoffReductionPct, 94.4);
});

test('32. CLI --scenario nominal-or exits 0 with PASS verdict', () => {
  const res = runCli(['--scenario', 'nominal-or', '--format', 'json']);
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.verdict, 'PASS');
  assert.ok(parsed.ppsState.includes('@state'));
});

test('33. CLI --scenario air-in-line exits 2 (SAFETY_TRIP)', () => {
  const res = runCli(['--scenario', 'air-in-line', '--format', 'json']);
  assert.equal(res.status, 2);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.verdict, 'SAFETY_TRIP');
  assert.equal(parsed.metrics.cutoffLatencyUs, 112);
});

test('34. CLI --scenario cobot-overtorque --format markdown exits 2', () => {
  const res = runCli(['--scenario', 'cobot-overtorque', '--format', 'markdown']);
  assert.equal(res.status, 2);
  assert.match(res.stdout, /cobot-overtorque/);
  assert.match(res.stdout, /MED005/);
});

test('35. CLI --scenario priority-inversion (default unmitigated) exits 2 with SARIF errors', () => {
  const res = runCli(['--scenario', 'priority-inversion', '--format', 'sarif']);
  assert.equal(res.status, 2);
  const sarif = JSON.parse(res.stdout);
  assert.equal(sarif.version, '2.1.0');
  assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'MED001'));
});

test('36. CLI --scenario priority-inversion --mitigated true exits 0 (PASS)', () => {
  const res = runCli(['--scenario', 'priority-inversion', '--mitigated', 'true', '--format', 'json']);
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.metrics.cutoffLatencyUs, 94);
  assert.equal(parsed.allRulesPass, true);
});

test('37. CLI --scenario watchdog-starvation exits 2', () => {
  const res = runCli(['--scenario', 'watchdog-starvation', '--format', 'json']);
  assert.equal(res.status, 2);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.machineState, 'FAILSAFE_LOCK');
});

test('38. CLI invalid scenario exits 1 with helpful stderr', () => {
  const res = runCli(['--scenario', 'invalid-id']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Unknown --scenario/);
});

/* ============================================================================
 * 6. src/ vs public/engine/ Byte-Identical Parity & QNX 8.0 C11 Source Checks
 * ============================================================================ */

test('39. src/ and public/engine/ modules are 100% byte-identical', () => {
  for (const file of ['medguardEngine.js', 'iec62304Audit.js', 'ppsParser.js']) {
    const srcBuf = fs.readFileSync(path.join(ROOT, 'src', file));
    const pubBuf = fs.readFileSync(path.join(ROOT, 'public', 'engine', file));
    assert.equal(Buffer.compare(srcBuf, pubBuf), 0, `${file} must be byte-identical in src/ and public/engine/`);
  }
});

test('40. target-qnx8/medguard_resmgr.c contains authentic QNX 8.0 POSIX Resource Manager primitives', () => {
  const code = fs.readFileSync(path.join(ROOT, 'target-qnx8', 'medguard_resmgr.c'), 'utf-8');
  for (const symbol of [
    '<sys/iofunc.h>',
    '<sys/dispatch.h>',
    '<sys/neutrino.h>',
    '<sys/slog2.h>',
    'dispatch_create_channel',
    'resmgr_attach',
    'iofunc_func_init',
    'pulse_attach',
    'SIGEV_PULSE_INIT',
    'PTHREAD_PRIO_INHERIT',
    'SCHED_SPORADIC',
    '/dev/medguard',
    '/pps/medguard/state'
  ]) {
    assert.ok(code.includes(symbol), `Expected QNX 8.0 primitive "${symbol}" in medguard_resmgr.c`);
  }
});

test('41. target-qnx8/ build artifacts (Makefile, CMakeLists, toolchain, IFS, QEMU script) exist', () => {
  const required = [
    'target-qnx8/medguard_protocol.h',
    'target-qnx8/medguard_resmgr.c',
    'target-qnx8/fault_injector.c',
    'target-qnx8/Makefile',
    'target-qnx8/CMakeLists.txt',
    'target-qnx8/qnx8-toolchain.cmake',
    'target-qnx8/qnx8-qemu-x86_64.build',
    'target-qnx8/scripts/run-qemu.sh',
    'target-qnx8/README.md',
    'LICENSE'
  ];
  for (const rel of required) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing required file: ${rel}`);
  }
});
