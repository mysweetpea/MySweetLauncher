#!/usr/bin/env bash
# MySweetLauncher — real-distro test harness (QEMU cloud VMs).
#
# Boots a stock cloud image of a distro in QEMU (KVM), installs an X server
# (Xvfb) + Electron runtime libraries, runs the AppImage headless, and checks
# that the renderer answers on the DevTools port. One command per distro:
#
#   scripts/test-vm/test-vm.sh ubuntu-24.04
#   scripts/test-vm/test-vm.sh fedora-41 --appimage dist/MySweetLauncher-0.1.1.AppImage
#
# Requires: qemu-system-x86_64, qemu-img, ssh, curl, a readable /dev/kvm.
# Base images are cached in ~/.cache/msp-test-vm/images (download once).
set -euo pipefail

CACHE="${MSP_VM_CACHE:-$HOME/.cache/msp-test-vm}"
IMAGES="$CACHE/images"
LOGS="$CACHE/logs"
SSH_PORT="${MSP_VM_SSH_PORT:-2222}"
CDP_PORT="${MSP_VM_CDP_PORT:-9222}"
MEM="${MSP_VM_MEM:-4096}"
CPUS="${MSP_VM_CPUS:-4}"
BOOT_TIMEOUT="${MSP_VM_BOOT_TIMEOUT:-240}"

usage() {
  cat <<'EOF'
Usage: test-vm.sh <distro> [--appimage PATH] [--deb PATH] [--keep] [--no-test]

Distros:
  ubuntu-24.04  ubuntu-22.04  debian-12  fedora-41  arch

Options:
  --appimage PATH  AppImage to test (default: newest dist/MySweetLauncher-*.AppImage)
  --deb PATH       .deb to install and test instead of the AppImage
  --keep           keep the VM overlay + logs (don't delete the overlay)
  --no-test        boot and prepare the VM, then exit (login hint printed)
EOF
}

if [ $# -lt 1 ] || [ "$1" = "-h" ] || [ "$1" = "--help" ]; then usage; exit 0; fi
DISTRO="$1"; shift
APPIMAGE=""; DEB=""; KEEP=0; NOTEST=0
while [ $# -gt 0 ]; do
  case "$1" in
    --appimage) APPIMAGE="$2"; shift 2 ;;
    --deb) DEB="$2"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    --no-test) NOTEST=1; shift ;;
    *) echo "Unknown option: $1" >&2; usage; exit 2 ;;
  esac
done

# ---------------------------------------------------------------- distro table
# image_url | package manager install expression (Xvfb + Electron runtime libs)
case "$DISTRO" in
  ubuntu-24.04)
    IMAGE_URL="https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img"
    IMAGE_NAME="ubuntu-24.04.qcow2"
    PKGS="xvfb libgtk-3-0 libnss3 libasound2t64 libgbm1 libxss1 libxtst6 libatk-bridge2.0-0 libatspi2.0-0 libcups2t64"
    PM="apt" ;;
  ubuntu-22.04)
    IMAGE_URL="https://cloud-images.ubuntu.com/jammy/current/jammy-server-cloudimg-amd64.img"
    IMAGE_NAME="ubuntu-22.04.qcow2"
    PKGS="xvfb libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 libxtst6 libatk-bridge2.0-0 libatspi2.0-0 libcups2"
    PM="apt" ;;
  debian-12)
    IMAGE_URL="https://cloud.debian.org/images/cloud/bookworm/latest/debian-12-genericcloud-amd64.qcow2"
    IMAGE_NAME="debian-12.qcow2"
    PKGS="xvfb libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 libxtst6 libatk-bridge2.0-0 libatspi2.0-0 libcups2"
    PM="apt" ;;
  fedora-41)
    IMAGE_URL="https://download.fedoraproject.org/pub/fedora/linux/releases/41/Cloud/x86_64/images/Fedora-Cloud-Base-Generic-41-1.4.x86_64.qcow2"
    IMAGE_NAME="fedora-41.qcow2"
    PKGS="xorg-x11-server-Xvfb gtk3 nss alsa-lib mesa-libgbm libXScrnSaver libXtst at-spi2-atk libcups"
    PM="dnf" ;;
  arch)
    IMAGE_URL="https://geo.mirror.pkgbuild.com/images/latest/Arch-Linux-x86_64-cloudimg.qcow2"
    IMAGE_NAME="arch.qcow2"
    PKGS="xorg-server-xvfb gtk3 nss alsa-lib mesa libxss libxtst at-spi2-core libcups"
    PM="pacman" ;;
  *) echo "Unknown distro: $DISTRO" >&2; usage; exit 2 ;;
esac

for bin in qemu-system-x86_64 qemu-img ssh scp curl; do
  command -v "$bin" >/dev/null || { echo "Missing required tool: $bin" >&2; exit 1; }
done
[ -r /dev/kvm ] || echo "WARNING: /dev/kvm not readable — KVM acceleration disabled (slow)" >&2

mkdir -p "$IMAGES" "$LOGS"
RUN_DIR="$(mktemp -d "$CACHE/run-$DISTRO-XXXXXX")"
SSH_KEY="$RUN_DIR/id_ed25519"
# Early trap: remove the run dir if we bail before the VM is up (the main cleanup below replaces this).
early_cleanup() { [ "$KEEP" = "1" ] || rm -rf "$RUN_DIR"; }
trap early_cleanup EXIT
ssh-keygen -q -t ed25519 -N "" -f "$SSH_KEY"

# ---------------------------------------------------------------- base image
BASE="$IMAGES/$IMAGE_NAME"
if [ ! -f "$BASE" ]; then
  echo "==> Downloading $DISTRO cloud image ($IMAGE_NAME)…"
  curl -L --fail --retry 3 -o "$BASE.part" "$IMAGE_URL"
  mv "$BASE.part" "$BASE"
fi
OVERLAY="$RUN_DIR/overlay.qcow2"
qemu-img create -q -f qcow2 -b "$BASE" -F qcow2 "$OVERLAY"
qemu-img resize -q "$OVERLAY" +8G   # room for packages + the AppImage; cloud-init growpart expands root

# ---------------------------------------------------------------- cloud-init seed
# QEMU vvfat exposes a host directory as a FAT drive; label=cidata is what
# cloud-init's NoCloud datasource looks for (no ISO tooling needed).
SEED="$RUN_DIR/seed"
mkdir -p "$SEED"
PUBKEY="$(cat "$SSH_KEY.pub")"
cat > "$SEED/meta-data" <<EOF
instance-id: msp-test-$DISTRO
local-hostname: msp-test
EOF
cat > "$SEED/user-data" <<EOF
#cloud-config
users:
  - name: tester
    sudo: "ALL=(ALL) NOPASSWD:ALL"
    shell: /bin/bash
    ssh_authorized_keys:
      - $PUBKEY
ssh_pwauth: false
package_update: false
EOF

# ---------------------------------------------------------------- boot
echo "==> Booting $DISTRO (KVM, ${CPUS} vCPU, ${MEM} MB, ssh :$SSH_PORT)…"
QEMU_ARGS=(
  -enable-kvm -cpu host -smp "$CPUS" -m "$MEM"
  -drive "file=$OVERLAY,if=virtio,format=qcow2"
  -drive "driver=vvfat,dir=$SEED,rw=on,label=cidata,if=virtio"
  -nic "user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:${SSH_PORT}-:22"
  -display none -serial "file:$LOGS/$DISTRO-serial.log"
  -daemonize -pidfile "$RUN_DIR/qemu.pid"
)
qemu-system-x86_64 "${QEMU_ARGS[@]}"

cleanup() {
  if [ -f "$RUN_DIR/qemu.pid" ]; then
    QPID="$(cat "$RUN_DIR/qemu.pid" 2>/dev/null || true)"
    if [ -n "$QPID" ]; then
      kill "$QPID" 2>/dev/null || true
      sleep 1
      kill -9 "$QPID" 2>/dev/null || true
    fi
  fi
  if [ "$KEEP" = "1" ]; then
    echo "==> Kept run dir: $RUN_DIR (serial log: $LOGS/$DISTRO-serial.log)"
  else
    rm -rf "$RUN_DIR"
  fi
}
trap cleanup EXIT

SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 -o LogLevel=ERROR -p "$SSH_PORT")
SCP_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 -o LogLevel=ERROR -P "$SSH_PORT")
echo "==> Waiting for SSH (up to ${BOOT_TIMEOUT}s)…"
DEADLINE=$(( $(date +%s) + BOOT_TIMEOUT ))
until ssh "${SSH_OPTS[@]}" tester@127.0.0.1 'echo ssh-ready' 2>/dev/null | grep -q ssh-ready; do
  if [ "$(date +%s)" -ge "$DEADLINE" ]; then
    echo "FAIL: SSH never came up. Serial tail:" >&2
    tail -n 25 "$LOGS/$DISTRO-serial.log" >&2 || true
    exit 1
  fi
  sleep 3
done

echo "==> Installing test packages ($PM)…"
case "$PM" in
  apt) ssh "${SSH_OPTS[@]}" tester@127.0.0.1 "sudo DEBIAN_FRONTEND=noninteractive apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $PKGS >/dev/null" ;;
  dnf) ssh "${SSH_OPTS[@]}" tester@127.0.0.1 "sudo dnf -q -y install $PKGS >/dev/null" ;;
  pacman) ssh "${SSH_OPTS[@]}" tester@127.0.0.1 "sudo pacman -Sy --noconfirm --needed $PKGS >/dev/null" ;;
esac

if [ "$NOTEST" = "1" ]; then
  echo "==> VM ready (--no-test). SSH in with:"
  echo "    ssh ${SSH_OPTS[*]} tester@127.0.0.1"
  trap - EXIT
  [ "$KEEP" = "1" ] && echo "    (run dir kept at $RUN_DIR)" || { rm -rf "$RUN_DIR"; }
  exit 0
fi

# ---------------------------------------------------------------- payload
if [ -z "$DEB" ] && [ -z "$APPIMAGE" ]; then
  APPIMAGE="$(ls -1t dist/MySweetLauncher-*.AppImage dist/*.AppImage 2>/dev/null | head -1 || true)"
  [ -n "$APPIMAGE" ] || { echo "No AppImage in dist/ — pass --appimage PATH" >&2; exit 2; }
fi

echo "==> Running app smoke test in the VM…"
REMOTE_RUN=""
if [ -n "$DEB" ]; then
  [ -f "$DEB" ] || { echo "Missing .deb: $DEB" >&2; exit 2; }
  scp "${SCP_OPTS[@]}" "$DEB" tester@127.0.0.1:/tmp/app.deb >/dev/null
  ssh "${SSH_OPTS[@]}" tester@127.0.0.1 "sudo dpkg -i /tmp/app.deb >/tmp/dpkg.log 2>&1 || sudo (apt-get -f -y install || dnf -y install) >>/tmp/dpkg.log 2>&1; which mysweetlauncher || ls /opt/MySweetLauncher 2>/dev/null"
  REMOTE_RUN="mysweetlauncher --no-sandbox --disable-gpu --remote-debugging-port=$CDP_PORT"
else
  [ -f "$APPIMAGE" ] || { echo "Missing AppImage: $APPIMAGE" >&2; exit 2; }
  NAME="$(basename "$APPIMAGE")"
  scp "${SCP_OPTS[@]}" "$APPIMAGE" "tester@127.0.0.1:/tmp/$NAME" >/dev/null
  ssh "${SSH_OPTS[@]}" tester@127.0.0.1 "chmod +x /tmp/$NAME"
  REMOTE_RUN="xvfb-run -a /tmp/$NAME --appimage-extract-and-run --no-sandbox --disable-gpu --remote-debugging-port=$CDP_PORT"
fi

ssh "${SSH_OPTS[@]}" tester@127.0.0.1 "nohup sh -c '$REMOTE_RUN' >/tmp/app.log 2>&1 & echo \$! > /tmp/app.pid"

PASS=0
DEADLINE=$(( $(date +%s) + 90 ))
until [ "$(date +%s)" -ge "$DEADLINE" ]; do
  if ssh "${SSH_OPTS[@]}" tester@127.0.0.1 "curl -sf http://127.0.0.1:$CDP_PORT/json 2>/dev/null | head -c 20" 2>/dev/null | grep -q '\['; then
    PASS=1
    break
  fi
  sleep 3
done

ssh "${SSH_OPTS[@]}" tester@127.0.0.1 "curl -sf http://127.0.0.1:$CDP_PORT/json 2>/dev/null | head -c 600 > /tmp/cdp.json || true; head -c 3000 /tmp/app.log > /tmp/app.head 2>/dev/null || true; kill \$(cat /tmp/app.pid 2>/dev/null) 2>/dev/null || true" >/dev/null 2>&1 || true
scp "${SCP_OPTS[@]}" tester@127.0.0.1:/tmp/app.head "$LOGS/$DISTRO-app.log" >/dev/null 2>&1 || true
scp "${SCP_OPTS[@]}" tester@127.0.0.1:/tmp/cdp.json "$LOGS/$DISTRO-cdp.json" >/dev/null 2>&1 || true

if [ "$PASS" = "1" ]; then
  echo "PASS: $DISTRO — renderer answered on the DevTools port (log: $LOGS/$DISTRO-app.log)"
else
  echo "FAIL: $DISTRO — renderer did not answer within 90s (log: $LOGS/$DISTRO-app.log)" >&2
  tail -n 25 "$LOGS/$DISTRO-app.log" >&2 || true
  exit 1
fi
