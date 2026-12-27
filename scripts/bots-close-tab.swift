// A short-lived child of the focused Bots request. Register just one chord.
// No event tap, input monitoring, Accessibility access or synthetic keystrokes.
import AppKit
import Carbon.HIToolbox

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let workspace = NSWorkspace.shared
let browsers = ["com.google.Chrome", "com.google.chrome.for.testing"]
func chromeIsActive() -> Bool {
    browsers.contains(workspace.frontmostApplication?.bundleIdentifier ?? "")
}

var hotKey: EventHotKeyRef?
var held = false
func finish() -> Never {
    if let hotKey { UnregisterEventHotKey(hotKey) }
    exit(0)
}

func emit(_ event: String) {
    FileHandle.standardOutput.write(Data((event + "\n").utf8))
}

// Release immediately on application switch or parent death, even if the
// browser never gets to deliver its blur event.
workspace.notificationCenter.addObserver(
    forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
) { _ in
    if !chromeIsActive() { finish() }
}
FileHandle.standardInput.readabilityHandler = { pipe in
    if pipe.availableData.isEmpty { DispatchQueue.main.async { finish() } }
}

let target = GetApplicationEventTarget()
var events = [kEventHotKeyPressed, kEventHotKeyReleased].map {
    EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32($0))
}
let result = InstallEventHandler(target, { _, event, _ in
    if !chromeIsActive() { finish() }
    let pressed = GetEventKind(event) == kEventHotKeyPressed
    if pressed && !held { emit("close") }
    held = pressed
    return noErr
}, events.count, &events, nil, nil)
guard result == noErr, chromeIsActive() else { finish() }

let identifier = EventHotKeyID(signature: 0x4D575342, id: 1)
// The previous tab's disconnect can arrive just after this tab gains focus.
for _ in 0..<5 {
    if RegisterEventHotKey(UInt32(kVK_ANSI_W), UInt32(cmdKey), identifier, target, 0, &hotKey) == noErr {
        emit("ready")
        app.run()
        break
    }
    Thread.sleep(forTimeInterval: 0.025)
}
finish()
