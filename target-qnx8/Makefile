# QNX Neutrino 8.0 Makefile for QNX MedGuard RT
# Requires QNX SDP 8.0 environment (`source ~/qnx800/qnxsdp-env.sh`)

ARCH    ?= x86_64
CC       = qcc -Vgcc_nto$(ARCH)
CFLAGS   = -std=c11 -O2 -Wall -Wextra -Werror -D_QNX_SOURCE
LDFLAGS  = -lslog2 -lm

TARGETS  = medguard_resmgr fault_injector

.PHONY: all clean ifs

all: $(TARGETS)

medguard_resmgr: medguard_resmgr.c medguard_protocol.h
	$(CC) $(CFLAGS) -o $@ medguard_resmgr.c $(LDFLAGS)

fault_injector: fault_injector.c medguard_protocol.h
	$(CC) $(CFLAGS) -o $@ fault_injector.c

ifs: all qnx8-qemu-x86_64.build
	mkifs -v qnx8-qemu-x86_64.build qnx8-medguard.ifs

clean:
	rm -f $(TARGETS) *.o qnx8-medguard.ifs
