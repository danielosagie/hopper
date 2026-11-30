import AppKit
import ApplicationServices
import ScreenCaptureKit

typealias Row = [String: Any]
struct Refusal: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success ? value : nil
}

func elementAttribute(_ element: AXUIElement, _ key: String) -> AXUIElement? {
    guard let value = attribute(element, key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func settable(_ element: AXUIElement, _ key: String) -> Bool {
    var result = DarwinBoolean(false)
    return AXUIElementIsAttributeSettable(element, key as CFString, &result) == .success && result.boolValue
}

func rect(_ element: AXUIElement) -> CGRect? {
    guard let position = attribute(element, "AXPosition"), CFGetTypeID(position) == AXValueGetTypeID(),
          let size = attribute(element, "AXSize"), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    var dimensions = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &point),
          AXValueGetValue(size as! AXValue, .cgSize, &dimensions),
          dimensions.width > 0, dimensions.height > 0 else { return nil }
    return CGRect(origin: point, size: dimensions).integral
}

func bounds(_ frame: CGRect) -> Row {
    ["x": Int(frame.minX), "y": Int(frame.minY), "width": Int(frame.width), "height": Int(frame.height)]
}

func supported(_ element: AXUIElement) -> [String] {
    var list: CFArray?
    _ = AXUIElementCopyActionNames(element, &list)
    return list as? [String] ?? []
}

func scalar(_ element: AXUIElement, _ key: String) -> Any? {
    let value = attribute(element, key)
    if let number = value as? NSNumber { return number }
    if let string = value as? String { return String(string.prefix(8192)) }
    return nil
}

func write(_ element: AXUIElement, _ key: String, _ value: CFTypeRef) throws {
    guard settable(element, key), AXUIElementSetAttributeValue(element, key as CFString, value) == .success else {
        throw Refusal("The AX attribute could not be set.")
    }
}

final class Helper {
    private let child: Process
    private let pid: pid_t
    private let app: AXUIElement
    private let name: String
    private var observer: AXObserver?
    private var window: AXUIElement?
    private var serial = 0
    private var revision = 0
    private var invalidated = true
    private var elements: [String: AXUIElement] = [:]
    private var tree: [Row] = []
    private var listened: [AXUIElement] = []
    private var eventAt: TimeInterval?
    private var eventTimes: [Double] = []

    init(_ name: String) throws {
        guard AXIsProcessTrusted() else { throw Refusal("Grant Accessibility access to the Hopper AX helper.") }
        let apps = ["textedit": "TextEdit", "calculator": "Calculator"]
        guard let executable = apps[name] else { throw Refusal("Choose TextEdit or Calculator.") }
        self.name = name
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/System/Applications/\(executable).app/Contents/MacOS/\(executable)")
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
        child = process
        pid = process.processIdentifier
        app = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetMessagingTimeout(app, 0.5)
        var created: AXObserver?
        let result = AXObserverCreate(pid, { _, _, _, context in
            guard let context else { return }
            Unmanaged<Helper>.fromOpaque(context).takeUnretainedValue().invalidate()
        }, &created)
        guard result == .success, let created else {
            child.terminate()
            throw Refusal("AXObserver could not subscribe to the launched app.")
        }
        observer = created
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(created), kCFRunLoopDefaultMode)
        register(app, ["AXFocusedWindowChanged", "AXFocusedUIElementChanged", "AXWindowCreated"])
    }

    func close() {
        if child.isRunning { child.terminate() }
    }

    func invalidate() {
        invalidated = true
        if eventAt == nil { eventAt = ProcessInfo.processInfo.systemUptime }
    }

    private func register(_ element: AXUIElement, _ events: [String]) {
        guard let observer else { return }
        for event in events {
            AXObserverAddNotification(observer, element, event as CFString, Unmanaged.passUnretained(self).toOpaque())
        }
    }

    private var token: String { "\(pid):\(serial)" }

    private func owned(_ element: AXUIElement) -> Bool {
        var owner: pid_t = 0
        return child.isRunning && AXUIElementGetPid(element, &owner) == .success && owner == pid
    }

    private func branch(_ element: AXUIElement, _ depth: Int) -> Row? {
        guard owned(element), depth < 21, elements.count < 360 else { return nil }
        let handle = String(CFHash(element))
        guard elements[handle] == nil else { return nil }
        elements[handle] = element
        let role = scalar(element, "AXRole") as? String ?? "AXUnknown"
        let subrole = scalar(element, "AXSubrole") as? String ?? ""
        var row: Row = ["token": handle, "role": role, "subrole": subrole, "actions": supported(element)]
        for (key, attr) in [
            "title": "AXTitle", "description": "AXDescription", "identifier": "AXIdentifier",
            "focused": "AXFocused", "selected": "AXSelected", "expanded": "AXExpanded",
            "enabled": "AXEnabled", "hidden": "AXHidden"
        ] { row[key] = scalar(element, attr) }
        if subrole != "AXSecureTextField" { row["value"] = scalar(element, "AXValue") }
        if let frame = rect(element) { row["bounds"] = bounds(frame) }
        row["settableValue"] = settable(element, "AXValue")
        row["settableSelected"] = settable(element, "AXSelected")
        row["settableExpanded"] = settable(element, "AXExpanded")
        if row["settableValue"] as? Bool == true {
            register(element, ["AXValueChanged"])
            listened.append(element)
        }
        let children = attribute(element, "AXVisibleChildren") as? [AXUIElement] ??
            attribute(element, "AXChildren") as? [AXUIElement] ?? []
        row["children"] = children.prefix(360).compactMap { branch($0, depth + 1) }
        return row
    }

    private func refresh(tree requested: Bool = true) throws -> (AXUIElement, CGRect) {
        guard owned(app),
              let selected = elementAttribute(app, "AXFocusedWindow") ?? elementAttribute(app, "AXMainWindow"),
              owned(selected), let frame = rect(selected), scalar(selected, "AXMinimized") as? Bool != true else {
            throw Refusal("The launched app has no visible owned AX window.")
        }
        if window.map({ !CFEqual($0, selected) }) ?? true {
            window = selected
            serial += 1
            invalidate()
            register(selected, ["AXUIElementDestroyed", "AXLayoutChanged", "AXResized", "AXMoved"])
        }
        if invalidated && requested {
            if let observer {
                for element in listened { AXObserverRemoveNotification(observer, element, "AXValueChanged" as CFString) }
            }
            listened.removeAll(keepingCapacity: true)
            elements.removeAll(keepingCapacity: true)
            tree = [branch(selected, 0)].compactMap { $0 }
            revision += 1
            if let eventAt {
                eventTimes.append((ProcessInfo.processInfo.systemUptime - eventAt) * 1000)
                if eventTimes.count > 1200 { eventTimes.removeFirst() }
            }
            invalidated = false
            eventAt = nil
        }
        return (selected, frame)
    }

    private func perform(_ element: AXUIElement, _ action: String) throws {
        guard supported(element).contains(action), AXUIElementPerformAction(element, action as CFString) == .success else {
            throw Refusal("The AX action is unavailable.")
        }
    }

    private func pointer(_ frame: CGRect, _ at: Row) throws {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let x = at["x"] as? Int, let y = at["y"] as? Int,
              frame.contains(CGPoint(x: x, y: y)) else { throw Refusal("Choose a point inside the foreground Hopper window.") }
        let point = CGPoint(x: x, y: y)
        for kind in [CGEventType.leftMouseDown, CGEventType.leftMouseUp] {
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
                  let event = CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: point, mouseButton: .left) else {
                throw Refusal("Window focus changed before input.")
            }
            event.postToPid(pid)
        }
    }

    private func key(_ request: Row, _ op: String) throws {
        let keys: [String: CGKeyCode] = [
            "a": 0, "s": 1, "tab": 48, "enter": 36, "return": 36, "escape": 53,
            "backspace": 51, "delete": 117, "home": 115, "end": 119,
            "left": 123, "right": 124, "down": 125, "up": 126
        ]
        let name = (request["key"] as? String ?? "").lowercased()
        let modified = name.hasPrefix("cmd+") || name.hasPrefix("ctrl+")
        let keyName = modified ? String(name.split(separator: "+").last ?? "") : name
        let text = Array((request["value"] as? String ?? "").utf16)
        guard op == "type" ? !text.isEmpty && text.count <= 2048 : keys[keyName] != nil else {
            throw Refusal("Provide an editor key or plain text.")
        }
        for pressed in [true, false] {
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
                  let event = CGEvent(keyboardEventSource: nil, virtualKey: keys[keyName] ?? 0, keyDown: pressed) else {
                throw Refusal("Focus the Hopper window before using input.")
            }
            if modified { event.flags = .maskCommand }
            if op == "type" && pressed {
                text.withUnsafeBufferPointer { event.keyboardSetUnicodeString(stringLength: $0.count, unicodeString: $0.baseAddress) }
            }
            event.postToPid(pid)
        }
    }

    private func act(_ request: Row) throws -> Row {
        let needsTree = request["token"] != nil || request["expect"] != nil
        let (_, frame) = try refresh(tree: needsTree)
        guard request["window"] as? String == token else { throw Refusal("Refresh the desktop view.") }
        let op = request["op"] as? String ?? ""
        let original = token
        let expectation = request["expect"] as? Row
        let requested = (request["token"] as? String).flatMap { elements[$0] }
        let expected = (expectation?["token"] as? String).flatMap { elements[$0] }
        if request["token"] != nil && (requested.map { owned($0) } != true) {
            throw Refusal("This control is no longer visible.")
        }
        if expectation != nil && (expected.map { owned($0) } != true) {
            throw Refusal("The expected control is unavailable.")
        }
        let textTarget = (op == "press" || op == "type") ? elementAttribute(app, "AXFocusedUIElement") : nil
        if op == "type" {
            guard let textTarget, owned(textTarget),
                  ["AXTextArea", "AXTextField"].contains(scalar(textTarget, "AXRole") as? String ?? ""),
                  scalar(textTarget, "AXSubrole") as? String != "AXSecureTextField" else {
                throw Refusal("Focus an editable control inside the Hopper window.")
            }
        }
        let element = expected ?? requested ?? textTarget.flatMap { owned($0) ? $0 : nil }
        let before = element.flatMap { scalar($0, "AXValue") } as? NSObject
        var method = "ax-action"
        if let requested {
            if scalar(requested, "AXEnabled") as? Bool == false ||
                scalar(requested, "AXSubrole") as? String == "AXSecureTextField" { throw Refusal("This control is unavailable.") }
            let actions = supported(requested)
            switch op {
            case "click" where actions.contains("AXPress"): try perform(requested, "AXPress")
            case "click" where actions.contains("AXConfirm"): try perform(requested, "AXConfirm")
            case "click":
                guard let box = rect(requested) else { throw Refusal("This control has no clickable bounds.") }
                try pointer(frame, ["x": Int(box.midX), "y": Int(box.midY)])
                method = "input-pointer"
            case "fill", "set":
                guard let value = request["value"] as? NSObject else { throw Refusal("Provide an AX value.") }
                try write(requested, "AXValue", value)
                method = "ax-value"
            case "choose": try write(requested, "AXSelected", kCFBooleanTrue)
            case "expand": try write(requested, "AXExpanded", kCFBooleanTrue)
            case "collapse": try write(requested, "AXExpanded", kCFBooleanFalse)
            case "check":
                let prior = scalar(requested, "AXValue") as? NSNumber
                let desired = request["value"] as? Bool ?? (prior?.boolValue != true)
                if prior?.boolValue != desired {
                    if actions.contains("AXPress") { try perform(requested, "AXPress") }
                    else { try write(requested, "AXValue", NSNumber(value: desired)) }
                }
            case "scroll": try perform(requested, (request["dy"] as? Double ?? 1) > 0 ? "AXScrollDown" : "AXScrollUp")
            default: throw Refusal("This AX control does not expose that action.")
            }
        } else if op == "click", let at = request["at"] as? Row {
            try pointer(frame, at)
            method = "input-pointer"
        } else if op == "press" || op == "type" {
            try key(request, op)
            method = "input-key"
        } else {
            throw Refusal("Choose a numbered AX control.")
        }
        invalidate()
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.035))
        _ = try? refresh(tree: needsTree)
        let after = element.flatMap { scalar($0, "AXValue") } as? NSObject
        let changed = before != after
        let verification: Bool
        if let expectation, let expected {
            if let value = expectation["value"] as? NSObject {
                verification = (scalar(expected, "AXValue") as? NSObject) == value && changed
            } else if let state = expectation["state"] as? String {
                let keys = ["focused": "AXFocused", "selected": "AXSelected", "expanded": "AXExpanded", "checked": "AXValue"]
                verification = keys[state].map { scalar(expected, $0) as? Bool == true } ?? false
            } else if let text = expectation["text"] as? String {
                verification = changed && ((scalar(expected, "AXValue") as? String)?.contains(text) ?? false)
            } else { verification = false }
        } else {
            switch op {
            case "fill", "set": verification = after != nil && after == (request["value"] as? NSObject)
            case "choose": verification = requested.map { scalar($0, "AXSelected") as? Bool == true } ?? false
            case "expand", "collapse": verification = requested.map { scalar($0, "AXExpanded") as? Bool == (op == "expand") } ?? false
            case "check": verification = (request["value"] as? Bool).map { (after as? NSNumber)?.boolValue == $0 } ?? changed
            default: verification = changed || token != original
            }
        }
        return ["dispatched": true, "verified": verification, "method": method, "fallback": method.hasPrefix("input-"),
                "proof": after as Any? ?? NSNull(), "window": token, "revision": revision]
    }

    @available(macOS 14.0, *)
    private func capture(_ request: Row, frame: CGRect, title: String, windowToken: String) async throws -> Row {
        guard CGPreflightScreenCaptureAccess() else { throw Refusal("Grant Screen Recording access to the Hopper AX helper.") }
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let windows = content.windows.filter {
            $0.owningApplication?.processID == pid &&
            abs($0.frame.minX - frame.minX) < 2 && abs($0.frame.minY - frame.minY) < 2 &&
            abs($0.frame.width - frame.width) < 4 && (title.isEmpty || $0.title == nil || $0.title == title)
        }
        guard windows.count == 1, let ownedWindow = windows.first else { throw Refusal("The owned window could not be matched for capture.") }
        let region = request["region"] as? Row ?? bounds(frame)
        guard let x = region["x"] as? Int, let y = region["y"] as? Int,
              let width = region["width"] as? Int, let height = region["height"] as? Int,
              width > 0, height > 0, frame.contains(CGRect(x: x, y: y, width: width, height: height)) else {
            throw Refusal("Choose a region inside the Hopper window.")
        }
        let filter = SCContentFilter(desktopIndependentWindow: ownedWindow)
        let config = SCStreamConfiguration()
        config.width = Int(frame.width)
        config.height = Int(frame.height)
        config.showsCursor = false
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        guard windowToken == token,
              let cropped = image.cropping(to: CGRect(x: x - Int(frame.minX), y: y - Int(frame.minY), width: width, height: height)),
              let png = NSBitmapImageRep(cgImage: cropped).representation(using: .png, properties: [:]) else {
            throw Refusal("The window changed during capture.")
        }
        return ["window": token, "x": x, "y": y, "width": width, "height": height, "image": png.base64EncodedString(), "mimeType": "image/png"]
    }

    func call(_ request: Row) async throws -> Row {
        switch request["method"] as? String {
        case "observe":
            let (selected, frame) = try refresh()
            return ["app": name, "window": token, "title": scalar(selected, "AXTitle") ?? "", "bounds": bounds(frame),
                    "revision": revision, "tree": tree]
        case "act": return try act(request)
        case "metrics": return ["eventToViewMs": eventTimes]
        case "screenshot":
            let (selected, frame) = try refresh(tree: false)
            if let requested = request["window"] as? String, requested != token { throw Refusal("Refresh the desktop view.") }
            if #available(macOS 14.0, *) {
                return try await capture(request, frame: frame, title: scalar(selected, "AXTitle") as? String ?? "", windowToken: token)
            }
            throw Refusal("Window capture requires macOS 14.")
        default: throw Refusal("Unknown desktop method.")
        }
    }
}

do {
    let helper = try Helper(CommandLine.arguments.dropFirst().first ?? "textedit")
    DispatchQueue.global().async {
        while let line = readLine() {
            guard let data = line.data(using: .utf8),
                  let request = (try? JSONSerialization.jsonObject(with: data)) as? Row else { continue }
            let done = DispatchSemaphore(value: 0)
            Task { @MainActor in
                var response: Row
                do { response = try await helper.call(request) }
                catch { response = ["error": error.localizedDescription] }
                response["requestId"] = request["requestId"]
                if let output = try? JSONSerialization.data(withJSONObject: response),
                   let line = String(data: output, encoding: .utf8) { print(line); fflush(stdout) }
                done.signal()
            }
            done.wait()
        }
        DispatchQueue.main.async { helper.close(); exit(0) }
    }
    RunLoop.main.run()
} catch {
    FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
    exit(1)
}
