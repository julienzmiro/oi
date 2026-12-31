import AppKit
import Security

// The accessory helper has no Edit menu to route standard key equivalents.
final class KeyField: NSSecureTextField {
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command,
              let editor = currentEditor() else {
            return super.performKeyEquivalent(with: event)
        }
        switch event.charactersIgnoringModifiers {
        case "v": editor.paste(nil)
        case "a": editor.selectAll(nil)
        default: return super.performKeyEquivalent(with: event)
        }
        return true
    }
}

func dialog(_ title:String, _ detail:String, _ action:String, _ field:NSSecureTextField? = nil) -> Bool {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = detail
    alert.addButton(withTitle:"Cancel")
    alert.addButton(withTitle:action)
    alert.accessoryView = field
    if let field = field {alert.window.initialFirstResponder = field}
    app.activate(ignoringOtherApps:true)
    return alert.runModal() == .alertSecondButtonReturn
}
// locked: the key exists but this build may not read it without a Keychain prompt.
enum CredentialFailure: Error { case denied, locked }
// Kept separate so the upgrade test can verify identity without opening Keychain.
func credentialQuery(_ provider:String) -> [String:Any] {
    [kSecClass as String:kSecClassGenericPassword,
     kSecAttrService as String:"app.oi_computer.provider",
     kSecAttrAccount as String:provider]
}
func credential(_ provider:String, _ action:String) throws -> Data? {
    let query = credentialQuery(provider)
    switch action {
    case "save":
        _ = NSApplication.shared
        let field = KeyField(frame:NSRect(x:0,y:0,width:340,height:24))
        guard dialog(provider+" API key","Save to this Mac’s Keychain. This replaces any saved key.","Save",field) else {throw CredentialFailure.denied}
        let key = field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !key.isEmpty else {throw CredentialFailure.denied}
        let value = [kSecValueData as String:Data(key.utf8)]
        let result = SecItemUpdate(query as CFDictionary,value as CFDictionary)
        if result == errSecItemNotFound {
            let item = query.merging(value){_,v in v}
            guard SecItemAdd(item as CFDictionary,nil) == errSecSuccess else {throw CredentialFailure.denied}
            return Data()
        }
        guard result == errSecSuccess else {throw CredentialFailure.denied}
    case "remove":
        guard dialog("Remove "+provider+" key?", "This removes the Keychain entry only.","Remove") else {throw CredentialFailure.denied}
        let code = SecItemDelete(query as CFDictionary)
        guard code == errSecSuccess || code == errSecItemNotFound else {throw CredentialFailure.denied}
    case "read","allow","status":
        // Only allow, chosen in Options, may raise the macOS Keychain prompt.
        // A read during processing fails instead, so no prompt arrives without context.
        _ = SecKeychainSetUserInteractionAllowed(action == "allow")
        var result:CFTypeRef?
        var match = query
        match[kSecReturnData as String] = action != "status"
        let code = SecItemCopyMatching(match as CFDictionary,&result)
        if code == errSecItemNotFound {return nil}
        if action == "read" && (code == errSecAuthFailed || code == errSecInteractionNotAllowed) {
            throw CredentialFailure.locked
        }
        guard code == errSecSuccess else {throw CredentialFailure.denied}
        if action != "status" { return result as? Data }
    default: throw CredentialFailure.denied
    }
    return Data()
}
