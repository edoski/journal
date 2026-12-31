import AppKit
import Carbon
import Foundation

/// Takes the keyboard without making Journal the front app, which macOS refuses a
/// background app that has just been opened; the app in use keeps its place.
final class KeyPanel: NSPanel {
    var onCancel: (() -> Void)?

    override var canBecomeKey: Bool { true }

    override func cancelOperation(_ sender: Any?) {
        onCancel?()
    }
}

final class ActionButton: NSButton {
    override var acceptsFirstResponder: Bool { true }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == UInt16(kVK_Escape) {
            window?.cancelOperation(nil)
            return
        }
        if event.keyCode == UInt16(kVK_Return) ||
            event.keyCode == UInt16(kVK_ANSI_KeypadEnter) {
            performClick(nil)
            return
        }
        super.keyDown(with: event)
    }
}

struct CommandResult {
    let status: Int32
    let output: String
}

/// The Flow timer app, asked over AppleScript. Only a command the owner gave opens a
/// closed Flow; reading never does.
enum Flow {
    enum State: String, Decodable {
        case pending, running, paused
    }

    struct Status: Decodable {
        let state: State
        let title: String
    }

    private static let bundleIdentifier = "design.yugen.Flow"

    /// What the timer is doing; a closed Flow has nothing started. Nil when Flow
    /// does not answer.
    static func status() -> Status? {
        guard running != nil else { return Status(state: .pending, title: "") }
        guard let json = tell("timerStatusJSON") else { return nil }
        return try? JSONDecoder().decode(Status.self, from: Data(json.utf8))
    }

    static func setTitle(_ title: String) {
        let escaped = title
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
        command("setTitle to \"\(escaped)\"")
    }

    /// A Flow still starting takes a command and then forgets it, so a closed one is
    /// opened first and told once it has finished launching. Not for the main thread.
    static func command(_ command: String) {
        if running == nil { open() }
        let deadline = Date(timeIntervalSinceNow: 10)
        while running?.isFinishedLaunching != true, Date() < deadline {
            Thread.sleep(forTimeInterval: 0.02)
        }
        tell(command)
    }

    private static var running: NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: bundleIdentifier).first
    }

    private static func open() {
        guard let url = NSWorkspace.shared.urlForApplication(
            withBundleIdentifier: bundleIdentifier
        ) else { return }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = false
        let opened = DispatchSemaphore(value: 0)
        NSWorkspace.shared.openApplication(at: url, configuration: configuration) { _, _ in
            opened.signal()
        }
        _ = opened.wait(timeout: .now() + 10)
    }

    @discardableResult
    private static func tell(_ command: String) -> String? {
        var error: NSDictionary?
        let result = NSAppleScript(source: """
            with timeout of 10 seconds
                tell application "Flow" to \(command)
            end timeout
            """)?.executeAndReturnError(&error)
        return error == nil ? result?.stringValue : nil
    }
}

struct UndoPreview: Decodable {
    let title: String
    let startedAt: String?
    let durationMinutes: Double
    let status: String

    func summary(associatedBreakCount: Int) -> String {
        let duration = durationMinutes.rounded() == durationMinutes
            ? String(Int(durationMinutes))
            : String(durationMinutes)
        let displayStatus = status == "in-progress" ? "In progress" : "Completed"
        var lines = [
            "Title:     \(title.isEmpty ? "(no title)" : title)",
            "Started:   \(startedAt ?? "Unknown")",
            "Duration:  \(duration) min (planned)",
            "Status:    \(displayStatus)",
        ]
        if associatedBreakCount > 0 {
            let noun = associatedBreakCount == 1 ? "break" : "breaks"
            lines.append("Also deletes: \(associatedBreakCount) associated \(noun)")
        }
        return lines.joined(separator: "\n")
    }
}

struct UndoPreviewEnvelope: Decodable {
    let session: UndoPreview?
    let associatedBreakCount: Int
}

enum JournalUndoError: LocalizedError {
    case command(String)
    case invalidResponse

    var errorDescription: String? {
        switch self {
        case let .command(output):
            return output
        case .invalidResponse:
            return "jundo returned an invalid preview."
        }
    }
}

final class JournalUndoRunner {
    private let queue = DispatchQueue(label: "com.edo.journal.undo")

    func preview(
        completion: @escaping (Result<UndoPreviewEnvelope, JournalUndoError>) -> Void
    ) {
        queue.async { [self] in
            let result = execute(arguments: ["--json"])
            let preview: Result<UndoPreviewEnvelope, JournalUndoError>
            if result.status != 0 {
                preview = .failure(.command(result.output))
            } else {
                let decoder = JSONDecoder()
                decoder.keyDecodingStrategy = .convertFromSnakeCase
                guard let data = result.output.data(using: .utf8),
                      let envelope = try? decoder.decode(
                          UndoPreviewEnvelope.self,
                          from: data
                      ) else {
                    DispatchQueue.main.async {
                        completion(.failure(.invalidResponse))
                    }
                    return
                }
                preview = .success(envelope)
            }
            DispatchQueue.main.async {
                completion(preview)
            }
        }
    }

    func confirm(completion: @escaping (CommandResult) -> Void) {
        queue.async { [self] in
            let result = execute(arguments: ["--confirm"])
            DispatchQueue.main.async {
                completion(result)
            }
        }
    }

    private func execute(arguments: [String]) -> CommandResult {
        BundledPython.runCaptured(
            arguments: ["session", "undo"] + arguments,
            startErrorPrefix: "Could not start jundo",
            unreadableOutput: "jundo returned unreadable output."
        )
    }
}

enum BundledPython {
    private static func process(module: String = "sync.run", arguments: [String]) throws -> Process {
        guard let resources = Bundle.main.resourceURL else {
            throw CocoaError(.fileNoSuchFile)
        }

        let pythonHome = resources.appendingPathComponent("Python")
        let process = Process()
        process.currentDirectoryURL = resources.appendingPathComponent("JournalSync")
        process.executableURL = pythonHome.appendingPathComponent("bin/python3")
        process.arguments = ["-m", module] + arguments

        var environment = ProcessInfo.processInfo.environment
        environment["PYTHONHOME"] = pythonHome.path
        environment["PYTHONPATH"] = resources
            .appendingPathComponent("JournalSync")
            .path
        environment["PYTHONNOUSERSITE"] = "1"
        environment["PYTHONDONTWRITEBYTECODE"] = "1"
        process.environment = environment
        return process
    }

    static func runCaptured(
        arguments: [String],
        startErrorPrefix: String,
        unreadableOutput: String
    ) -> CommandResult {
        let output = Pipe()
        do {
            let process = try process(arguments: arguments)
            process.standardOutput = output
            process.standardError = output
            try process.run()
            let data = output.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            return CommandResult(
                status: process.terminationStatus,
                output: String(data: data, encoding: .utf8) ?? unreadableOutput
            )
        } catch {
            return CommandResult(
                status: 1,
                output: "\(startErrorPrefix):\n\(error.localizedDescription)"
            )
        }
    }

    static func runAttached(module: String = "sync.run", arguments: [String]) -> Int32 {
        do {
            let process = try process(module: module, arguments: arguments)
            try process.run()
            // Process starts the child in its own process group, so reading
            // the terminal (`--finance connect` asks for a pasted address)
            // would stop it with SIGTTIN. Hand it the terminal while it runs.
            let ownsTerminal = isatty(STDIN_FILENO) == 1
                && tcgetpgrp(STDIN_FILENO) == getpgrp()
            if ownsTerminal {
                signal(SIGTTOU, SIG_IGN)
                tcsetpgrp(STDIN_FILENO, process.processIdentifier)
                kill(process.processIdentifier, SIGCONT)
            }
            process.waitUntilExit()
            if ownsTerminal {
                tcsetpgrp(STDIN_FILENO, getpgrp())
            }
            return process.terminationStatus
        } catch {
            FileHandle.standardError.write(
                Data("Could not start Journal command: \(error.localizedDescription)\n".utf8)
            )
            return 1
        }
    }
}

/// Runs a command again as a process macOS holds responsible for itself. Started
/// from a terminal, a command is the terminal's, and so would be the Automation
/// permission `--finance` needs to read Google Chrome's tabs for a bank login;
/// this way it is Journal's, the same one the launchd fetch uses.
enum SelfResponsible {
    private static let marker = "JOURNAL_SELF_RESPONSIBLE"
    private static let defaultHandle = UnsafeMutableRawPointer(bitPattern: -2) // RTLD_DEFAULT
    private static let signalMask: Int32 = 0x7f
    private static let signalExitBase: Int32 = 128
    private typealias SetDisclaim = @convention(c) (
        UnsafeMutablePointer<posix_spawnattr_t?>, Int32
    ) -> Int32

    /// The exit status of the command run that way, or nil when this process
    /// already is that run (or one cannot be started): run the command here.
    static func run() -> Int32? {
        let environment = ProcessInfo.processInfo.environment
        guard environment[marker] == nil,
              let executable = Bundle.main.executablePath,
              let symbol = dlsym(defaultHandle, "responsibility_spawnattrs_setdisclaim")
        else { return nil }
        let disclaim = unsafeBitCast(symbol, to: SetDisclaim.self)
        var attributes: posix_spawnattr_t?
        posix_spawnattr_init(&attributes)
        defer { posix_spawnattr_destroy(&attributes) }
        guard disclaim(&attributes, 1) == 0 else { return nil }

        let argv = cStrings(CommandLine.arguments)
        let envp = cStrings(environment.map { "\($0.key)=\($0.value)" } + ["\(marker)=1"])
        defer { (argv + envp).forEach { free($0) } }
        var pid = pid_t()
        // Same process group: the child keeps the terminal.
        guard posix_spawn(&pid, executable, nil, &attributes, argv, envp) == 0 else {
            return nil
        }
        var status: Int32 = 0
        while waitpid(pid, &status, 0) == -1 {
            if errno != EINTR { return 1 }
        }
        let signal = status & signalMask
        return signal == 0 ? (status >> 8) & 0xff : signalExitBase + signal
    }

    private static func cStrings(_ values: [String]) -> [UnsafeMutablePointer<CChar>?] {
        values.map { strdup($0) } + [nil]
    }
}

/// The session window. It is the whole app: opening Journal shows it, and closing it
/// (Escape, a choice, or opening Journal again) quits once the choice has been carried out.
final class PromptController: NSObject, NSApplicationDelegate, NSTextFieldDelegate {
    private static let titleSize = NSSize(width: 504, height: 98)
    private static let undoSize = NSSize(width: 420, height: 210)

    private let panel = KeyPanel(
        contentRect: NSRect(origin: .zero, size: titleSize),
        styleMask: [.borderless, .nonactivatingPanel],
        backing: .buffered,
        defer: false
    )
    private let titleView = NSView(frame: NSRect(origin: .zero, size: titleSize))
    private let field = NSTextField(frame: NSRect(x: 14, y: 56, width: 476, height: 28))
    private let timerButton = ActionButton(frame: NSRect(x: 14, y: 12, width: 148, height: 30))
    private let skipButton = ActionButton(frame: NSRect(x: 178, y: 12, width: 148, height: 30))
    private let undoButton = ActionButton(frame: NSRect(x: 342, y: 12, width: 148, height: 30))
    private let undoView = NSView(frame: NSRect(origin: .zero, size: undoSize))
    private let undoTextView = NSTextView()
    private let undoScrollView = NSScrollView(frame: NSRect(x: 16, y: 60, width: 388, height: 134))
    private let cancelUndoButton = ActionButton(frame: NSRect(x: 78, y: 14, width: 126, height: 32))
    private let confirmUndoButton = ActionButton(frame: NSRect(x: 216, y: 14, width: 126, height: 32))
    private var flowState: Flow.State?
    private var isDeleting = false
    private var openAgain = false
    private let flowQueue = DispatchQueue(label: "com.edo.journal.flow")
    private let journalUndoRunner = JournalUndoRunner()

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildPanel()
        open()
    }

    func applicationShouldHandleReopen(
        _ sender: NSApplication,
        hasVisibleWindows flag: Bool
    ) -> Bool {
        if panel.isVisible {
            close()
        } else {
            openAgain = true
        }
        return false
    }

    private func open() {
        field.stringValue = ""
        timerButton.isEnabled = false
        skipButton.isEnabled = false
        panel.center()
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(field)
        readFlow()
    }

    private func buildMenu() {
        let mainMenu = NSMenu()
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(NSMenuItem(
            title: "Paste",
            action: #selector(NSText.paste(_:)),
            keyEquivalent: "v"
        ))
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)
        NSApplication.shared.mainMenu = mainMenu
    }

    private func buildPanel() {
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.level = .floating
        panel.hasShadow = true
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.contentView?.wantsLayer = true
        panel.contentView?.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
        panel.contentView?.layer?.cornerRadius = 10
        panel.contentView?.layer?.masksToBounds = true
        panel.onCancel = { [weak self] in
            self?.close()
        }

        field.placeholderString = "Session title"
        field.font = .systemFont(ofSize: 15)
        field.bezelStyle = .roundedBezel
        field.delegate = self
        field.target = self
        field.action = #selector(confirmTitle)
        titleView.addSubview(field)

        add(timerButton, "Pause / Resume", #selector(toggleTimer), to: titleView)
        add(skipButton, "Skip", #selector(skipSession), to: titleView)
        add(undoButton, "Undo…", #selector(showUndoPreview), to: titleView)

        field.nextKeyView = timerButton
        timerButton.nextKeyView = skipButton
        skipButton.nextKeyView = undoButton
        undoButton.nextKeyView = field

        undoTextView.isEditable = false
        undoTextView.isSelectable = true
        undoTextView.drawsBackground = false
        undoTextView.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        undoTextView.textContainerInset = NSSize(width: 8, height: 8)
        undoTextView.autoresizingMask = [.width]
        undoScrollView.documentView = undoTextView
        undoScrollView.hasVerticalScroller = true
        undoScrollView.drawsBackground = false
        undoScrollView.borderType = .noBorder
        undoView.addSubview(undoScrollView)

        add(cancelUndoButton, "Cancel", #selector(cancelUndo), to: undoView)
        add(confirmUndoButton, "Confirm", #selector(confirmUndo), to: undoView)

        cancelUndoButton.nextKeyView = confirmUndoButton
        confirmUndoButton.nextKeyView = cancelUndoButton

        panel.contentView?.addSubview(titleView)
        panel.contentView?.addSubview(undoView)
        undoView.isHidden = true
        panel.initialFirstResponder = field
    }

    private func add(_ button: NSButton, _ title: String, _ action: Selector, to view: NSView) {
        button.title = title
        button.bezelStyle = .rounded
        button.target = self
        button.action = action
        view.addSubview(button)
    }

    private func showUndoView() {
        panel.setContentSize(Self.undoSize)
        undoView.frame = NSRect(origin: .zero, size: Self.undoSize)
        titleView.isHidden = true
        undoView.isHidden = false
        panel.center()
    }

    private func readFlow() {
        flowQueue.async { [weak self] in
            guard let status = Flow.status() else { return }
            DispatchQueue.main.async {
                self?.show(status)
            }
        }
    }

    private func show(_ status: Flow.Status) {
        flowState = status.state
        if !status.title.isEmpty {
            field.placeholderString = status.title
        }
        switch status.state {
        case .pending: timerButton.title = "Start"
        case .running: timerButton.title = "Pause"
        case .paused: timerButton.title = "Resume"
        }
        timerButton.isEnabled = true
        skipButton.isEnabled = status.state != .pending
    }

    /// The window goes at once, and a choice runs to its end before Journal quits,
    /// or shows the window again when it was asked for meanwhile. A deletion under
    /// way keeps the window, so a failure is seen.
    private func close(then choice: (() -> Void)? = nil) {
        guard !isDeleting else { return }
        guard let choice else {
            NSApplication.shared.terminate(nil)
            return
        }
        panel.orderOut(nil)
        openAgain = false
        flowQueue.async { [self] in
            choice()
            DispatchQueue.main.async { [self] in
                if openAgain {
                    open()
                } else {
                    NSApplication.shared.terminate(nil)
                }
            }
        }
    }

    @objc private func confirmTitle() {
        let title = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else {
            close()
            return
        }
        close { Flow.setTitle(title) }
    }

    @objc private func toggleTimer() {
        guard let flowState else { return }
        close { Flow.command(flowState == .running ? "stop" : "start") }
    }

    @objc private func skipSession() {
        close { Flow.command("skip") }
    }

    @objc private func showUndoPreview() {
        undoTextView.string = "Loading…"
        confirmUndoButton.isEnabled = false
        showUndoView()
        panel.makeFirstResponder(cancelUndoButton)

        journalUndoRunner.preview { [weak self] result in
            guard let self else { return }
            switch result {
            case let .success(preview):
                guard let session = preview.session else {
                    self.undoTextView.string = "No focus session found to delete."
                    return
                }
                self.undoTextView.string = session.summary(
                    associatedBreakCount: preview.associatedBreakCount
                )
                self.confirmUndoButton.isEnabled = true
            case let .failure(error):
                self.undoTextView.string = error.localizedDescription
            }
            self.undoTextView.scrollToBeginningOfDocument(nil)
        }
    }

    @objc private func cancelUndo() {
        close()
    }

    @objc private func confirmUndo() {
        isDeleting = true
        cancelUndoButton.isEnabled = false
        confirmUndoButton.isEnabled = false
        undoTextView.string = "Undoing…"

        journalUndoRunner.confirm { [weak self] result in
            guard let self else { return }
            self.isDeleting = false
            if result.status == 0 {
                self.close()
            } else {
                self.undoTextView.string = result.output
                self.undoTextView.scrollToBeginningOfDocument(nil)
                self.cancelUndoButton.isEnabled = true
                self.panel.makeFirstResponder(self.cancelUndoButton)
            }
        }
    }

    func control(
        _ control: NSControl,
        textView: NSTextView,
        doCommandBy commandSelector: Selector
    ) -> Bool {
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            close()
            return true
        }
        return false
    }
}

let arguments = Array(CommandLine.arguments.dropFirst())
if arguments.first == "--run" {
    exit(BundledPython.runAttached(arguments: Array(arguments.dropFirst())))
} else if arguments.first == "--finance" {
    if let status = SelfResponsible.run() { exit(status) }
    exit(BundledPython.runAttached(module: "finance", arguments: Array(arguments.dropFirst())))
} else {
    let app = NSApplication.shared
    let controller = PromptController()
    app.setActivationPolicy(.accessory)
    app.delegate = controller
    app.run()
}
