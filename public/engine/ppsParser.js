/**
 * QNX MedGuard RT — QNX Neutrino 8.0 PPS (/pps/medguard/state) & slog2 Parser/Formatter
 * Pure ESM (zero dependencies; byte-identical between Node CLI and browser workbench).
 */

/**
 * Serialize a telemetry state snapshot into authentic QNX PPS object format.
 * @param {object} snap
 * @returns {string}
 */
export function formatPpsState(snap) {
  const lines = [
    '@state',
    `tick_seq:n:${snap.tickSeq}`,
    `state::${snap.state}`,
    `scenario::${snap.scenarioId}`,
    `fault_mask:n:${snap.faultMask}`,
    `infusion_flow_ml_hr:n:${Number(snap.infusionFlowMlHr).toFixed(2)}`,
    `line_pressure_mmhg:n:${Number(snap.linePressureMmHg).toFixed(1)}`,
    `air_bubble_ul:n:${Number(snap.airBubbleUl).toFixed(1)}`,
    `cobot_joint3_torque_nm:n:${Number(snap.cobotJoint3TorqueNm).toFixed(2)}`,
    `pulse_jitter_us:n:${Number(snap.pulseJitterUs).toFixed(2)}`,
    `last_cutoff_us:n:${Number(snap.lastCutoffUs).toFixed(1)}`,
    `valve_closed:b:${snap.valveClosed ? 'true' : 'false'}`,
    `cobot_brake_latched:b:${snap.cobotBrakeLatched ? 'true' : 'false'}`,
    `prio_inherit:b:${snap.prioInheritEnabled ? 'true' : 'false'}`,
    `sched_sporadic:b:${snap.schedSporadicEnabled ? 'true' : 'false'}`,
    `missed_wdg_pulses:n:${snap.missedWdgPulses}`,
    `deadline_misses:n:${snap.deadlineMisses}`,
    `iec62304_verdict::${snap.verdict}`
  ];
  return lines.join('\n') + '\n';
}

/**
 * Parse a QNX PPS object payload (@object + typed attributes) into structured JSON.
 * Supports string (key::val), number (key:n:val), boolean (key:b:val), and JSON (key:json:val).
 * @param {string} raw
 * @returns {{ objectName: string, attributes: Record<string, any>, rawLines: number }}
 */
export function parsePpsObject(raw) {
  const lines = String(raw || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let objectName = 'state';
  const attributes = {};

  for (const line of lines) {
    if (line.startsWith('@')) {
      objectName = line.slice(1).trim() || 'state';
      continue;
    }
    const idx1 = line.indexOf(':');
    if (idx1 === -1) continue;
    const idx2 = line.indexOf(':', idx1 + 1);
    if (idx2 === -1) continue;

    const key = line.slice(0, idx1).trim();
    const encoding = line.slice(idx1 + 1, idx2).trim();
    const val = line.slice(idx2 + 1).trim();

    if (encoding === 'n') {
      const parsed = Number(val);
      attributes[key] = Number.isNaN(parsed) ? 0 : parsed;
    } else if (encoding === 'b') {
      attributes[key] = val === 'true' || val === '1';
    } else if (encoding === 'json') {
      try {
        attributes[key] = JSON.parse(val);
      } catch {
        attributes[key] = val;
      }
    } else {
      attributes[key] = val;
    }
  }

  return { objectName, attributes, rawLines: lines.length };
}

/**
 * Format structured QNX slog2info log entries for medguard_rt buffer.
 * @param {Array<{ tsMs: number, sev: string, code: number, msg: string }>} events
 * @returns {string[]}
 */
export function formatSlog2Lines(events) {
  return events.map((ev) => {
    const sec = Math.floor(ev.tsMs / 1000);
    const ms = Math.floor(ev.tsMs % 1000);
    const ts = `Nov 21 16:00:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
    const sev = String(ev.sev || 'INFO').padEnd(8, ' ');
    return `${ts}  medguard_resmgr.1004  interlock*  ${String(ev.code).padStart(4, '0')}  ${sev} ${ev.msg}`;
  });
}
