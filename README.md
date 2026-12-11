# QNX MedGuard RT

[![License: MIT](https://img.shields.io/badge/License-MIT-0D9488.svg)](LICENSE)
[![QNX Neutrino 8.0](https://img.shields.io/badge/QNX-Neutrino%208.0-0E1726.svg)](target-qnx8/README.md)
[![Standards](https://img.shields.io/badge/Standards-IEC%2062304%20%7C%20ISO%2013482-0284C7.svg)](src/iec62304Audit.js)

**Deterministic QNX Neutrino 8.0 Dual-Channel Anesthesia Infusion & 6-DOF Surgical Cobot Safety Interlock Resource Manager (`/dev/medguard`) + Real-Time Clinical Telemetry Workbench.**

Built for **QNX Global Hackathon 2026 — Robotics & Medical**.

- **Live Clinical Workbench:** https://qnx-medguard-rt.vercel.app/
- **1080p Demo Walkthrough (< 2 min):** https://youtu.be/au3hXgpqMhQ
- **Source Repository (MIT):** https://github.com/wenizmohamed/qnx-medguard-rt
- **QNX Platform / Target / Toolchain:** QNX Neutrino RTOS 8.0 (QNX SDP 8.0 / `procnto-smp-instr`), x86_64 QEMU & ARM64 (`aarch64le`), `qcc -Vgcc_ntox86_64`, `mkifs`, and CMake (`target-qnx8/qnx8-toolchain.cmake`)

---

## Why QNX MedGuard RT?

Modern operating rooms co-locate closed-loop anesthesia infusion pumps (IEC 62304 Class C / IEC 60601-2-24) alongside 6-DOF surgical collaborative robots (ISO 13482). When an ultrasonic air-in-line bolus (`> 50 uL`) or a cobot joint over-torque collision (`> 18.0 Nm`) occurs during a medium-priority DICOM imaging telemetry burst, priority inversion on a naive POSIX mutex (`PTHREAD_PRIO_NONE` + `SCHED_RR`) delays hardware interlock cutoff to **1,680 us** — breaching the **150 us** clinical safety SLA by **11.2x**.

**QNX MedGuard RT** solves this end-to-end on **QNX Neutrino 8.0**:
1. **Authentic QNX 8.0 C11 Resource Manager (`target-qnx8/medguard_resmgr.c`):** Mounts `/dev/medguard` with `dispatch_create_channel()`, `resmgr_attach()`, `pulse_attach()`, and a 1 kHz `CLOCK_MONOTONIC` timer delivering `MEDGUARD_PULSE_TICK_1KHZ` via `SIGEV_PULSE_INIT`.
2. **Deterministic Priority-Inversion Elimination:** Combines `PTHREAD_PRIO_INHERIT` on the valve/brake actuator mutex with `SCHED_SPORADIC` (`80 us` budget / `1,000 us` replenishment period) on the background DICOM worker — slashing worst-case interlock cutoff latency from **`1,680 us` -> `94 us` (`-94.4%`)** and eliminating all `14` deadline misses.
3. **Live QNX PPS & `slog2` Telemetry:** Publishes real-time state to `/pps/medguard/state` and logs structured IEC 62304 audit events via `slog2f()`.
4. **Zero-Dep Safety Audit CLI (`cli/medguard-cli.mjs`) & Clinical Workbench (`public/`):** Evaluates formal rules `MED001..MED006`, emits **JSON, Markdown, and SARIF v2.1.0**, and renders a Swiss-medical dual-channel real-time SVG oscilloscope + interactive hardware interlock schematic.

---

## Repository Layout

```text
qnx-medguard-rt/
├── target-qnx8/                 # Authentic QNX Neutrino 8.0 C11 target codebase
│   ├── medguard_protocol.h      # Shared /dev/medguard devctl() ABI & safety limits
│   ├── medguard_resmgr.c        # POSIX Resource Manager, 1 kHz pulse, PI mutex, SCHED_SPORADIC, PPS, slog2
│   ├── fault_injector.c         # IEC 62304 / ISO 13482 hazard injector & <150 us SLA verifier
│   ├── Makefile                 # qcc -Vgcc_ntox86_64 + mkifs build rules
│   ├── CMakeLists.txt           # C11 CMake build configuration
│   ├── qnx8-toolchain.cmake     # QNX SDP 8.0 cross-compilation toolchain
│   ├── qnx8-qemu-x86_64.build   # Bootable procnto-smp-instr IFS image buildfile
│   ├── scripts/run-qemu.sh      # One-command QNX 8.0 QEMU x86_64 launcher
│   └── README.md                # Exact QNX SDP 8.0 / QEMU build & run guide
├── src/                         # Pure ESM deterministic engine & compliance auditor
│   ├── medguardEngine.js        # 5 clinical/robotics scenarios + live stream + PI benchmark
│   ├── iec62304Audit.js         # Rules MED001..MED006 + Markdown + SARIF v2.1.0 generator
│   └── ppsParser.js             # QNX /pps/medguard/state & slog2info serializer/parser
├── cli/
│   └── medguard-cli.mjs         # Zero-dep CLI (exit 0 PASS / exit 2 SAFETY_TRIP)
├── public/                      # Clinical Swiss-Medical Web Workbench (Vercel prod)
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   └── engine/                  # Byte-identical sync of src/*.js
├── test/
│   └── medguard.test.mjs        # 40+ deterministic unit, CLI, SARIF & parity tests
├── LICENSE                      # MIT License
└── package.json
```

---

## Quick Start

### 1. Run Deterministic Tests (`node --test`)

```bash
npm test
```

### 2. Run the IEC 62304 / ISO 13482 Safety Audit CLI

```bash
# Nominal OR baseline (exit 0 PASS)
node cli/medguard-cli.mjs --scenario nominal-or --format markdown

# Air-in-line bubble hazard (exit 2 SAFETY_TRIP, <120 us safe valve cutoff)
node cli/medguard-cli.mjs --scenario air-in-line --format json

# Unmitigated Priority Inversion (1,680 us breach -> exit 2)
node cli/medguard-cli.mjs --scenario priority-inversion --format sarif

# Mitigated with PTHREAD_PRIO_INHERIT + SCHED_SPORADIC (94 us -> exit 0 PASS)
node cli/medguard-cli.mjs --scenario priority-inversion --mitigated true --format markdown

# Before vs After Priority Inheritance Benchmark
node cli/medguard-cli.mjs --compare-pi
```

### 3. Build & Boot on QNX Neutrino 8.0 (SDP 8.0 + QEMU)

```bash
source ~/qnx800/qnxsdp-env.sh
cd target-qnx8
bash scripts/run-qemu.sh
```

---

## Before vs After `PTHREAD_PRIO_INHERIT` + `SCHED_SPORADIC`

| Metric | Before (`PTHREAD_PRIO_NONE` + `SCHED_RR`) | After (`PTHREAD_PRIO_INHERIT` + `SCHED_SPORADIC`) | Delta |
|---|---:|---:|---:|
| Worst-Case Cutoff Latency | **1,680.0 us** (SLA BREACH) | **94.0 us** (PASS &le; 150 us) | **-94.4%** |
| 1 kHz Pulse Jitter (p99) | 412.0 us | 12.4 us | **-97.0%** |
| IEC 62304 Deadline Misses | 14 | **0** | **-100%** |

---

## License

Released under the [MIT License](LICENSE).
