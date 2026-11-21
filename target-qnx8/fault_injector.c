/*
 * QNX MedGuard RT — IEC 62304 / ISO 13482 Safety Fault Injector & SLA Verifier
 * SPDX-License-Identifier: MIT
 *
 * Connects to /dev/medguard via POSIX devctl() to exercise all 4 deterministic
 * clinical/robotics hazard scenarios and verify < 150 us hardware cutoff SLA
 * before and after PTHREAD_PRIO_INHERIT + SCHED_SPORADIC mitigation.
 */

#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <devctl.h>

#include "medguard_protocol.h"

static int query_status(int fd, medguard_telemetry_t *out) {
    memset(out, 0, sizeof(*out));
    return devctl(fd, DCMD_MEDGUARD_GET_STATUS, out, sizeof(*out), NULL);
}

static int reset_interlock(int fd) {
    return devctl(fd, DCMD_MEDGUARD_RESET_INTERLOCK, NULL, 0, NULL);
}

static int set_policy(int fd, uint8_t pi, uint8_t sporadic) {
    medguard_policy_cmd_t pol;
    memset(&pol, 0, sizeof(pol));
    pol.enable_prio_inherit   = pi;
    pol.enable_sched_sporadic = sporadic;
    pol.sporadic_budget_us    = 80U;
    pol.sporadic_period_us    = 1000U;
    return devctl(fd, DCMD_MEDGUARD_SET_SCHED_POLICY, &pol, sizeof(pol), NULL);
}

static int inject_and_verify(int fd, const char *label, uint32_t fault_mask,
                             float magnitude, int expect_sla_pass) {
    medguard_fault_cmd_t cmd = { .fault_mask = fault_mask, .magnitude = magnitude };
    if (devctl(fd, DCMD_MEDGUARD_INJECT_FAULT, &cmd, sizeof(cmd), NULL) != EOK) {
        fprintf(stderr, "[ERROR] devctl INJECT_FAULT failed for %s\n", label);
        return 1;
    }

    usleep(3000); /* Allow 1 kHz interlock cycle + PPS publish */

    medguard_telemetry_t snap;
    if (query_status(fd, &snap) != EOK) {
        fprintf(stderr, "[ERROR] devctl GET_STATUS failed for %s\n", label);
        return 1;
    }

    int sla_ok = (snap.last_cutoff_us <= MEDGUARD_SLA_CUTOFF_US) &&
                 snap.valve_closed && snap.cobot_brake_latched;

    printf("SCENARIO %-32s | cutoff=%6.1f us | valve=%s | brake=%s | PI=%u | SS=%u | %s\n",
           label,
           snap.last_cutoff_us,
           snap.valve_closed ? "CLOSED" : "OPEN  ",
           snap.cobot_brake_latched ? "LATCHED" : "FREE   ",
           snap.prio_inherit_enabled,
           snap.sched_sporadic_enabled,
           (sla_ok == expect_sla_pass) ? "VERIFIED" : "MISMATCH");

    return (sla_ok == expect_sla_pass) ? 0 : 1;
}

int main(void) {
    int fd = open(MEDGUARD_DEV_PATH, O_RDWR);
    if (fd < 0) {
        perror("open(/dev/medguard)");
        fprintf(stderr, "Start medguard_resmgr first on QNX Neutrino 8.0.\n");
        return EXIT_FAILURE;
    }

    int failures = 0;
    printf("=== QNX MedGuard RT — IEC 62304 / ISO 13482 Fault Verification Suite ===\n");

    /* 1. Air-in-Line Bubble Occlusion Hazard (84 uL > 50 uL limit) */
    (void)set_policy(fd, 1U, 1U);
    (void)reset_interlock(fd);
    failures += inject_and_verify(fd, "1. Air-in-Line Bubble (84 uL)",
                                  MEDGUARD_FAULT_AIR_BUBBLE, 84.0f, 1);

    /* 2. Cobot Joint-3 Over-Torque Collision (23.4 Nm > 18.0 Nm ISO 13482) */
    (void)reset_interlock(fd);
    failures += inject_and_verify(fd, "2. Cobot Over-Torque (23.4 Nm)",
                                  MEDGUARD_FAULT_COBOT_OVERTORQUE, 23.4f, 1);

    /* 3a. Priority Inversion WITHOUT PTHREAD_PRIO_INHERIT (expect SLA breach) */
    (void)set_policy(fd, 0U, 0U);
    (void)reset_interlock(fd);
    failures += inject_and_verify(fd, "3a. Prio Inversion (PRIO_NONE)",
                                  MEDGUARD_FAULT_PRIO_INVERSION, 1680.0f, 0);

    /* 3b. Priority Inversion WITH PTHREAD_PRIO_INHERIT + SCHED_SPORADIC */
    (void)set_policy(fd, 1U, 1U);
    (void)reset_interlock(fd);
    failures += inject_and_verify(fd, "3b. Prio Inversion (PI+SPORADIC)",
                                  MEDGUARD_FAULT_PRIO_INVERSION, 1680.0f, 1);

    /* 4. Watchdog Pulse Starvation -> Fail-Safe Dual-Channel Cutoff */
    (void)reset_interlock(fd);
    failures += inject_and_verify(fd, "4. Watchdog Heartbeat Drop",
                                  MEDGUARD_FAULT_WDG_STARVATION, 2.0f, 1);

    (void)reset_interlock(fd);
    close(fd);

    printf("=== Suite complete: %s (failures=%d) ===\n",
           failures == 0 ? "ALL IEC 62304 INTERLOCKS VERIFIED" : "FAILURES DETECTED",
           failures);
    return failures == 0 ? EXIT_SUCCESS : 2;
}
