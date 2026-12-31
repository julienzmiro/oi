import Foundation

private struct SegmentInput: Codable {
    let startMs, endMs: Int
    let text: String
}
private struct SpeechResponse: Decodable {
    struct Part: Decodable { let start, end: Double; let text: String }
    let segments: [Part]
}
private struct Candidate: Codable {
    let startMs, endMs: Double
    let quote, request, kind, hint, reference: String
}
private struct Suggestions: Decodable { let items: [Candidate] }
// True when the saved key can be read without a prompt.
private func readable(_ name: String) throws -> Bool {
    do { return try credential(name,"read") != nil } catch CredentialFailure.locked { return false }
}

private func multipart(_ audio: Data, _ boundary: String) -> Data {
    var body = Data()
    func field(_ name: String, _ value: String) {
        body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
    }
    field("model", speechModel)
    field("response_format","verbose_json")
    body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"voice.webm\"\r\nContent-Type: audio/webm\r\n\r\n".utf8))
    body.append(audio)
    body.append(Data("\r\n--\(boundary)--\r\n".utf8))
    return body
}

private func extractionBody(_ name: String, _ input: JSON) throws -> Data {
    let decoder = JSONDecoder()
    guard let segments = input["segments"] as? [JSON],
          segments.allSatisfy({ $0.count == 3 }),
          let frames = input["frames"] as? [String], frames.count <= min(6,segments.count),
          var templates = try JSONSerialization.jsonObject(with:Data(providerTemplates.utf8)) as? [String:JSON],
          var body = templates.removeValue(forKey:name),
          var messages = body["messages"] as? [JSON] else {throw unavailable}
    let parts = try decoder.decode([SegmentInput].self,from:encoded(segments))
    guard parts.allSatisfy({$0.startMs >= 0 && $0.endMs >= $0.startMs}) else {throw unavailable}
    let text = String(decoding:try JSONEncoder().encode(parts),as:UTF8.self)
    var content: [JSON] = [["type":"text","text":text]]
    for frame in frames {
        guard let jpeg = Data(base64Encoded:frame), jpeg.starts(with:[255,216,255]) else {throw unavailable}
        if name == "OpenAI" {
            content.append(["type":"image_url","image_url":["url":"data:image/jpeg;base64," + frame]])
        } else {
            content.append(["type":"image","source":["type":"base64","media_type":"image/jpeg","data":frame]])
        }
    }
    messages.append(["role":"user","content":content])
    body["messages"] = messages
    return try encoded(body)
}

private func candidates(_ name: String, _ data: Data) throws -> Data {
    guard let reply = try JSONSerialization.jsonObject(with:data) as? JSON else {throw unavailable}
    let payload: Data
    if name == "OpenAI" {
        guard let choices = reply["choices"] as? [JSON], let message = choices.first?["message"] as? JSON,
              let content = message["content"] as? String else {throw unavailable}
        payload = Data(content.utf8)
    } else {
        guard let content = reply["content"] as? [JSON],
              let tool = content.first(where:{$0["type"] as? String == "tool_use" && $0["name"] as? String == "review"}),
              let input = tool["input"] as? JSON else {throw unavailable}
        payload = try encoded(input)
    }
    return try JSONEncoder().encode(JSONDecoder().decode(Suggestions.self,from:payload).items)
}

private func runProvider(_ input: JSON) throws -> Data {
    guard integer(input["version"]) == protocolVersion, let name = input["provider"] as? String,
          ["OpenAI","Anthropic"].contains(name), let action = input["action"] as? String else {throw unavailable}
    if ["save","remove","status","allow"].contains(action) && input.count == 4 {
        if action != "status" { _ = try credential(name,action) }
        let configured = try credential(name,"status") != nil
        // After allow the extension asks again from a new process. An approval
        // for this process alone would otherwise look permanent.
        let access = try action == "allow" || !configured || readable(name)
        return try encoded(["configured":configured,"access":access])
    }
    let openAI = name == "OpenAI"
    let base = openAI ? "https://api.openai.com/v1/" : "https://api.anthropic.com/v1/"
    let path: String
    var body: Data?
    var type = "application/json"
    if action == "test" && input.count == 4 {
        path = "models"
    } else {
        guard let consent = input["consent"] as? NSNumber, CFGetTypeID(consent) == CFBooleanGetTypeID(),
              consent.boolValue else {throw unavailable}
        if action == "transcribe" && openAI && input.count == 6 {
            guard let audio = input["audio"] as? String, let bytes = Data(base64Encoded:audio),
                  (1...25_000_000).contains(bytes.count) else {throw unavailable}
            path = "audio/transcriptions"
            let boundary = UUID().uuidString
            type = "multipart/form-data; boundary=" + boundary
            body = multipart(bytes,boundary)
        } else if action == "extract" && input.count == 7 {
            path = openAI ? "chat/completions" : "messages"
            body = try extractionBody(name,input)
        } else {throw unavailable}
    }
    let secret: Data?
    do { secret = try credential(name,"read") } catch CredentialFailure.locked {
        return try encoded(["error":"access"])
    }
    guard let secret, let key = String(data:secret,encoding:.utf8),
          !key.isEmpty, key.utf8.allSatisfy({$0 >= 33 && $0 < 127}) else {
        return try encoded(["error":"missing"])
    }
    var request = URLRequest(url:URL(string:base+path)!,timeoutInterval:body == nil ? 15 : (openAI ? 120 : 90))
    if openAI {request.setValue("Bearer "+key,forHTTPHeaderField:"Authorization")}
    else {
        request.setValue(key,forHTTPHeaderField:"x-api-key")
        request.setValue("2023-06-01",forHTTPHeaderField:"anthropic-version")
    }
    if let body {
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue(type,forHTTPHeaderField:"Content-Type")
    }
    let reply = try providerHTTP(request)
    if action == "test" {return try encoded(["configured":true])}
    let result: Data
    if action == "transcribe" {
        let speech = try JSONDecoder().decode(SpeechResponse.self,from:reply)
        result = try JSONEncoder().encode(speech.segments.map { part -> SegmentInput in
            guard part.start >= 0, part.end >= part.start, part.end < 1e9 else {throw unavailable}
            return SegmentInput(startMs:Int((part.start*1000).rounded()),endMs:Int((part.end*1000).rounded()),text:part.text)
        })
    } else {result = try candidates(name,reply)}
    guard result.count < 1_000_000,
          String(decoding:result,as:UTF8.self).replacingOccurrences(of:"\\/",with:"/").contains(key) == false
          else {throw unavailable}
    return result
}
func providerJob(_ input: JSON) throws {
    alarm(180)
    let result = (try? runProvider(input)) ?? Data(#"{"error":"failed"}"#.utf8)
    try sendFrame(STDOUT_FILENO,result)
}
