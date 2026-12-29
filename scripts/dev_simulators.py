"""Open an existing pair of local simulators, without rebuilding or resetting either app."""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import time


def output(*args):
    return subprocess.check_output(args, text=True, timeout=15).strip()


def wait_for_memory():
    for _ in range(15):
        if output("sysctl", "-n", "kern.memorystatus_vm_pressure_level") == "1":
            return
        time.sleep(2)
    raise SystemExit("Memory pressure stayed elevated. Finish heavy builds or stop idle services and retry.")


def iphone():
    devices = json.loads(output("xcrun", "simctl", "list", "devices", "available", "--json"))["devices"]
    available = [d for group in devices.values() for d in group]
    phones = [d for d in available if ".iPhone-" in d["deviceTypeIdentifier"]]
    requested = os.getenv("IOS_UDID")
    running = [d for d in available if d["state"] != "Shutdown"]
    if running and (len(running) > 1 or running[0] not in phones or
                    (requested and requested != running[0]["udid"])):
        raise SystemExit("Another Apple simulator is running. Leave just the desired iPhone open and retry.")
    if running:
        return running[0]
    if requested:
        phones = [d for d in phones if d["udid"] == requested]
    if not phones:
        raise SystemExit("No matching iPhone. Choose an available iPhone with IOS_UDID.")
    # Prefer a development client that can load this checkout from Metro.
    for device in phones:
        bundles = Path(device["dataPath"]) / "Containers/Bundle/Application"
        if any(bundles.glob("*/IllamHelp.app/IllamHelp.debug.dylib")):
            return device
    return phones[0]


def emulators(adb):
    return re.findall(r"^(emulator-[0-9]+)\s+(\S+)", output(adb, "devices"), re.MULTILINE)


def boot_android(adb, emulator):
    names = output(emulator, "-list-avds").splitlines()
    requested = os.getenv("ANDROID_AVD")
    if requested and requested not in names:
        raise SystemExit("ANDROID_AVD must name an existing Android virtual device.")
    child = None
    if not emulators(adb):
        if not requested and len(names) != 1:
            raise SystemExit("Choose an installed emulator with ANDROID_AVD.")
        requested = requested or names[0]
        wait_for_memory()
        print(f"Starting {requested} read-only. Android session changes are temporary.", flush=True)
        child = subprocess.Popen(
            [emulator, "-avd", requested, "-cores", "2", "-memory", "2048", "-gpu", "host",
             "-read-only", "-no-snapshot", "-no-boot-anim"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    deadline = time.monotonic() + 150
    while time.monotonic() < deadline:
        if child and child.poll() is not None:
            raise SystemExit("Android emulator exited. Check the AVD in Android Studio.")
        devices = emulators(adb)
        if len(devices) > 1:
            raise SystemExit("Leave just the desired Android emulator running and retry.")
        if devices and devices[0][1] == "device":
            serial = devices[0][0]
            if output(adb, "-s", serial, "shell", "getprop", "sys.boot_completed") == "1":
                if requested and requested not in output(adb, "-s", serial, "emu", "avd", "name").splitlines():
                    raise SystemExit("The running Android emulator differs from ANDROID_AVD.")
                return
        time.sleep(2)
    raise SystemExit("Android boot timed out. Check the emulator window and retry.")


def check_metro(live):
    if not os.access("mobile/node_modules/.bin/expo", os.X_OK):
        raise SystemExit("The existing Expo installation is missing. Check the workspace setup.")
    with socket.socket() as probe:
        # Match Node's bind behaviour while the previous session is in TIME_WAIT.
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("127.0.0.1", 8081))
        except OSError:
            raise SystemExit("Port 8081 is busy. Use make dev-simulators to reuse an existing Metro.")
    if live:
        try:
            health = json.loads(output("curl", "-q", "--noproxy", "*", "-fs", "--max-time", "5",
                                       "http://127.0.0.1:4000/api/health"))
        except (subprocess.SubprocessError, ValueError):
            health = None
        if (not isinstance(health, dict) or health.get("service") != "illamhelp-api"
                or health.get("status") != "ok" or health.get("dependencyStatus") != "UP"):
            raise SystemExit("Local API unavailable. Start make backend-lite in another terminal, then retry after make health passes.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--ui", action="store_true")
    mode.add_argument("--live", action="store_true")
    args = parser.parse_args()
    if sys.platform != "darwin":
        raise SystemExit("Both simulators require macOS and Xcode.")
    if args.ui or args.live:
        check_metro(args.live)
    sdk = Path(os.getenv("ANDROID_HOME") or os.getenv("ANDROID_SDK_ROOT") or Path.home() / "Library/Android/sdk")
    adb = shutil.which("adb") or sdk / "platform-tools/adb"
    emulator = shutil.which("emulator") or sdk / "emulator/emulator"
    device = iphone()
    boot_android(adb, emulator)
    udid = device["udid"]
    print(f"Opening {device['name']}…", flush=True)
    if device["state"] == "Shutdown":
        wait_for_memory()
        output("xcrun", "simctl", "boot", udid)
    xcode = Path(output("xcode-select", "-p")).parent
    if (xcode / "Applications/DeviceHub.app").exists():
        output("open", f"devices://device/open?id={udid}")
    else:
        output("open", "-a", "Simulator", "--args", "-CurrentDeviceUDID", udid)
    subprocess.run(["xcrun", "simctl", "bootstatus", udid], check=True, timeout=150,
                   stdout=subprocess.DEVNULL)
    subprocess.run(["xcrun", "swift", "scripts/simulator_windows.swift", device["name"]],
                   check=True, timeout=60)
    if args.ui or args.live:
        wait_for_memory()


if __name__ == "__main__":
    try:
        main()
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        sys.exit(f"Simulator startup stopped. {error}")
