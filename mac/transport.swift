import Foundation

// One task per host. Never forward credentials to a redirect or persist responses.
private final class ProviderTransport: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    let done = DispatchSemaphore(value: 0)
    var bytes = Data()
    var success = false

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        if bytes.count + data.count > 4_000_000 { dataTask.cancel(); return }
        bytes.append(data)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let http = task.response as? HTTPURLResponse {
            success = error == nil && (200..<300).contains(http.statusCode)
        }
        done.signal()
    }
}
func providerHTTP(_ request: URLRequest) throws -> Data {
    let transport = ProviderTransport()
    let session = URLSession(configuration:.ephemeral, delegate:transport, delegateQueue:nil)
    defer { session.invalidateAndCancel() }
    session.dataTask(with:request).resume()
    guard transport.done.wait(timeout:.now() + request.timeoutInterval) == .success,
          transport.success else { throw unavailable }
    return transport.bytes
}
