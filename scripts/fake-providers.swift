// Compiled in place of both OS adapters only inside verify:providers.
// The fixture stores a generation counter, never the fake key.
import Foundation
enum CredentialFailure: Error { case denied, locked }
func credential(_ name:String, _ action:String) throws -> Data? {
    let path = URL(fileURLWithPath:home+"/"+name)
    var generation = (try? Data(contentsOf:path).first) ?? 0
    if action == "remove" {try? files.removeItem(at:path);return nil}
    if action == "save" {generation += 1;try Data([generation]).write(to:path)}
    // A locked file stands in for a key saved by another build of the connector.
    if action == "allow" {try? files.removeItem(atPath:home+"/locked")}
    if action == "read" && generation != 0 && exists(home+"/locked") {throw CredentialFailure.locked}
    return generation == 0 ? nil : Data(("fixture-secret-"+name+String(generation)).utf8)
}
func providerHTTP(_ request:URLRequest) throws -> Data {
    let name = request.url!.host == "api.openai.com" ? "OpenAI" : "Anthropic"
    let key = String(decoding:try credential(name,"read")!,as:UTF8.self)
    let open = name == "OpenAI"
    guard request.value(forHTTPHeaderField:open ? "Authorization":"x-api-key") == (open ? "Bearer ":"")+key else {throw unavailable}
    let entry:JSON = ["url":request.url!.absoluteString,"method":request.httpMethod!,
                      "body":request.httpBody?.base64EncodedString() ?? "",
                      "type":request.value(forHTTPHeaderField:"Content-Type") ?? ""]
    let log = URL(fileURLWithPath:home+"/calls")
    var calls = (try? Data(contentsOf:log)) ?? Data()
    calls.append(try encoded(entry))
    calls.append(10)
    try calls.write(to:log,options:.atomic)
    if exists(home+"/fail") {throw unavailable}
    if exists(home+"/slow") {sleep(6)}
    if request.url!.path.hasSuffix("models") {return Data()}
    if request.url!.path.hasSuffix("transcriptions") {
        return try encoded(["segments":[["start":0.8,"end":1.4,"text":exists(home+"/echo") ? key : "Make Pro smaller."]]])
    }
    if exists(home+"/extractFail") {throw unavailable}
    let result:JSON = ["items":[["startMs":800,"endMs":1400,"quote":"Make Pro smaller.","request":"Shrink Pro","kind":"static","hint":"","reference":""]]]
    if open {
        return try encoded(["choices":[["message":["content":String(decoding:try encoded(result),as:UTF8.self)]]]])
    }
    return try encoded(["content":[["type":"tool_use","name":"review","input":result]]])
}
