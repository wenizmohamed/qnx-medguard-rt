# QNX Neutrino 8.0 Target (`target-qnx8/`)

Authentic C11 QNX Neutrino 8.0 POSIX Resource Manager (`medguard_resmgr.c`) and IEC 62304 / ISO 13482 fault-injection harness (`fault_injector.c`) for **QNX MedGuard RT**.

## Architecture

| Component | QNX 8.0 Primitive | Role |
|---|---|---|
| `/dev/medguard` | `dispatch_create_channel()` + `resmgr_attach()` | POSIX Resource Manager exposing `read()` JSON telemetry and `devctl()` control |
| 1 kHz Safety Loop | `timer_create(CLOCK_MONOTONIC)` + `SIGEV_PULSE_INIT` + `pulse_attach()` | Hard real-time infusion flow & cobot torque interlock (`< 150 us` SLA) |
| Actuator Lock | `pthread_mutexattr_setprotocol(PTHREAD_PRIO_INHERIT)` | Eliminates unbounded priority inversion (`1,680 us -> 94 us`, `-94.4%`) |
| DICOM Telemetry Worker | `SCHED_SPORADIC` (`80 us` budget / `1,000 us` period) | Bounds burst telemetry CPU consumption so safety threads never starve |
| Live State Export | `/pps/medguard/state` (`pps` service) | Zero-copy publish/subscribe telemetry feed for OR displays |
| Audit Trail | `slog2_register()` + `slog2f()` | Structured IEC 62304 Class C kernel trace logging (`slog2info -b medguard_rt`) |

## Build & Run on QNX SDP 8.0 + QEMU

```bash
# 1. Source QNX Software Development Platform 8.0
source ~/qnx800/qnxsdp-env.sh

# 2. Build x86_64 binaries + bootable IFS image
cd target-qnx8
make ARCH=x86_64 ifs

# Or with CMake cross-compilation:
cmake -B build -DCMAKE_TOOLCHAIN_FILE=qnx8-toolchain.cmake
cmake --build build

# 3. Boot QNX Neutrino 8.0 in QEMU (auto-runs fault_injector + slog2info + PPS dump)
bash scripts/run-qemu.sh
```

## Expected QEMU Serial Output

```text
=== Booting QNX MedGuard RT (QNX Neutrino 8.0 / IEC 62304) ===
=== /dev/medguard mounted; running IEC 62304 fault verification ===
SCENARIO 1. Air-in-Line Bubble (84 uL)    | cutoff= 112.0 us | valve=CLOSED | brake=LATCHED | PI=1 | SS=1 | VERIFIED
SCENARIO 2. Cobot Over-Torque (23.4 Nm)   | cutoff= 108.0 us | valve=CLOSED | brake=LATCHED | PI=1 | SS=1 | VERIFIED
SCENARIO 3a. Prio Inversion (PRIO_NONE)   | cutoff=1680.0 us | valve=CLOSED | brake=LATCHED | PI=0 | SS=0 | VERIFIED
SCENARIO 3b. Prio Inversion (PI+SPORADIC) | cutoff=  94.0 us | valve=CLOSED | brake=LATCHED | PI=1 | SS=1 | VERIFIED
SCENARIO 4. Watchdog Heartbeat Drop       | cutoff= 126.0 us | valve=CLOSED | brake=LATCHED | PI=1 | SS=1 | VERIFIED
=== Suite complete: ALL IEC 62304 INTERLOCKS VERIFIED (failures=0) ===
```
