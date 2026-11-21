#!/usr/bin/env bash
# QNX MedGuard RT — QNX SDP 8.0 Build & QEMU x86_64 Launch Script
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ -z "${QNX_HOST:-}" || -z "${QNX_TARGET:-}" ]]; then
  echo "ERROR: QNX SDP 8.0 environment not loaded."
  echo "Run: source \$HOME/qnx800/qnxsdp-env.sh"
  exit 1
fi

cd "${TARGET_DIR}"
echo "[1/3] Compiling QNX Neutrino 8.0 binaries (medguard_resmgr + fault_injector)..."
make clean && make ARCH=x86_64 ifs

echo "[2/3] Launching QNX Neutrino 8.0 SMP QEMU target..."
echo "      Press Ctrl-A then X to exit QEMU."
qemu-system-x86_64 \
  -smp 2 \
  -m 1024 \
  -nographic \
  -kernel "${TARGET_DIR}/qnx8-medguard.ifs" \
  -serial mon:stdio \
  -object rng-random,filename=/dev/urandom,id=rng0 \
  -device virtio-rng-pci,rng=rng0
