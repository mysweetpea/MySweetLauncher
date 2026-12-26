# QEMU distro test harness

Real-distro smoke tests for the MySweetLauncher builds: boot a stock cloud image
of a distro in QEMU (KVM), install Xvfb + the Electron runtime libraries, run the
AppImage (or .deb) headless, and confirm the renderer answers on the DevTools
port. One command per distro — no manual VM setup.

```bash
scripts/test-vm/test-vm.sh ubuntu-24.04
scripts/test-vm/test-vm.sh fedora-41 --appimage dist/MySweetLauncher-0.1.1.AppImage
scripts/test-vm/test-vm.sh debian-12 --deb dist/mysweetlauncher_0.1.1_amd64.deb
scripts/test-vm/test-vm.sh arch --keep        # keep the overlay + serial log
```

## Distros

| Name | Image | Package manager |
|---|---|---|
| `ubuntu-24.04` | noble-server-cloudimg-amd64 | apt |
| `ubuntu-22.04` | jammy-server-cloudimg-amd64 | apt |
| `debian-12` | debian-12-genericcloud-amd64 | apt |
| `fedora-41` | Fedora-Cloud-Base-Generic-41 | dnf |
| `arch` | Arch-Linux-x86_64-cloudimg | pacman |

## How it works

1. Base images are downloaded once into `~/.cache/msp-test-vm/images/` and reused
   through a throwaway qcow2 overlay per run.
2. A cloud-init NoCloud seed (`user-data`/`meta-data`) is exposed to the VM as a
   FAT drive labelled `cidata` via QEMU's vvfat driver — no ISO tooling needed.
   It creates a `tester` user with a fresh SSH key.
3. SSH arrives over QEMU user networking on `127.0.0.1:$MSP_VM_SSH_PORT` (2222).
4. The harness installs `Xvfb` + Electron's runtime libs (gtk3, nss, alsa, gbm…),
   copies the build in, starts it with
   `xvfb-run -a <AppImage> --appimage-extract-and-run --no-sandbox --disable-gpu --remote-debugging-port=9222`
   and waits for `http://127.0.0.1:9222/json` to answer.
5. Logs land in `~/.cache/msp-test-vm/logs/<distro>-app.log` and `-serial.log`.

Environment knobs: `MSP_VM_CACHE`, `MSP_VM_SSH_PORT`, `MSP_VM_CDP_PORT`,
`MSP_VM_MEM` (4096), `MSP_VM_CPUS` (4), `MSP_VM_BOOT_TIMEOUT` (240).

## Notes

- KVM is used when `/dev/kvm` is readable; otherwise QEMU falls back to TCG (slow).
- `--appimage-extract-and-run` avoids needing FUSE2 (libfuse2) inside the VM.
- `--no-sandbox` avoids userns/AppArmor sandbox restrictions on Ubuntu 24.04.
- This is a headless smoke (does the app start + render). For a full desktop
  session (Wayland/GNOME/KDE), install a desktop spin ISO in QEMU manually.
