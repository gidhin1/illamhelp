// Check window geometry only. No screenshots, keystrokes or Accessibility permissions.
import AppKit
import CoreGraphics

func visiblePair() -> Bool {
    guard let session = CGSessionCopyCurrentDictionary() as NSDictionary?,
          session["CGSSessionScreenIsLocked"] as? Bool != true,
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                   kCGNullWindowID) as? [[String: Any]] else { return false }
    var above: [CGRect] = []
    var android = false
    var iphone = false
    for window in windows {
        guard let bounds = window[kCGWindowBounds as String] as? NSDictionary,
              let frame = CGRect(dictionaryRepresentation: bounds),
              let owner = window[kCGWindowOwnerName as String] as? String,
              window[kCGWindowLayer as String] as? Int == 0,
              window[kCGWindowAlpha as String] as? Double != 0, !frame.isEmpty else { continue }
        defer { above.append(frame) }
        guard frame.width > 180, frame.height > 350, frame.height > frame.width,
              !above.contains(where: { $0.intersects(frame.insetBy(dx: 5, dy: 12)) }),
              NSScreen.screens.contains(where: { screen in
                  guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")]
                          as? CGDirectDisplayID else { return false }
                  return CGDisplayBounds(id).contains(frame)
              }) else { continue }
        if owner.hasPrefix("qemu-system-") { android = true }
        if owner == "Device Hub" || owner == "Simulator" {
            let title = window[kCGWindowName as String] as? String
            if title?.contains(CommandLine.arguments[1]) ?? true { iphone = true }
        }
    }
    return android && iphone
}

func raiseEmulator() {
    let candidates = NSWorkspace.shared.runningApplications.filter {
        $0.executableURL?.lastPathComponent.hasPrefix("qemu-system-") == true
    }
    guard candidates.count == 1, let emulator = candidates.first else { return }
    let sender = NSRunningApplication.current
    NSApplication.shared.setActivationPolicy(.accessory)
    NSApplication.shared.activate(ignoringOtherApps: true)
    RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    if #available(macOS 14, *) {
        NSApplication.shared.yieldActivation(to: emulator)
        emulator.activate(from: sender, options: [.activateAllWindows])
    } else {
        emulator.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
    }
}

for attempt in 0..<12 {
    if visiblePair() {
        print("Android and iPhone windows are visible.")
        exit(0)
    }
    if attempt == 1 {
        // Reuse a covered emulator without sending any input to the Mac.
        raiseEmulator()
    }
    Thread.sleep(forTimeInterval: 1)
}
print("Show both portrait device windows side by side, without overlap, then retry. Both devices were left running.")
exit(1)
