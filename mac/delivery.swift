import Foundation

func uuid(_ value: Any?) throws -> String {
    guard let s = value as? String, s.utf8.count == 36, UUID(uuidString:s) != nil else { throw unavailable }
    return s
}
// The origin Chrome reports for a page: scheme, host and any non-default port.
func pageOrigin(_ value: Any?) -> String? {
    guard let text = value as? String, text.utf8.count <= 2048, let parts = URLComponents(string:text),
          let scheme = parts.scheme?.lowercased(), ["http","https"].contains(scheme),
          let host = parts.host?.lowercased(), !host.isEmpty else { return nil }
    let name = host.contains(":") && !host.hasPrefix("[") ? "[" + host + "]" : host
    let port = parts.port.flatMap { $0 == (scheme == "http" ? 80 : 443) ? nil : ":\($0)" } ?? ""
    let origin = scheme + "://" + name + port
    guard origin.utf8.count <= 255,
          origin.unicodeScalars.allSatisfy({ $0.isASCII && $0.value > 32 && $0.value != 127 }) else { return nil }
    return origin
}
// Agent sessions are `oi mcp` processes listening in the sessions directory.
// A reply is the only proof of delivery. Never infer failure from silence.
func askSession(_ name: String, _ request: JSON, until deadline: TimeInterval) -> (sent: Bool, reply: JSON?) {
    guard let fd = try? endpoint(name, server:false) else { return (false,nil) }
    defer { close(fd) }
    var body = request
    body["version"] = sessionVersion
    guard let data = try? encoded(body), data.count <= sessionFrameLimit,
          (try? sendFrame(fd, data)) != nil else { return (false,nil) }
    guard let reply = try? dictionary(receive(fd, limit:4096, until:deadline)),
          integer(reply["version"]) == sessionVersion else { return (true,nil) }
    return (true,reply)
}
func sessionName(_ value: Any?) throws -> String {
    let name = try uuid(value)
    guard name == name.lowercased() else { throw unavailable }
    return name
}
// Every open session. One started by a connector before 1.9.0 speaks an
// earlier session protocol and is left out.
func agentSessions(until deadline: TimeInterval) throws -> [JSON] {
    try enterSessions()
    var sessions = [JSON]()
    let names = try files.contentsOfDirectory(atPath:".").filter { (try? sessionName($0)) != nil }
    for name in names.sorted().prefix(32) {
        let time = ProcessInfo.processInfo.systemUptime
        if time >= deadline { break }
        guard let reply = askSession(name, ["op":"describe"], until:min(deadline,time+1)).reply, reply.count == 6,
              let client = reply["client"] as? String, let workspace = reply["workspace"] as? String,
              let waiting = reply["waiting"] as? NSNumber, CFGetTypeID(waiting) == CFBooleanGetTypeID(),
              let origin = reply["origin"] as? String, origin.isEmpty || pageOrigin(origin) == origin,
              let summary = reply["summary"] as? String else { continue }
        sessions.append(["session":name,"client":label(client),"workspace":label(workspace),
                         "waiting":waiting.boolValue,"origin":origin,"summary":label(summary, limit:summaryLimit)])
    }
    return sessions
}
// Only a session that is still waiting for a review of the same page takes it.
func sendToAgent(_ request: JSON) throws -> String {
    let session = try sessionName(request["session"])
    let delivery = try uuid(request["deliveryId"])
    guard let text = request["text"] as? String, !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
          text.utf8.count <= reviewLimit, let origin = request["origin"] as? String, pageOrigin(origin) == origin,
          request.count == (request["reference"] == nil ? 6 : 7) else { throw unavailable }
    if let value = request["reference"] {
        let reference = try token(value)
        try enterRoutes()
        guard text.contains("Reference " + reference + "\n"),
              (try? liveRead(["tool":"get_review","reference":reference])) != nil else { return "evidenceUnavailable" }
    }
    try enterSessions()
    let (sent, reply) = askSession(session, ["op":"deliver","id":delivery,"text":text,"origin":origin],
                                   until:ProcessInfo.processInfo.systemUptime+6)
    guard sent else { return "unavailable" }
    if let status = reply?["status"] as? String, ["delivered","unavailable"].contains(status) { return status }
    return "unconfirmed"
}
func deliver(_ request: JSON, op: String) throws {
    guard integer(request["version"]) == protocolVersion else { throw unavailable }
    alarm(22)
    var response: JSON = ["version":protocolVersion]
    if op == "sessions" {
        guard request.count == 2 else { throw unavailable }
        // Chrome offers a review only to a session waiting on a page.
        let sessions = (try? agentSessions(until:ProcessInfo.processInfo.systemUptime+5)) ?? []
        response["agents"] = sessions.filter { $0["waiting"] as? Bool == true && $0["origin"] as? String != "" }
            .map { $0.filter { $0.key != "waiting" } }
    } else {
        response["status"] = (try? sendToAgent(request)) ?? "unavailable"
    }
    try sendFrame(STDOUT_FILENO,encoded(response))
}

// Fixed check names only. Labels, pages and workspaces stay out of diagnostics.
func diagnoseAgents() {
    guard exists(folder + "/sessions") else { print("Agent sessions: none"); return }
    guard let sessions = try? agentSessions(until:ProcessInfo.processInfo.systemUptime+5) else {
        print("Agent sessions: directory inaccessible")
        return
    }
    print("Agent sessions: \(sessions.count)")
    for (index,session) in sessions.enumerated() {
        print("Agent \(index+1): " + (session["waiting"] as? Bool == true ? "waiting" : "idle"))
    }
}
