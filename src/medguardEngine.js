/**
 * QNX MedGuard RT — Deterministic Dual-Channel IEC 62304 Infusion & ISO 13482
 * Surgical Cobot Real-Time Interlock Simulation Engine
 * Pure ESM (zero external deps; byte-identical between src/ and public/engine/).
 */

import { formatPpsState, formatSlog2Lines } from './ppsParser.js';

export const SLA_LIMITS = Object.freeze({
  cutoffLatencyUs: 150.0,
  pulseJitterP99Us: 25.0,
  airBubbleLimitUl: 50.0,
  cobotTorqueLimitNm: 18.0,
  linePressureLimitMmHg: 260.0,
  watchdogMaxMisses: 2,
  controlLoopHz: 1000
});

export const FAULT_MASKS = Object.freeze({
  NONE: 0x0000,
  AIR_BUBBLE: 0x0001,
  COBOT_OVERTORQUE: 0x0002,
  PRIO_INVERSION: 0x0004,
  WDG_STARVATION: 0x0008
});

export const SCENARIOS = Object.freeze({
  'nominal-or': {
    id: 'nominal-or',
    shortLabel: 'Nominal OR',
    title: 'Nominal Dual-Channel Anesthesia Infusion + 6-DOF Surgical Cobot',
    standard: 'IEC 62304 Class C · ISO 13482',
    clinicalContext:
      'Propofol TCI infusion running at 42.0 mL/hr while 6-DOF surgical retractor cobot holds cranial corridor at 6.4 Nm under QNX Neutrino 8.0 1 kHz closed-loop interlock.',
    faultMask: FAULT_MASKS.NONE,
    defaultMitigated: true,
    tripAtMs: null,
    nominalFlowMlHr: 42.0,
    nominalPressureMmHg: 118.0,
    nominalTorqueNm: 6.4,
    peakBubbleUl: 0.0,
    peakTorqueNm: 6.9,
    peakPressureMmHg: 122.0,
    cutoffLatencyUs: 0.0,
    p99JitterUs: 11.2,
    missedWdgPulses: 0,
    expectedCliVerdict: 'PASS'
  },
  'air-in-line': {
    id: 'air-in-line',
    shortLabel: 'Air-in-Line',
    title: 'Air-in-Line Bubble Occlusion Hazard (< 120 us Valve Cutoff)',
    standard: 'IEC 62304 §5.5 · IEC 60601-2-24',
    clinicalContext:
      'Ultrasonic IV bubble detector registers an 84.0 uL air bolus (> 50 uL lethal micro-embolism limit) with downstream pressure rising to 286 mmHg. QNX MsgReceivePulse triggers /dev/medguard solenoid pinch-valve closure in 112 us.',
    faultMask: FAULT_MASKS.AIR_BUBBLE,
    defaultMitigated: true,
    tripAtMs: 26,
    nominalFlowMlHr: 42.0,
    nominalPressureMmHg: 118.0,
    nominalTorqueNm: 6.4,
    peakBubbleUl: 84.0,
    peakTorqueNm: 6.7,
    peakPressureMmHg: 286.0,
    cutoffLatencyUs: 112.0,
    p99JitterUs: 12.6,
    missedWdgPulses: 0,
    expectedCliVerdict: 'SAFETY_TRIP'
  },
  'cobot-overtorque': {
    id: 'cobot-overtorque',
    shortLabel: 'Cobot Collision',
    title: 'Cobot Arm Joint-3 Over-Torque Collision (> 18 Nm ISO 13482 Brake Latch)',
    standard: 'ISO 13482 §5.10 · ISO/TS 15066',
    clinicalContext:
      '6-DOF surgical cobot Joint-3 encounters unexpected anatomical/instrument resistance, spiking torque to 23.4 Nm (> 18.0 Nm ISO 13482 ceiling). /dev/medguard latches dual electromagnetic joint brakes in 108 us (< 1.2 mm arrest).',
    faultMask: FAULT_MASKS.COBOT_OVERTORQUE,
    defaultMitigated: true,
    tripAtMs: 28,
    nominalFlowMlHr: 42.0,
    nominalPressureMmHg: 118.0,
    nominalTorqueNm: 6.4,
    peakBubbleUl: 0.0,
    peakTorqueNm: 23.4,
    peakPressureMmHg: 120.5,
    cutoffLatencyUs: 108.0,
    p99JitterUs: 13.1,
    missedWdgPulses: 0,
    expectedCliVerdict: 'SAFETY_TRIP'
  },
  'priority-inversion': {
    id: 'priority-inversion',
    shortLabel: 'Priority Inversion',
    title: 'Priority Inversion on Valve Actuator Mutex (1,680 us Breach vs 94 us PI Fix)',
    standard: 'IEC 62304 §5.5.3 · POSIX PTHREAD_PRIO_INHERIT',
    clinicalContext:
      'Low-priority valve calibration thread (prio 60) holds actuator_mtx while medium-priority DICOM imaging burst (prio 120) preempts it, starving high-priority 1 kHz interlock (prio 240). PTHREAD_PRIO_INHERIT + SCHED_SPORADIC slashes cutoff latency from 1,680 us to 94 us (-94.4%).',
    faultMask: FAULT_MASKS.PRIO_INVERSION,
    defaultMitigated: false,
    tripAtMs: 24,
    nominalFlowMlHr: 42.0,
    nominalPressureMmHg: 118.0,
    nominalTorqueNm: 6.4,
    peakBubbleUl: 68.0,
    peakTorqueNm: 19.2,
    peakPressureMmHg: 274.0,
    cutoffLatencyUs: 1680.0,
    mitigatedCutoffLatencyUs: 94.0,
    p99JitterUs: 412.0,
    mitigatedP99JitterUs: 12.4,
    missedWdgPulses: 0,
    expectedCliVerdict: 'SAFETY_TRIP'
  },
  'watchdog-starvation': {
    id: 'watchdog-starvation',
    shortLabel: 'Watchdog Drop',
    title: 'Watchdog Heartbeat Drop + Fail-Safe Dual-Channel Cutoff',
    standard: 'IEC 62304 §5.1.1 · QNX TimerCreate Watchdog',
    clinicalContext:
      'Sensor bus stall drops 2 consecutive 1 kHz MEDGUARD_PULSE_TICK_1KHZ heartbeats (> 2,000 us window). QNX kernel watchdog timer pulse drives immediate fail-safe dual-channel latch (pinch-valve closed + cobot brake locked) in 126 us.',
    faultMask: FAULT_MASKS.WDG_STARVATION,
    defaultMitigated: true,
    tripAtMs: 30,
    nominalFlowMlHr: 42.0,
    nominalPressureMmHg: 118.0,
    nominalTorqueNm: 6.4,
    peakBubbleUl: 0.0,
    peakTorqueNm: 7.2,
    peakPressureMmHg: 121.0,
    cutoffLatencyUs: 126.0,
    p99JitterUs: 14.8,
    missedWdgPulses: 2,
    expectedCliVerdict: 'SAFETY_TRIP'
  }
});

export const SCENARIO_IDS = Object.freeze(Object.keys(SCENARIOS));

/** Deterministic pseudo-random wave helper (Mulberry32-style hash). */
function deterministicNoise(seed) {
  let x = (seed * 0x45d9f3b) | 0;
  x = ((x >> 16) ^ x) * 0x45d9f3b;
  x = (x >> 16) ^ x;
  return ((x >>> 0) / 4294967295) * 2 - 1;
}

/**
 * Exact Before vs After PTHREAD_PRIO_INHERIT + SCHED_SPORADIC comparison data.
 */
export function comparePrioInherit() {
  const beforeCutoffUs = 1680.0;
  const afterCutoffUs = 94.0;
  const reductionPct = Number((((beforeCutoffUs - afterCutoffUs) / beforeCutoffUs) * 100).toFixed(1));
  return {
    before: {
      label: 'Before: PTHREAD_PRIO_NONE + SCHED_RR',
      mutexProtocol: 'PTHREAD_PRIO_NONE',
      schedulerPolicy: 'SCHED_RR',
      worstCutoffUs: beforeCutoffUs,
      p99JitterUs: 412.0,
      deadlineMisses: 14,
      slaCompliant: false,
      verdict: 'SLA_BREACH',
      explanation:
        'Medium-priority DICOM worker (prio 120) preempts low-priority valve lock holder (prio 60), blocking the 1 kHz interlock thread (prio 240) for 1,680 us — 11.2x over the 150 us IEC 62304 limit.'
    },
    after: {
      label: 'After: PTHREAD_PRIO_INHERIT + SCHED_SPORADIC',
      mutexProtocol: 'PTHREAD_PRIO_INHERIT',
      schedulerPolicy: 'SCHED_SPORADIC (80 us / 1,000 us)',
      worstCutoffUs: afterCutoffUs,
      p99JitterUs: 12.4,
      deadlineMisses: 0,
      slaCompliant: true,
      verdict: 'PASS',
      explanation:
        'PTHREAD_PRIO_INHERIT boosts the lock holder to prio 240 immediately on contention while SCHED_SPORADIC caps DICOM bursts to an 80 us replenishment budget, completing hardware cutoff in 94 us.'
    },
    delta: {
      cutoffReductionUs: Number((beforeCutoffUs - afterCutoffUs).toFixed(1)),
      cutoffReductionPct: reductionPct,
      jitterReductionPct: Number((((412.0 - 12.4) / 412.0) * 100).toFixed(1)),
      deadlineMissesEliminated: 14
    }
  };
}

/**
 * Run a full deterministic 60 ms QNX 8.0 1 kHz telemetry trace for a scenario.
 * @param {string} scenarioId
 * @param {{ mitigated?: boolean }} [options]
 */
export function runScenario(scenarioId, options = {}) {
  const cfg = SCENARIOS[scenarioId];
  if (!cfg) {
    throw new Error(`Unknown scenario "${scenarioId}". Valid scenarios: ${SCENARIO_IDS.join(', ')}`);
  }

  const mitigated =
    typeof options.mitigated === 'boolean' ? options.mitigated : cfg.defaultMitigated;

  const isPrioInv = scenarioId === 'priority-inversion';
  const prioInheritEnabled = isPrioInv ? mitigated : true;
  const schedSporadicEnabled = isPrioInv ? mitigated : true;

  const effectiveCutoffUs =
    isPrioInv && mitigated
      ? cfg.mitigatedCutoffLatencyUs
      : cfg.cutoffLatencyUs;

  const effectiveP99JitterUs =
    isPrioInv && mitigated
      ? cfg.mitigatedP99JitterUs
      : cfg.p99JitterUs;

  const deadlineMisses =
    effectiveCutoffUs > SLA_LIMITS.cutoffLatencyUs ? 14 : 0;

  const samples = [];
  const totalMs = 60;
  const tripMs = cfg.tripAtMs;
  const seedBase = SCENARIO_IDS.indexOf(scenarioId) * 1009 + (mitigated ? 37 : 11);

  for (let ms = 0; ms < totalMs; ms++) {
    const n1 = deterministicNoise(seedBase + ms * 3);
    const n2 = deterministicNoise(seedBase + ms * 7 + 5);
    const n3 = deterministicNoise(seedBase + ms * 11 + 13);

    let flow = cfg.nominalFlowMlHr + n1 * 0.45;
    let pressure = cfg.nominalPressureMmHg + n2 * 1.8;
    let bubble = 0.0;
    let torque = cfg.nominalTorqueNm + Math.sin(ms * 0.25) * 0.4 + n3 * 0.15;
    let jitter = 9.2 + Math.abs(n1) * 3.1;
    let cutoff = 0.0;
    let valveClosed = false;
    let brakeLatched = false;
    let wdgMisses = 0;

    if (tripMs !== null && ms >= tripMs) {
      const dt = ms - tripMs;
      if (scenarioId === 'air-in-line') {
        bubble = dt < 6 ? cfg.peakBubbleUl - dt * 2.0 : 62.0;
        pressure = dt === 0 ? cfg.peakPressureMmHg : Math.max(42.0, 286.0 - dt * 16.0);
        flow = 0.0;
        valveClosed = true;
        brakeLatched = true;
        cutoff = effectiveCutoffUs;
        jitter = dt === 0 ? effectiveP99JitterUs : 10.4 + Math.abs(n2) * 2.1;
      } else if (scenarioId === 'cobot-overtorque') {
        torque = dt === 0 ? cfg.peakTorqueNm : Math.max(0.8, cfg.peakTorqueNm * Math.exp(-dt * 0.45));
        flow = 0.0;
        pressure = 114.0 + n2 * 1.2;
        valveClosed = true;
        brakeLatched = true;
        cutoff = effectiveCutoffUs;
        jitter = dt === 0 ? effectiveP99JitterUs : 10.8 + Math.abs(n2) * 2.2;
      } else if (scenarioId === 'priority-inversion') {
        bubble = dt < 5 ? cfg.peakBubbleUl : 54.0;
        pressure = dt === 0 ? cfg.peakPressureMmHg : Math.max(58.0, 274.0 - dt * 13.0);
        torque = dt === 0 ? cfg.peakTorqueNm : Math.max(1.2, 19.2 * Math.exp(-dt * 0.35));
        if (!mitigated) {
          // Unmitigated priority inversion delays cutoff across 2 ticks (1,680 us)
          if (dt < 2) {
            flow = cfg.nominalFlowMlHr;
            valveClosed = false;
            brakeLatched = false;
            jitter = effectiveP99JitterUs;
            cutoff = effectiveCutoffUs;
          } else {
            flow = 0.0;
            valveClosed = true;
            brakeLatched = true;
            jitter = 38.0 + Math.abs(n1) * 18.0;
            cutoff = effectiveCutoffUs;
          }
        } else {
          flow = 0.0;
          valveClosed = true;
          brakeLatched = true;
          jitter = dt === 0 ? effectiveP99JitterUs : 10.1 + Math.abs(n2) * 1.9;
          cutoff = effectiveCutoffUs;
        }
      } else if (scenarioId === 'watchdog-starvation') {
        wdgMisses = 2;
        flow = 0.0;
        pressure = Math.max(48.0, 118.0 - dt * 4.5);
        torque = Math.max(0.4, 6.4 * Math.exp(-dt * 0.4));
        valveClosed = true;
        brakeLatched = true;
        cutoff = effectiveCutoffUs;
        jitter = dt === 0 ? effectiveP99JitterUs : 11.4 + Math.abs(n1) * 2.5;
      }
    }

    samples.push({
      ms,
      infusionFlowMlHr: Number(flow.toFixed(2)),
      linePressureMmHg: Number(pressure.toFixed(1)),
      airBubbleUl: Number(bubble.toFixed(1)),
      cobotJoint3TorqueNm: Number(torque.toFixed(2)),
      pulseJitterUs: Number(jitter.toFixed(2)),
      cutoffLatencyUs: Number(cutoff.toFixed(1)),
      valveClosed,
      cobotBrakeLatched: brakeLatched,
      missedWdgPulses: wdgMisses
    });
  }

  let machineState = 'NOMINAL';
  if (scenarioId !== 'nominal-or') {
    if (deadlineMisses > 0) {
      machineState = 'SLA_BREACH';
    } else if (scenarioId === 'watchdog-starvation') {
      machineState = 'FAILSAFE_LOCK';
    } else {
      machineState = 'TRIPPED_SAFE';
    }
  }

  const finalSample = samples[samples.length - 1];
  const verdict =
    scenarioId === 'nominal-or'
      ? 'PASS'
      : isPrioInv && mitigated
        ? 'PASS'
        : 'SAFETY_TRIP';

  const snapshot = {
    tickSeq: 10000 + totalMs,
    scenarioId,
    state: machineState,
    faultMask: cfg.faultMask,
    infusionFlowMlHr: finalSample.infusionFlowMlHr,
    linePressureMmHg: finalSample.linePressureMmHg,
    airBubbleUl: cfg.peakBubbleUl,
    cobotJoint3TorqueNm:
      scenarioId === 'cobot-overtorque' ? cfg.peakTorqueNm : finalSample.cobotJoint3TorqueNm,
    pulseJitterUs: effectiveP99JitterUs,
    lastCutoffUs: effectiveCutoffUs,
    valveClosed: finalSample.valveClosed,
    cobotBrakeLatched: finalSample.cobotBrakeLatched,
    prioInheritEnabled,
    schedSporadicEnabled,
    missedWdgPulses: cfg.missedWdgPulses,
    deadlineMisses,
    verdict
  };

  const events = [
    {
      tsMs: 1000,
      sev: 'NOTICE',
      code: 1000,
      msg: `QNX MedGuard RT armed on /dev/medguard (1kHz pulse, PI=${prioInheritEnabled ? 1 : 0}, SCHED_SPORADIC=${schedSporadicEnabled ? 1 : 0})`
    },
    {
      tsMs: 1012,
      sev: 'INFO',
      code: 1004,
      msg: `Scenario "${scenarioId}" nominal baseline: flow=42.0mL/hr press=118.0mmHg torque=6.40Nm jitter=${effectiveP99JitterUs.toFixed(1)}us`
    }
  ];

  if (scenarioId === 'air-in-line') {
    events.push(
      {
        tsMs: 1026,
        sev: 'WARNING',
        code: 1001,
        msg: 'SENSOR_IRQ ultrasonic air_bubble=84.0uL (>50.0uL IEC 60601-2-24 limit), press=286.0mmHg'
      },
      {
        tsMs: 1026,
        sev: 'NOTICE',
        code: 1001,
        msg: 'INTERLOCK TRIPPED_SAFE cutoff=112.0us (<150us SLA) pinch_valve=CLOSED cobot_brake=LATCHED'
      }
    );
  } else if (scenarioId === 'cobot-overtorque') {
    events.push(
      {
        tsMs: 1028,
        sev: 'WARNING',
        code: 1001,
        msg: 'COBOT_IRQ joint3_torque=23.40Nm (>18.00Nm ISO 13482 force ceiling)'
      },
      {
        tsMs: 1028,
        sev: 'NOTICE',
        code: 1001,
        msg: 'INTERLOCK TRIPPED_SAFE cutoff=108.0us (<150us SLA) em_brake=LATCHED arrest=1.1mm'
      }
    );
  } else if (scenarioId === 'priority-inversion') {
    if (!mitigated) {
      events.push(
        {
          tsMs: 1024,
          sev: 'CRITICAL',
          code: 1002,
          msg: 'PRIORITY INVERSION on actuator_mtx (PTHREAD_PRIO_NONE): dicom_worker(120) preempted valve_maint(60), blocking interlock(240)'
        },
        {
          tsMs: 1026,
          sev: 'CRITICAL',
          code: 1002,
          msg: 'MEDGUARD SLA_BREACH cutoff=1680.0us (>150.0us IEC 62304 limit) deadline_misses=14'
        }
      );
    } else {
      events.push(
        {
          tsMs: 1024,
          sev: 'INFO',
          code: 1004,
          msg: 'PTHREAD_PRIO_INHERIT boosted valve_maint(60->240); SCHED_SPORADIC capped dicom_worker(80us/1000us)'
        },
        {
          tsMs: 1024,
          sev: 'NOTICE',
          code: 1001,
          msg: 'INTERLOCK VERIFIED cutoff=94.0us (-94.4% vs 1680us) deadline_misses=0 SLA=PASS'
        }
      );
    }
  } else if (scenarioId === 'watchdog-starvation') {
    events.push(
      {
        tsMs: 1030,
        sev: 'ERROR',
        code: 1003,
        msg: 'WDG_EXPIRE 2 consecutive missed 1kHz MEDGUARD_PULSE_TICK_1KHZ pulses (>2000us)'
      },
      {
        tsMs: 1030,
        sev: 'NOTICE',
        code: 1003,
        msg: 'MEDGUARD FAILSAFE_LOCK cutoff=126.0us (<150us SLA) dual_channel=SAFE_OFF'
      }
    );
  } else {
    events.push({
      tsMs: 1058,
      sev: 'INFO',
      code: 1005,
      msg: 'Continuous 1kHz audit PASS: 0 faults, 0 deadline misses, /pps/medguard/state synced'
    });
  }

  return {
    scenario: cfg,
    mitigated,
    snapshot,
    metrics: {
      cutoffLatencyUs: effectiveCutoffUs,
      p99JitterUs: effectiveP99JitterUs,
      peakBubbleUl: cfg.peakBubbleUl,
      peakTorqueNm: cfg.peakTorqueNm,
      peakPressureMmHg: cfg.peakPressureMmHg,
      deadlineMisses,
      slaCutoffCompliant: effectiveCutoffUs <= SLA_LIMITS.cutoffLatencyUs,
      slaJitterCompliant: effectiveP99JitterUs <= SLA_LIMITS.pulseJitterP99Us
    },
    samples,
    ppsText: formatPpsState(snapshot),
    slog2Lines: formatSlog2Lines(events),
    comparison: comparePrioInherit()
  };
}

/**
 * Create a live real-time workbench state for interactive oscilloscope streaming.
 */
export function createLiveState(scenarioId = 'nominal-or', mitigated = true) {
  const run = runScenario(scenarioId, { mitigated });
  return {
    scenarioId,
    mitigated: run.mitigated,
    tick: 60,
    paused: false,
    buffer: run.samples.slice(),
    snapshot: { ...run.snapshot },
    metrics: { ...run.metrics },
    ppsText: run.ppsText,
    slog2Lines: run.slog2Lines.slice()
  };
}

/**
 * Advance live workbench stream by 1 ms tick while preserving active fault/safe latch.
 */
export function stepRealtimeState(state) {
  const nextTick = state.tick + 1;
  const n1 = deterministicNoise(nextTick * 17 + 3);
  const n2 = deterministicNoise(nextTick * 29 + 7);
  const last = state.buffer[state.buffer.length - 1];

  const isTripped =
    state.snapshot.state === 'TRIPPED_SAFE' ||
    state.snapshot.state === 'FAILSAFE_LOCK' ||
    state.snapshot.state === 'SLA_BREACH';

  const sample = {
    ms: nextTick,
    infusionFlowMlHr: isTripped
      ? 0.0
      : Number((42.0 + n1 * 0.45).toFixed(2)),
    linePressureMmHg: isTripped
      ? Number(Math.max(46.0, last.linePressureMmHg * 0.96 + n2 * 0.6).toFixed(1))
      : Number((118.0 + n2 * 1.6).toFixed(1)),
    airBubbleUl:
      state.scenarioId === 'air-in-line'
        ? 62.0
        : state.scenarioId === 'priority-inversion' && !state.mitigated
          ? 54.0
          : 0.0,
    cobotJoint3TorqueNm: isTripped
      ? Number(Math.max(0.6, last.cobotJoint3TorqueNm * 0.92).toFixed(2))
      : Number((6.4 + Math.sin(nextTick * 0.22) * 0.42 + n1 * 0.14).toFixed(2)),
    pulseJitterUs:
      state.snapshot.state === 'SLA_BREACH'
        ? Number((340.0 + Math.abs(n1) * 72.0).toFixed(2))
        : Number((10.2 + Math.abs(n2) * 2.6).toFixed(2)),
    cutoffLatencyUs: state.metrics.cutoffLatencyUs,
    valveClosed: isTripped,
    cobotBrakeLatched: isTripped,
    missedWdgPulses: state.snapshot.missedWdgPulses
  };

  const nextBuffer = state.buffer.slice(1);
  nextBuffer.push(sample);

  const nextSnapshot = {
    ...state.snapshot,
    tickSeq: state.snapshot.tickSeq + 1,
    infusionFlowMlHr: sample.infusionFlowMlHr,
    linePressureMmHg: sample.linePressureMmHg,
    cobotJoint3TorqueNm:
      state.scenarioId === 'cobot-overtorque'
        ? Math.max(state.snapshot.cobotJoint3TorqueNm, sample.cobotJoint3TorqueNm)
        : sample.cobotJoint3TorqueNm
  };

  return {
    ...state,
    tick: nextTick,
    buffer: nextBuffer,
    snapshot: nextSnapshot,
    ppsText: formatPpsState(nextSnapshot)
  };
}
