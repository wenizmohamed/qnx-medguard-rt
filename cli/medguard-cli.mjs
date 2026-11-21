#!/usr/bin/env node
/**
 * QNX MedGuard RT — Zero-Dependency IEC 62304 / ISO 13482 Safety Audit CLI
 *
 * Usage:
 *   node cli/medguard-cli.mjs --scenario <id|all> [--mitigated true|false] [--format json|markdown|sarif]
 *   node cli/medguard-cli.mjs --list
 *   node cli/medguard-cli.mjs --compare-pi
 *
 * Exit codes:
 *   0 — PASS (nominal safe operating envelope or mitigated priority inversion within 150 us SLA)
 *   2 — SAFETY_TRIP (active clinical/robotics safety interlock trip or SLA breach)
 *   1 — CLI usage error
 */

import { SCENARIOS, SCENARIO_IDS, runScenario, comparePrioInherit } from '../src/medguardEngine.js';
import { auditScenarioRun, formatAuditMarkdown, formatAuditSarif } from '../src/iec62304Audit.js';

function printHelp() {
  console.log(`QNX MedGuard RT CLI v1.0.0 — IEC 62304 / ISO 13482 QNX 8.0 Safety Auditor

Usage:
  medguard --scenario <id|all> [--mitigated true|false] [--format json|markdown|sarif]
  medguard --list
  medguard --compare-pi

Scenarios:
  ${SCENARIO_IDS.join(', ')}

Exit Codes:
  0  PASS (all IEC 62304 / ISO 13482 rules compliant, no active trip)
  2  SAFETY_TRIP (active clinical/robotics hazard trip or SLA deadline breach)
  1  Invalid argument`);
}

function parseArgs(argv) {
  const opts = {
    scenario: 'nominal-or',
    format: 'json',
    mitigated: undefined,
    list: false,
    comparePi: false,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--list') {
      opts.list = true;
    } else if (arg === '--compare-pi') {
      opts.comparePi = true;
    } else if (arg === '--scenario' || arg === '-s') {
      opts.scenario = argv[++i];
    } else if (arg === '--format' || arg === '-f') {
      opts.format = argv[++i];
    } else if (arg === '--mitigated' || arg === '-m') {
      const val = argv[++i];
      opts.mitigated = val === 'true' || val === '1';
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (opts.list) {
    const items = SCENARIO_IDS.map((id) => ({
      id,
      title: SCENARIOS[id].title,
      standard: SCENARIOS[id].standard,
      expectedVerdict: SCENARIOS[id].expectedCliVerdict
    }));
    console.log(JSON.stringify(items, null, 2));
    process.exit(0);
  }

  if (opts.comparePi) {
    console.log(JSON.stringify(comparePrioInherit(), null, 2));
    process.exit(0);
  }

  const validFormats = ['json', 'markdown', 'sarif'];
  if (!validFormats.includes(opts.format)) {
    console.error(`Error: Invalid --format "${opts.format}". Expected one of: ${validFormats.join(', ')}`);
    process.exit(1);
  }

  if (opts.scenario === 'all') {
    const audits = SCENARIO_IDS.map((id) => {
      const run = runScenario(id, opts.mitigated !== undefined ? { mitigated: opts.mitigated } : {});
      return auditScenarioRun(run);
    });
    if (opts.format === 'markdown') {
      console.log(audits.map(formatAuditMarkdown).join('\n---\n\n'));
    } else if (opts.format === 'sarif') {
      const combined = formatAuditSarif(audits[0]);
      combined.runs = audits.flatMap((a) => formatAuditSarif(a).runs);
      console.log(JSON.stringify(combined, null, 2));
    } else {
      console.log(JSON.stringify(audits, null, 2));
    }
    const anyTrip = audits.some((a) => a.exitCode !== 0);
    process.exit(anyTrip ? 2 : 0);
  }

  if (!SCENARIOS[opts.scenario]) {
    console.error(`Error: Unknown --scenario "${opts.scenario}". Valid: ${SCENARIO_IDS.join(', ')}, all`);
    process.exit(1);
  }

  const run = runScenario(
    opts.scenario,
    opts.mitigated !== undefined ? { mitigated: opts.mitigated } : {}
  );
  const audit = auditScenarioRun(run);

  if (opts.format === 'markdown') {
    console.log(formatAuditMarkdown(audit));
  } else if (opts.format === 'sarif') {
    console.log(JSON.stringify(formatAuditSarif(audit), null, 2));
  } else {
    console.log(JSON.stringify({ ...audit, ppsState: run.ppsText, slog2Lines: run.slog2Lines }, null, 2));
  }

  process.exit(audit.exitCode);
}

main();
