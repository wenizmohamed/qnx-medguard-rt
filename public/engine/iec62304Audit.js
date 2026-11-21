/**
 * QNX MedGuard RT — IEC 62304 / ISO 13482 / QNX 8.0 Safety Compliance Auditor
 * Evaluates formal rules MED001..MED006 and emits JSON, Markdown, and SARIF v2.1.0.
 * Pure ESM (zero external deps; byte-identical between src/ and public/engine/).
 */

import { SLA_LIMITS } from './medguardEngine.js';

export const AUDIT_RULES = Object.freeze([
  {
    id: 'MED001',
    name: 'HardwareInterlockCutoffSLA',
    clause: 'IEC 62304 §5.5.2',
    shortDescription: 'Dual-channel hardware interlock cutoff latency must not exceed 150 us.',
    threshold: `<= ${SLA_LIMITS.cutoffLatencyUs.toFixed(0)} us`,
    severity: 'error'
  },
  {
    id: 'MED002',
    name: 'KernelPulseJitterBound',
    clause: 'QNX 8.0 RTOS / IEC 62304 §5.5.3',
    shortDescription: '1 kHz TimerCreate/MsgReceivePulse p99 arrival jitter must stay within 25 us.',
    threshold: `<= ${SLA_LIMITS.pulseJitterP99Us.toFixed(0)} us`,
    severity: 'error'
  },
  {
    id: 'MED003',
    name: 'MutexPriorityInheritance',
    clause: 'POSIX.1-2017 / IEC 62304 §5.5.3',
    shortDescription: 'Actuator mutex (/dev/medguard) must enforce PTHREAD_PRIO_INHERIT.',
    threshold: 'PTHREAD_PRIO_INHERIT',
    severity: 'error'
  },
  {
    id: 'MED004',
    name: 'SporadicTelemetryIsolation',
    clause: 'POSIX SCHED_SPORADIC / IEC 62304 §5.3.5',
    shortDescription: 'Background DICOM/telemetry thread must run under SCHED_SPORADIC budget isolation.',
    threshold: 'SCHED_SPORADIC (80 us / 1 ms)',
    severity: 'warning'
  },
  {
    id: 'MED005',
    name: 'Iso13482CobotTorqueInterlock',
    clause: 'ISO 13482 §5.10',
    shortDescription: 'Joint-3 torque exceeding 18.0 Nm must trigger electromagnetic brake latch within SLA.',
    threshold: `<= ${SLA_LIMITS.cobotTorqueLimitNm.toFixed(1)} Nm or Latched <= 150 us`,
    severity: 'error'
  },
  {
    id: 'MED006',
    name: 'WatchdogDualChannelFailSafe',
    clause: 'IEC 62304 §5.1.1 / IEC 60601-2-24',
    shortDescription: 'Air-in-line > 50 uL or >= 2 missed 1 kHz watchdog pulses must close IV valve and latch brake.',
    threshold: 'Valve CLOSED + Brake LATCHED',
    severity: 'error'
  }
]);

/** Deterministic 64-bit hex fingerprint (zero-dep portable digest for certificates). */
function deterministicDigest(text) {
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `qnx8-iec62304-${p1}${p2}`;
}

/**
 * Audit a runScenario() result against IEC 62304 / ISO 13482 rules MED001..MED006.
 * @param {ReturnType<import('./medguardEngine.js').runScenario>} run
 */
export function auditScenarioRun(run) {
  const { snapshot, metrics, scenario } = run;
  const faultPresent = snapshot.faultMask !== 0;

  const evaluations = [
    {
      ...AUDIT_RULES[0],
      passed: metrics.cutoffLatencyUs <= SLA_LIMITS.cutoffLatencyUs,
      measured: `${metrics.cutoffLatencyUs.toFixed(1)} us`,
      detail:
        metrics.cutoffLatencyUs <= SLA_LIMITS.cutoffLatencyUs
          ? faultPresent
            ? `Hardware interlock latched in ${metrics.cutoffLatencyUs.toFixed(1)} us (within 150 us IEC 62304 SLA).`
            : 'Nominal operation; 0 us cutoff required.'
          : `SLA BREACH: interlock cutoff took ${metrics.cutoffLatencyUs.toFixed(1)} us (exceeds 150 us limit by ${(metrics.cutoffLatencyUs - SLA_LIMITS.cutoffLatencyUs).toFixed(1)} us).`
    },
    {
      ...AUDIT_RULES[1],
      passed: metrics.p99JitterUs <= SLA_LIMITS.pulseJitterP99Us,
      measured: `${metrics.p99JitterUs.toFixed(1)} us p99`,
      detail:
        metrics.p99JitterUs <= SLA_LIMITS.pulseJitterP99Us
          ? `1 kHz MsgReceivePulse jitter bounded at ${metrics.p99JitterUs.toFixed(1)} us p99.`
          : `1 kHz pulse jitter spiked to ${metrics.p99JitterUs.toFixed(1)} us p99 under unmitigated priority inversion.`
    },
    {
      ...AUDIT_RULES[2],
      passed: snapshot.prioInheritEnabled,
      measured: snapshot.prioInheritEnabled ? 'PTHREAD_PRIO_INHERIT' : 'PTHREAD_PRIO_NONE',
      detail: snapshot.prioInheritEnabled
        ? 'Actuator mutex configured with PTHREAD_PRIO_INHERIT.'
        : 'Actuator mutex uses PTHREAD_PRIO_NONE — vulnerable to unbounded priority inversion.'
    },
    {
      ...AUDIT_RULES[3],
      passed: snapshot.schedSporadicEnabled,
      measured: snapshot.schedSporadicEnabled ? 'SCHED_SPORADIC' : 'SCHED_RR',
      detail: snapshot.schedSporadicEnabled
        ? 'DICOM telemetry worker bounded by SCHED_SPORADIC (80 us / 1,000 us).'
        : 'DICOM telemetry worker running unthrottled SCHED_RR — can starve actuator critical section.'
    },
    {
      ...AUDIT_RULES[4],
      passed:
        metrics.peakTorqueNm <= SLA_LIMITS.cobotTorqueLimitNm ||
        (snapshot.cobotBrakeLatched && metrics.cutoffLatencyUs <= SLA_LIMITS.cutoffLatencyUs),
      measured: `${metrics.peakTorqueNm.toFixed(1)} Nm (${snapshot.cobotBrakeLatched ? 'BRAKE LATCHED' : 'NOMINAL'})`,
      detail:
        metrics.peakTorqueNm <= SLA_LIMITS.cobotTorqueLimitNm
          ? `Joint-3 torque ${metrics.peakTorqueNm.toFixed(1)} Nm stays below 18.0 Nm ISO 13482 limit.`
          : snapshot.cobotBrakeLatched && metrics.cutoffLatencyUs <= SLA_LIMITS.cutoffLatencyUs
            ? `Over-torque ${metrics.peakTorqueNm.toFixed(1)} Nm safely arrested via electromagnetic brake in ${metrics.cutoffLatencyUs.toFixed(1)} us.`
            : `Over-torque ${metrics.peakTorqueNm.toFixed(1)} Nm arrest violated 150 us SLA (${metrics.cutoffLatencyUs.toFixed(1)} us).`
    },
    {
      ...AUDIT_RULES[5],
      passed: !faultPresent || (snapshot.valveClosed && snapshot.cobotBrakeLatched),
      measured: `valve=${snapshot.valveClosed ? 'CLOSED' : 'OPEN'}, brake=${snapshot.cobotBrakeLatched ? 'LATCHED' : 'FREE'}`,
      detail: !faultPresent
        ? 'Dual-channel actuators armed in nominal safe operating envelope.'
        : snapshot.valveClosed && snapshot.cobotBrakeLatched
          ? 'Fail-safe dual-channel latch verified (pinch-valve closed + cobot brake latched).'
          : 'Actuators failed to reach safe dual-channel latch on hazard.'
    }
  ];

  const failedRules = evaluations.filter((r) => !r.passed);
  const allRulesPass = failedRules.length === 0;

  // CLI exit semantics:
  // - 0 (PASS): Nominal OR, or Priority Inversion after PTHREAD_PRIO_INHERIT mitigation
  // - 2 (SAFETY_TRIP): Active clinical/robotics safety trip or SLA breach
  const exitCode = snapshot.verdict === 'PASS' && allRulesPass ? 0 : 2;

  const certBody = {
    standard: 'IEC 62304:2006+AMD1:2015 Class C / ISO 13482 / QNX Neutrino 8.0',
    tool: 'QNX MedGuard RT v1.0.0',
    scenarioId: scenario.id,
    scenarioTitle: scenario.title,
    mitigated: run.mitigated,
    machineState: snapshot.state,
    verdict: snapshot.verdict,
    allRulesPass,
    exitCode,
    passedCount: evaluations.length - failedRules.length,
    totalRules: evaluations.length,
    metrics,
    rules: evaluations
  };

  return {
    ...certBody,
    certificateDigest: deterministicDigest(JSON.stringify(certBody))
  };
}

/**
 * Format an audit report as clean clinical Markdown.
 * @param {ReturnType<typeof auditScenarioRun>} audit
 */
export function formatAuditMarkdown(audit) {
  const lines = [
    `# QNX MedGuard RT — IEC 62304 / ISO 13482 Safety Audit`,
    '',
    `- **Scenario:** \`${audit.scenarioId}\` — ${audit.scenarioTitle}`,
    `- **State:** \`${audit.machineState}\` | **Verdict:** \`${audit.verdict}\` (Exit Code \`${audit.exitCode}\`)`,
    `- **Rules Passed:** ${audit.passedCount}/${audit.totalRules}`,
    `- **Cutoff Latency:** ${audit.metrics.cutoffLatencyUs.toFixed(1)} us (SLA <= 150.0 us)`,
    `- **1 kHz Pulse Jitter (p99):** ${audit.metrics.p99JitterUs.toFixed(1)} us (SLA <= 25.0 us)`,
    `- **Certificate Digest:** \`${audit.certificateDigest}\``,
    '',
    '| Rule | Standard Clause | Measured | Threshold | Status |',
    '|---|---|---|---|---|'
  ];

  for (const r of audit.rules) {
    lines.push(
      `| \`${r.id}\` | ${r.clause} | ${r.measured} | ${r.threshold} | ${r.passed ? 'PASS' : 'FAIL'} |`
    );
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Build a valid SARIF v2.1.0 report for CI/CD & IEC 62304 compliance pipelines.
 * @param {ReturnType<typeof auditScenarioRun>} audit
 */
export function formatAuditSarif(audit) {
  const results = audit.rules
    .filter((r) => !r.passed || audit.verdict === 'SAFETY_TRIP')
    .filter((r) => !r.passed)
    .map((r) => ({
      ruleId: r.id,
      level: r.severity,
      message: { text: `${r.detail} (Measured: ${r.measured}, Threshold: ${r.threshold})` },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: 'target-qnx8/medguard_resmgr.c' },
            region: { startLine: r.id === 'MED003' ? 85 : r.id === 'MED004' ? 166 : 196 }
          }
        }
      ],
      properties: {
        scenarioId: audit.scenarioId,
        clause: r.clause,
        measured: r.measured,
        threshold: r.threshold
      }
    }));

  // If a clinical hazard tripped safely (all rules passed, SAFETY_TRIP verdict), emit an informative note result
  if (results.length === 0 && audit.verdict === 'SAFETY_TRIP') {
    results.push({
      ruleId: 'MED006',
      level: 'note',
      message: {
        text: `Safety interlock tripped cleanly on scenario "${audit.scenarioId}" in ${audit.metrics.cutoffLatencyUs.toFixed(1)} us (<= 150 us IEC 62304 SLA). Valve CLOSED, cobot brake LATCHED.`
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: 'target-qnx8/medguard_resmgr.c' },
            region: { startLine: 229 }
          }
        }
      ],
      properties: {
        scenarioId: audit.scenarioId,
        machineState: audit.machineState,
        cutoffLatencyUs: audit.metrics.cutoffLatencyUs
      }
    });
  }

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'QNX MedGuard RT',
            version: '1.0.0',
            informationUri: 'https://github.com/wenizmohamed/qnx-medguard-rt',
            rules: AUDIT_RULES.map((r) => ({
              id: r.id,
              name: r.name,
              shortDescription: { text: r.shortDescription },
              defaultConfiguration: { level: r.severity },
              properties: {
                clause: r.clause,
                threshold: r.threshold
              }
            }))
          }
        },
        invocations: [
          {
            executionSuccessful: true,
            properties: {
              scenarioId: audit.scenarioId,
              verdict: audit.verdict,
              certificateDigest: audit.certificateDigest
            }
          }
        ],
        results
      }
    ]
  };
}
