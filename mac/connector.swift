import Foundation
import CryptoKit

// One binary, two entry points. Only framed JSON may go to a native caller.
let files = FileManager.default
let originPrefix = "chrome-extension://"
let hostName = "app.oi_computer.connector"
let version = "1.11.0"
let protocolVersion = 1
let arguments = Array(CommandLine.arguments.dropFirst())
let native = arguments.first?.hasPrefix(originPrefix) == true
let home = ProcessInfo.processInfo.environment["HOME"] ?? ""
guard home.hasPrefix("/"), home != "/" else { exit(1) }
let folder = home + "/Library/Application Support/oi-computer-connector"
let binary = folder + "/oi"
let receipt = folder + "/install.json"
let registration = home + "/Library/Application Support/Google/Chrome/NativeMessagingHosts/" + hostName + ".json"
let source = Bundle.main.executableURL!.resolvingSymlinksInPath().path
let atDestination = source == URL(fileURLWithPath: binary).resolvingSymlinksInPath().path

struct Install: Codable {
    var digest: String
    var origin: String?
    var session: String?
}
struct Manifest: Codable, Equatable {
    let name: String
    let description: String
    let type: String
    let path: String
    let allowed_origins: [String]
    init(_ origin: String) {
        name = hostName
        description = "Oi computer local connector"
        type = "stdio"
        path = binary
        allowed_origins = [origin]
    }
}
func stop(_ message: String) -> Never {
    if !native { FileHandle.standardError.write(Data((message + "\n").utf8)) }
    exit(1)
}
func exists(_ path: String) -> Bool {
    files.fileExists(atPath: path) || (try? files.destinationOfSymbolicLink(atPath: path)) != nil
}
func regular(_ path: String) -> Bool {
    guard let attrs = try? files.attributesOfItem(atPath: path) else { return false }
    return attrs[.type] as? FileAttributeType == .typeRegular && attrs[.ownerAccountID] as? UInt32 == getuid()
}
func read<T: Decodable>(_ type: T.Type, _ path: String) -> T? {
    guard regular(path),
          let bytes = try? files.attributesOfItem(atPath: path)[.size] as? Int,
          bytes < 16384, let data = files.contents(atPath: path) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
}
func digest(_ data: Data) -> String {
    Data(SHA256.hash(data: data)).base64EncodedString()
}
func validID(_ id: String) -> Bool {
    id.utf8.count == 32 && id.utf8.allSatisfy { (97...112).contains($0) }
}
func write<T: Encodable>(_ value: T, _ path: String) throws {
    let url = URL(fileURLWithPath: path)
    try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    try encoder.encode(value).write(to: url, options: .atomic)
}
func readExactly(_ count: Int) -> Data {
    var data = Data()
    while data.count < count {
        let part = FileHandle.standardInput.readData(ofLength: count - data.count)
        if part.isEmpty { exit(1) }
        data.append(part)
    }
    return data
}
func serve() throws {
    guard atDestination, let origin = read(Install.self, receipt)?.origin,
          arguments.first == origin, origin.hasPrefix(originPrefix),
          origin.hasSuffix("/"), validID(String(origin.dropFirst(originPrefix.count).dropLast())),
          read(Manifest.self, registration) == Manifest(origin) else { exit(1) }
    alarm(5)
    let count = readExactly(4).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self).littleEndian }
    guard (1...36000000).contains(count),
          let request = try JSONSerialization.jsonObject(with: readExactly(Int(count))) as? [String:Any],
          let op = request["op"] as? String else { exit(1) }
    if op == "provider" { try providerJob(request); return }
    guard count <= 160000 else {throw unavailable}
    if ["sessions","agentDeliver"].contains(op) { try deliver(request,op:op); return }
    guard count <= 2048 else { throw unavailable }
    if op == "live" { try liveHost(request, origin: origin); return }
    guard request.count == 2, request["op"] as? String == "status",
          let v = request["version"] as? NSNumber, CFGetTypeID(v) != CFBooleanGetTypeID(),
          v.doubleValue == Double(v.intValue), v.intValue > 0 else { exit(1) }
    let response = try JSONSerialization.data(withJSONObject: [
        "version": protocolVersion, "release": version,
        "status": v.intValue == protocolVersion ? "connected" : "incompatible"
    ])
    var size = UInt32(response.count).littleEndian
    FileHandle.standardOutput.write(Data(bytes: &size, count: 4) + response)
}

func chooseAgents() -> Set<String>? {
    var original = termios()
    guard tcgetattr(STDIN_FILENO, &original) == 0 else { return nil }
    var mode = original
    // Read each toggle immediately and handle Ctrl-C here so we restore echo.
    mode.c_lflag &= ~tcflag_t(ICANON | ECHO | ISIG)
    withUnsafeMutableBytes(of: &mode.c_cc) {
        $0[Int(VMIN)] = 1
        $0[Int(VTIME)] = 0
    }
    guard tcsetattr(STDIN_FILENO, TCSANOW, &mode) == 0 else { return nil }
    defer { tcsetattr(STDIN_FILENO, TCSANOW, &original) }

    var selected = Set<String>()
    print("Where do you want to enable the Oi computer MCP?")
    print("Press 1 or 2 to toggle, Enter to continue, q to cancel.")
    while true {
        let codex = selected.contains("--codex") ? "x" : " "
        let claude = selected.contains("--claude-code") ? "x" : " "
        print("1) [\(codex)] In Codex")
        print("2) [\(claude)] In Claude Code")
        fflush(stdout)
        switch getchar() {
        case 49: selected.formSymmetricDifference(["--codex"])
        case 50: selected.formSymmetricDifference(["--claude-code"])
        case 10, 13: return selected
        case 3, 4, 81, 113, EOF: return nil
        default: print("\u{7}", terminator: "")
        }
        print("\u{1B}[2A", terminator: "")
    }
}

// Keep registration in the installer’s foreground process group. Foundation
// Process creates a separate group that macOS can suspend on terminal access.
func runRegistration(_ executable: String, _ args: [String]) -> (ok: Bool, errors: String) {
    let words: [String] = [executable] + args
    var argv: [UnsafeMutablePointer<CChar>?] = words.map { strdup($0) }
    argv.append(nil)
    defer { for arg in argv { free(arg) } }
    // Hold back what the command reports on stderr so the caller can tell an
    // entry that already exists from a real failure.
    var ends: [Int32] = [0, 0]
    guard pipe(&ends) == 0 else { return (false, "") }
    var actions: posix_spawn_file_actions_t?
    posix_spawn_file_actions_init(&actions)
    defer { posix_spawn_file_actions_destroy(&actions) }
    posix_spawn_file_actions_adddup2(&actions, ends[1], STDERR_FILENO)
    posix_spawn_file_actions_addclose(&actions, ends[0])
    posix_spawn_file_actions_addclose(&actions, ends[1])
    var child: pid_t = 0
    let spawned = posix_spawn(&child, executable, &actions, nil, &argv, environ) == 0
    close(ends[1])
    let errors = String(decoding: FileHandle(fileDescriptor: ends[0], closeOnDealloc: true).readDataToEndOfFile(), as: UTF8.self)
    guard spawned else { return (false, errors) }
    var status: Int32 = 0
    while waitpid(child, &status, 0) == -1 {
        if errno != EINTR { return (false, errors) }
    }
    return (status == 0, errors)
}

func manage() throws {
    let usage = "oi install [EXTENSION_ID [--codex] [--claude-code] | EXTENSION_ID --chrome-only] | connect EXTENSION_ID [--codex] [--claude-code] | register codex | unregister codex | mcp [--wait SECONDS] | status | doctor | disconnect | uninstall. Install with an extension ID prompts in Terminal unless flags are supplied. Add --apply to confirm changes."
    guard let command = arguments.first else { stop(usage) }
    if arguments == ["--help"] { print(usage); return }
    let apply = arguments.last == "--apply"
    let args = apply ? Array(arguments.dropLast()) : arguments
    var agents = Set(args.dropFirst(2))
    if command == "connect" || (command == "install" && args.count > 1) {
        guard args.count == 2 + agents.count, agents.isSubset(of: ["--codex","--claude-code"]) || (command == "install" && agents == ["--chrome-only"]) else { stop(usage) }
    } else {
        guard args.count == (["register","unregister"].contains(command) ? 2 : 1) else { stop(usage) }
    }
    if exists(folder) {
        let attrs = try files.attributesOfItem(atPath: folder)
        guard attrs[.type] as? FileAttributeType == .typeDirectory,
              attrs[.ownerAccountID] as? UInt32 == getuid() else { stop("Unexpected connector directory. No changes.") }
    }
    let installed = read(Install.self, receipt)
    let manifest = read(Manifest.self, registration)
    let expected = installed?.origin.map(Manifest.init)
    let intact = regular(binary) && files.contents(atPath: binary).map(digest) == installed?.digest
    let healthy = intact && files.isExecutableFile(atPath: binary)
    if command == "status" || command == "doctor" {
        guard !apply else { stop(usage) }
        if command == "doctor" {
            print("Connector \(version), protocol \(protocolVersion). Chrome stable, current user.")
            print("Host: ~/Library/Application Support/Google/Chrome/NativeMessagingHosts/\(hostName).json")
            print("Executable: " + (healthy ? "verified" : "missing or changed"))
        }
        guard healthy else { stop("Run the staged installer with install --apply.") }
        if expected == nil && !exists(registration) { print("Disconnected"); return }
        guard expected != nil && manifest == expected else {
            stop("Invalid registration. Check the host file and run connect again to repair the path.")
        }
        if command == "doctor" { diagnoseAgents() }
        print("Registered. Check permission and live status in Chrome.")
        return
    }
    if exists(receipt) && installed == nil || exists(binary) && !intact {
        stop("Unrecognized connector files. No changes.")
    }
    func plan(_ text: String) {
        print(text)
        if !apply { print("Preview only. Repeat with --apply."); exit(0) }
    }
    func installBinary(origin: String?) throws {
        let data = try Data(contentsOf: URL(fileURLWithPath: source))
        try files.createDirectory(atPath: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let temp = folder + "/" + UUID().uuidString
        try data.write(to: URL(fileURLWithPath: temp), options: .withoutOverwriting)
        defer { if exists(temp) { try? files.removeItem(atPath: temp) } }
        try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: temp)
        // Preserve the last executable if committing the new receipt fails.
        let previous = temp + ".previous"
        if intact { try files.linkItem(atPath: binary, toPath: previous) }
        guard rename(temp, binary) == 0 else {
            if intact { try? files.removeItem(atPath: previous) }
            throw CocoaError(.fileWriteUnknown)
        }
        do {
            try write(Install(digest: digest(data), origin: origin, session: installed?.session ?? UUID().uuidString), receipt)
        } catch {
            if intact { _ = rename(previous, binary) }
            else { try? files.removeItem(atPath: binary) }
            throw error
        }
        if intact { try files.removeItem(atPath: previous) }
    }
    if command == "install" {
        print("Install or upgrade \(version) at ~/Library/Application Support/oi-computer-connector/oi.")
        if args.count == 1 {
            plan("Existing Chrome and agent registrations stay unchanged.")
            try installBinary(origin: installed?.origin)
            return
        }
    } else {
        guard installed != nil, atDestination, healthy else { stop("Run the installed connector after install --apply.") }
    }
    if command == "register" || command == "unregister" {
        guard args[1] == "codex" else { stop(usage) }
        try registrationChange(add: command == "register", apply: apply)
        return
    }
    if exists(registration) {
        guard let current = manifest, let original = expected,
              current.name == original.name, current.type == original.type,
              current.description == original.description, current.allowed_origins == original.allowed_origins
        else { stop("Conflicting or invalid host registration. Inspect it manually. No changes.") }
    }
    switch command {
    case "connect", "install":
        guard validID(args[1]) else { stop("Use the extension ID shown in Options.") }
        let origin = originPrefix + args[1] + "/"
        guard installed?.origin == nil || installed?.origin == origin else { stop("Disconnect the previous extension first.") }
        if command == "install" && agents.isEmpty && isatty(STDIN_FILENO) == 1 && isatty(STDOUT_FILENO) == 1 {
            guard let chosen = chooseAgents() else { print("Cancelled. No changes."); return }
            agents = chosen
        }
        var steps: [(name:String, executable:String, args:[String])] = []
        if agents.contains("--codex") {
            steps.append(("Codex", binary, ["register","codex","--apply"]))
        }
        if agents.contains("--claude-code") {
            steps.append(("Claude Code", "/usr/bin/env", ["claude","mcp","add","--transport","stdio","--scope","user","oi","--",binary,"mcp","--wait",String(agentWait)]))
        }
        print("Register \(hostName) in Chrome stable for \(origin) only. No screenshots are shared.")
        for step in steps { print("Register Oi computer for \(step.name) across projects.") }
        plan("Browser permission is granted separately in Options.")
        if command == "install" {
            try installBinary(origin: origin)
        } else if var state = installed {
            state.origin = origin
            state.session = state.session ?? UUID().uuidString
            try write(state, receipt)
        }
        try write(Manifest(origin), registration)
        var failed: [String] = []
        for step in steps {
            print("Setting up MCP in \(step.name)…")
            fflush(stdout)
            let result = runRegistration(step.executable, step.args)
            // Repeating the install is how the connector is upgraded, so an
            // entry from last time is expected. It is never replaced here.
            if !result.ok && step.name == "Claude Code" && result.errors.contains("already exists") {
                print("Claude Code already has Oi.")
                continue
            }
            FileHandle.standardError.write(Data(result.errors.utf8))
            if !result.ok { failed.append(step.name) }
        }
        if agents.contains("--codex") && !failed.contains("Codex") { print("Restart Codex to load the tools.") }
        if agents.contains("--claude-code") && !failed.contains("Claude Code") { print("Restart Claude Code to load the tools, then check /mcp.") }
        // Options no longer lists manual setup, so name the generic entry here.
        print("Other MCP clients: add this to the client's MCP settings, then restart it.")
        let command = String(decoding: try JSONEncoder().encode(binary), as: UTF8.self).replacingOccurrences(of: "\\/", with: "/")
        print("  \"oi\": { \"command\": \(command), \"args\": [\"mcp\"] }")
        if !failed.isEmpty {
            stop("Chrome registration succeeded. Check MCP setup for \(failed.joined(separator: ", ")): repeat this command, or register by hand as in docs/connector.md.")
        }
    case "disconnect", "uninstall":
        guard var state = installed else { stop(usage) }
        let remove = command == "uninstall"
        plan("Remove the Chrome registration" + (remove ? " and connector executable and receipt" : "") + ". Credentials and browser reviews stay in place.")
        if exists(registration) { try files.removeItem(atPath: registration) }
        state.origin = nil
        state.session = nil
        if remove {
            try files.removeItem(atPath: binary)
            try files.removeItem(atPath: receipt)
            _ = rmdir(folder+"/routes")
            _ = rmdir(folder+"/sessions")
            // Left empty by the Codex launcher of connectors before 1.9.0.
            _ = rmdir(folder+"/.cli")
            _ = rmdir(folder)
        } else { try write(state, receipt) }
    default: stop(usage)
    }
}
do {
    if native { try serve() } else if arguments.first == "mcp" {
        guard let budget = waitBudget(arguments) else { stop("Use oi mcp [--wait SECONDS] with 1 to 3600 seconds.") }
        try serveMCP(wait: budget)
    } else { try manage() }
} catch { stop("Connector operation failed. Check permissions and run doctor.") }
