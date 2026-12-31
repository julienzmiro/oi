import Foundation
import Security

// Fixture keys are independent of the production query builder.
// No calls to SecItem APIs or prompts.
let fixture = ["app.oi_computer.provider": ["OpenAI": 1, "Anthropic": 2]]
for (index, provider) in ["OpenAI", "Anthropic"].enumerated() {
    let query = credentialQuery(provider)
    guard query.count == 3,
          query[kSecClass as String] as? String == kSecClassGenericPassword as String,
          let service = query[kSecAttrService as String] as? String,
          let account = query[kSecAttrAccount as String] as? String,
          fixture[service]?[account] == index + 1 else { exit(1) }
}
print("Connector generic password service and both account identities matched synthetic entries")
