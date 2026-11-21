/*
 * QNX MedGuard RT — Shared QNX Neutrino 8.0 IPC / devctl() Protocol Header
 * SPDX-License-Identifier: MIT
 *
 * Standards: IEC 62304 Class C (Software Safety), ISO 13482 (Personal Care /
 * Surgical Cobot Force & Torque Limiting), POSIX.1-2017 / QNX SDP 8.0.
 */

#ifndef MEDGUARD_PROTOCOL_H
#define MEDGUARD_PROTOCOL_H

#include <stdint.h>
#include <devctl.h>

#ifdef __cplusplus
extern "C" {
#endif

#define MEDGUARD_DEV_PATH           "/dev/medguard"
#define MEDGUARD_PPS_STATE_PATH     "/pps/medguard/state"

/* QNX Neutrino 8.0 Real-Time Thread Priorities (0..255) */
#define MEDGUARD_PRIO_INTERLOCK     240 /* 1 kHz closed-loop safety interlock */
#define MEDGUARD_PRIO_SENSOR_ISR    230 /* Ultrasonic bubble & torque bridge  */
#define MEDGUARD_PRIO_DICOM_BURST   120 /* Medium-prio telemetry/DICOM worker */
#define MEDGUARD_PRIO_VALVE_MAINT   60  /* Low-prio valve calibration/logger  */
#define MEDGUARD_PRIO_SPORADIC_LOW  40  /* SCHED_SPORADIC background floor    */

/* Deterministic Safety Limits (IEC 62304 + ISO 13482) */
#define MEDGUARD_SLA_CUTOFF_US      150.0f /* Max hardware interlock cutoff    */
#define MEDGUARD_SLA_JITTER_US      25.0f  /* Max 1 kHz pulse jitter (p99)     */
#define MEDGUARD_LIMIT_BUBBLE_UL    50.0f  /* Air-in-line threshold (uL)       */
#define MEDGUARD_LIMIT_TORQUE_NM    18.0f  /* ISO 13482 Joint-3 torque limit   */
#define MEDGUARD_LIMIT_PRESS_MMHG   260.0f /* IV occlusion pressure threshold  */
#define MEDGUARD_WDG_MAX_MISSES     2U     /* Missed 1 kHz pulses -> fail-safe */

/* QNX Pulse Codes (_PULSE_CODE_MINAVAIL .. _PULSE_CODE_MAXAVAIL) */
#define MEDGUARD_PULSE_TICK_1KHZ    (_PULSE_CODE_MINAVAIL + 1)
#define MEDGUARD_PULSE_SENSOR_IRQ   (_PULSE_CODE_MINAVAIL + 2)
#define MEDGUARD_PULSE_WDG_EXPIRE   (_PULSE_CODE_MINAVAIL + 3)

/* Fault Injection & Active Trip Bitmasks */
#define MEDGUARD_FAULT_NONE             0x0000U
#define MEDGUARD_FAULT_AIR_BUBBLE       0x0001U
#define MEDGUARD_FAULT_COBOT_OVERTORQUE 0x0002U
#define MEDGUARD_FAULT_PRIO_INVERSION   0x0004U
#define MEDGUARD_FAULT_WDG_STARVATION   0x0008U

/* Interlock Finite State Machine */
typedef enum medguard_state_e {
    MEDGUARD_STATE_NOMINAL       = 0,
    MEDGUARD_STATE_TRIPPED_SAFE  = 1,
    MEDGUARD_STATE_SLA_BREACH    = 2,
    MEDGUARD_STATE_FAILSAFE_LOCK = 3
} medguard_state_t;

/* Real-Time Telemetry Snapshot returned by DCMD_MEDGUARD_GET_STATUS */
typedef struct medguard_telemetry_s {
    uint64_t tick_seq;
    uint64_t timestamp_ns;
    uint32_t state;                  /* medguard_state_t                    */
    uint32_t active_fault_mask;      /* MEDGUARD_FAULT_* bitmask            */
    float    infusion_flow_ml_hr;    /* Channel A: Propofol TCI flow        */
    float    line_pressure_mmhg;     /* Channel A: Downstream IV pressure   */
    float    air_bubble_ul;          /* Channel A: Ultrasonic bubble volume */
    float    cobot_joint3_torque_nm; /* Channel B: 6-DOF Joint-3 torque     */
    float    pulse_jitter_us;        /* 1 kHz MsgReceivePulse jitter        */
    float    last_cutoff_us;         /* Hardware interlock cutoff latency   */
    uint8_t  valve_closed;           /* 1 = pinch-valve closed (safe)       */
    uint8_t  cobot_brake_latched;    /* 1 = electromagnetic brake latched   */
    uint8_t  prio_inherit_enabled;   /* 1 = PTHREAD_PRIO_INHERIT active     */
    uint8_t  sched_sporadic_enabled; /* 1 = SCHED_SPORADIC active           */
    uint32_t missed_wdg_pulses;      /* Consecutive missed 1 kHz heartbeats */
    uint32_t deadline_misses;        /* Cumulative > 150 us cutoff breaches */
} medguard_telemetry_t;

/* Fault Injection Command Payload */
typedef struct medguard_fault_cmd_s {
    uint32_t fault_mask;
    float    magnitude; /* uL for bubble, Nm for torque, us for lock hold   */
} medguard_fault_cmd_t;

/* Scheduler & Mutex Protocol Configuration Payload */
typedef struct medguard_policy_cmd_s {
    uint8_t  enable_prio_inherit;   /* 1 = PTHREAD_PRIO_INHERIT, 0 = NONE   */
    uint8_t  enable_sched_sporadic; /* 1 = SCHED_SPORADIC, 0 = SCHED_RR     */
    uint16_t reserved;
    uint32_t sporadic_budget_us;    /* Initial execution budget (e.g. 80us) */
    uint32_t sporadic_period_us;    /* Replenishment period (e.g. 1000us)   */
} medguard_policy_cmd_t;

/* devctl() Command Codes (Class 'M' for MedGuard) */
#define _DCMD_MEDGUARD                 0x4D
#define DCMD_MEDGUARD_GET_STATUS       __DIOF(_DCMD_MEDGUARD, 1, medguard_telemetry_t)
#define DCMD_MEDGUARD_INJECT_FAULT     __DIOT(_DCMD_MEDGUARD, 2, medguard_fault_cmd_t)
#define DCMD_MEDGUARD_SET_SCHED_POLICY __DIOT(_DCMD_MEDGUARD, 3, medguard_policy_cmd_t)
#define DCMD_MEDGUARD_RESET_INTERLOCK  __DION(_DCMD_MEDGUARD, 4)

#ifdef __cplusplus
}
#endif

#endif /* MEDGUARD_PROTOCOL_H */
