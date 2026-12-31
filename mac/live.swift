import Foundation
import CryptoKit

typealias JSON = [String: Any]
enum BridgeError: Error { case unavailable }
let unavailable = BridgeError.unavailable
let maxPayload = 16 * 1024 * 1024
let chunkSize = 256 * 1024

func encoded(_ value: Any) throws -> Data {
    try JSONSerialization.data(withJSONObject: value, options: .withoutEscapingSlashes)
}
func dictionary(_ data: Data) throws -> JSON {
    guard let value = try JSONSerialization.jsonObject(with: data) as? JSON else { throw unavailable }
    return value
}
func integer(_ value: Any?) -> Int? {
    guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
          n.doubleValue == Double(n.intValue) else { return nil }
    return n.intValue
}
func hashHex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}
func token(_ value: Any?) throws -> String {
    guard let s = value as? String, s.utf8.count == 64,
          s.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { throw unavailable }
    return s
}

// Each process enters the private directory once, keeping sun_path short even
// for long home paths. Socket names contain only a digest of the bearer grant.
func enterRoutes() throws { try enterPrivate("routes") }
// Agent sessions listen beside the routes, so a route always means a share.
func enterSessions() throws { try enterPrivate("sessions") }
func enterPrivate(_ directory: String) throws {
    guard atDestination, regular(binary) else { throw unavailable }
    let path = folder + "/" + directory
    if mkdir(path, 0o700) != 0 && errno != EEXIST { throw unavailable }
    let fd = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
    guard fd >= 0 else { throw unavailable }
    defer { close(fd) }
    var info = stat()
    guard fstat(fd, &info) == 0, info.st_uid == getuid(), info.st_mode & 0o077 == 0,
          fchdir(fd) == 0 else { throw unavailable }
    signal(SIGPIPE, SIG_IGN)
    // A hard-killed browser cannot run the host's defer. Probe only our
    // user-owned socket names. An empty connection requests no evidence.
    guard flock(fd, LOCK_EX) == 0 else { throw unavailable }
    for name in try files.contentsOfDirectory(atPath: ".") {
        // Agent sessions use UUID names and are cleaned the same way.
        let session = name.utf8.count == 36 && UUID(uuidString: name) != nil
        guard session || (try? token(name)) != nil else { continue }
        if let probe = try? endpoint(name, server: false, stale: session) { close(probe) }
    }
}
func endpoint(_ name: String, server: Bool, stale: Bool = false) throws -> Int32 {
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let length = socklen_t(MemoryLayout<sockaddr_un>.size)
    address.sun_len = UInt8(length)
    guard name.utf8.count < 104, name.utf8.count == 64 || UUID(uuidString:name) != nil else { throw unavailable }
    withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: name.utf8) }
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw unavailable }
    var info = stat()
    if !server {
        guard lstat(name, &info) == 0, info.st_uid == getuid(),
              info.st_mode & S_IFMT == S_IFSOCK, fcntl(fd, F_SETFL, O_NONBLOCK) == 0
        else { close(fd); throw unavailable }
    }
    let result = withUnsafePointer(to: &address) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            server ? bind(fd, $0, length) : connect(fd, $0, length)
        }
    }
    guard result == 0 else {
        if !server && (name.utf8.count == 64 || stale) && errno == ECONNREFUSED {
            var current = stat()
            if lstat(name, &current) == 0 && current.st_ino == info.st_ino { unlink(name) }
        }
        close(fd)
        throw unavailable
    }
    if !server && fcntl(fd, F_SETFL, 0) != 0 { close(fd); throw unavailable }
    return fd
}
func exact(_ fd: Int32, _ count: Int, _ deadline: TimeInterval) throws -> Data {
    var result = Data(count: count)
    try result.withUnsafeMutableBytes { bytes in
        var offset = 0
        while offset < count {
            let left = deadline - ProcessInfo.processInfo.systemUptime
            var input = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
            guard left > 0, poll(&input, 1, Int32(left * 1000)) > 0 else { throw unavailable }
            let n = Darwin.read(fd, bytes.baseAddress!.advanced(by: offset), count - offset)
            guard n > 0 else { throw unavailable }
            offset += n
        }
    }
    return result
}
func receive(_ fd: Int32, limit: Int, until deadline: TimeInterval) throws -> Data {
    let size = try exact(fd, 4, deadline).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self).littleEndian }
    guard size > 0 && size <= limit else { throw unavailable }
    return try exact(fd, Int(size), deadline)
}
func sendFrame(_ fd: Int32, _ data: Data) throws {
    var size = UInt32(data.count).littleEndian
    let frame = Data(bytes: &size, count: 4) + data
    try frame.withUnsafeBytes { bytes in
        var offset = 0
        while offset < frame.count {
            let n = Darwin.write(fd, bytes.baseAddress!.advanced(by: offset), frame.count - offset)
            guard n > 0 else { throw unavailable }
            offset += n
        }
    }
}
func validQuery(_ query: JSON) throws -> String {
    let reference = try token(query["reference"])
    if query["tool"] as? String == "get_review", query.count == 2 { return reference }
    guard query["tool"] as? String == "get_evidence", let item = query["itemId"] as? String,
          (1...32).contains(where: { item == "item-\($0)" }) else { throw unavailable }
    if query.count == 3 { return reference }
    guard query.count == 4, let file = query["file"] as? String,
          [".webm","-before.png","-hover.png","-still.png"].contains(where: { item + $0 == file }) else { throw unavailable }
    return reference
}

func transfer(_ query: JSON, valid: () -> Bool) throws -> Data? {
    let id = UUID().uuidString
    let deadline = ProcessInfo.processInfo.systemUptime + 6
    var bytes = Data()
    var digest = ""
    var size = 0
    var seq = 0
    repeat {
        guard valid() else { throw unavailable }
        var message = query
        message["version"] = protocolVersion
        message["id"] = id
        message["seq"] = seq
        try sendFrame(STDOUT_FILENO, encoded(message))
        let part = try dictionary(receive(STDIN_FILENO, limit: 400000, until: deadline))
        guard part["id"] as? String == id, integer(part["seq"]) == seq,
              integer(part["version"]) == protocolVersion else { throw unavailable }
        if part["error"] as? Bool == true { return nil }
        if seq == 0 {
            digest = try token(part["digest"])
            size = integer(part["size"]) ?? 0
        }
        guard size > 0, size <= maxPayload, integer(part["size"]) == size,
              part["digest"] as? String == digest, let text = part["data"] as? String,
              let chunk = Data(base64Encoded: text), chunk.count == min(chunkSize, size - bytes.count)
        else { throw unavailable }
        bytes.append(chunk)
        seq += 1
    } while bytes.count < size
    guard hashHex(bytes) == digest, valid() else { throw unavailable }
    return bytes
}

func liveHost(_ request: JSON, origin: String) throws {
    let reference = try token(request["reference"])
    let route = hashHex(Data(reference.utf8))
    guard request.count == 4, integer(request["version"]) == protocolVersion,
          let expiry = integer(request["expires"]), Double(expiry) <= Date().timeIntervalSince1970 * 1000 + 86400000,
          let session = read(Install.self, receipt)?.session else { throw unavailable }
    func valid() -> Bool {
        Date().timeIntervalSince1970 * 1000 < Double(expiry) &&
        read(Install.self, receipt)?.session == session && read(Manifest.self, registration) == Manifest(origin)
    }
    guard valid() else { throw unavailable }
    try enterRoutes()
    // Serialize bind/listen with stale-socket checks in other processes.
    let directory = open(".", O_RDONLY | O_DIRECTORY)
    guard directory >= 0 else { throw unavailable }
    defer { close(directory) }
    guard flock(directory, LOCK_EX) == 0 else { throw unavailable }
    let listener = try endpoint(route, server: true)
    defer { close(listener); unlink(route) }
    guard listen(listener, 2) == 0 else { throw unavailable }
    guard flock(directory, LOCK_UN) == 0 else { throw unavailable }
    try sendFrame(STDOUT_FILENO, encoded(["op":"ready","version":protocolVersion]))
    alarm(0)
    while valid() {
        var events = [STDIN_FILENO,listener].map { pollfd(fd:$0,events:Int16(POLLIN),revents:0) }
        guard poll(&events, 2, 1000) >= 0, events[0].revents == 0 else { return }
        if events[1].revents == 0 { continue }
        let client = accept(listener, nil, nil)
        guard client >= 0 else { return }
        defer { close(client) }
        guard let query = try? dictionary(receive(client, limit:2048, until:ProcessInfo.processInfo.systemUptime+1)),
              (try? validQuery(query)) == reference else { continue }
        // A partial transfer never reaches MCP. Protocol violations end this grant.
        alarm(9)
        defer { alarm(0) }
        if let result = try transfer(query, valid: valid) { try? sendFrame(client, result) }
    }
}
