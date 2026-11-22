// Read-only port power probe. Outputs a single JSON value for the monitor source.
import Foundation
import IOKit

func properties(_ entry: io_registry_entry_t) -> [String: Any] {
    var result: Unmanaged<CFMutableDictionary>?
    guard IORegistryEntryCreateCFProperties(entry, &result, kCFAllocatorDefault, 0) == KERN_SUCCESS,
          let value = result?.takeRetainedValue() else { return [:] }
    return value as NSDictionary as? [String: Any] ?? [:]
}

func normalizedUUID(_ uuid: String) -> String {
    uuid.replacingOccurrences(of: "-", with: "").lowercased()
}

// A D-channel index is not a physical port number. Join through the HPM UUID.
func controllerUUID(_ service: io_registry_entry_t) -> String? {
    var current = service
    IOObjectRetain(current)
    defer { IOObjectRelease(current) }
    for _ in 0..<12 {
        var name = [CChar](repeating: 0, count: 128)
        if IOObjectGetClass(current, &name) == KERN_SUCCESS {
            let cls = String(cString: name)
            if cls == "AppleHPMDevice" || cls.hasPrefix("AppleHPMDeviceHAL") {
                return (properties(current)["UUID"] as? String).map(normalizedUUID)
            }
        }
        var parent: io_registry_entry_t = 0
        guard IORegistryEntryGetParentEntry(current, kIOServicePlane, &parent) == KERN_SUCCESS else { return nil }
        IOObjectRelease(current)
        current = parent
    }
    return nil
}

func hasDevice(_ port: io_registry_entry_t, model: String) -> Bool {
    var iterator: io_iterator_t = 0
    guard IORegistryEntryCreateIterator(port, kIOServicePlane, IOOptionBits(kIORegistryIterateRecursively), &iterator) == KERN_SUCCESS else { return false }
    defer { IOObjectRelease(iterator) }
    while case let child = IOIteratorNext(iterator), child != 0 {
        let found = properties(child)["Device Model Name"] as? String == model
        IOObjectRelease(child)
        if found { return true }
    }
    return false
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

guard CommandLine.arguments.count == 2, !CommandLine.arguments[1].isEmpty else {
    fail("Usage: monitor-port-power 'Device Name'")
}
let model = CommandLine.arguments[1]
var iterator: io_iterator_t = 0
guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("IOAccessoryManager"), &iterator) == KERN_SUCCESS else {
    fail("USB-C port roster unavailable")
}
var matches: [(port: Int, uuid: String)] = []
while case let service = IOIteratorNext(iterator), service != 0 {
    let props = properties(service)
    if props["PortTypeDescription"] as? String == "USB-C", hasDevice(service, model: model),
       let uuid = controllerUUID(service), let port = props["PortNumber"] as? Int {
        matches.append((port, uuid))
    }
    IOObjectRelease(service)
}
IOObjectRelease(iterator)
guard matches.count == 1 else { fail("Expected one attached enclosure named '\(model)', found \(matches.count); refusing ambiguous attribution") }
let match = matches[0]
let smc = SMCPowerReader()
guard let reading = smc.readPortPowerChannels().first(where: { normalizedUUID($0.uuid) == match.uuid }),
      reading.present, reading.volts > 0, reading.amps >= 0, reading.watts.isFinite else {
    fail("The enclosure's USB-C port has no valid voltage/current telemetry")
}
let output: [String: Any] = [
    "watts": reading.watts, "volts": reading.volts, "amps": reading.amps,
    "port": match.port, "channel": reading.channel, "device": model,
    "scope": "USB-C port output: SSD plus enclosure", "collectedAt": ISO8601DateFormatter().string(from: Date())
]
do {
    let data = try JSONSerialization.data(withJSONObject: output, options: [.sortedKeys])
    print(String(decoding: data, as: UTF8.self))
} catch { fail("Cannot encode sensor output") }
