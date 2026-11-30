import Foundation
import Security

/// The two Security calls the installation id needs, behind a seam so tests
/// never touch the real Keychain.
public protocol KeychainItems: Sendable {
    /// `SecItemCopyMatching` for a query that returns one item's data.
    func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?)
    /// `SecItemAdd`.
    func add(_ attributes: [String: Any]) -> OSStatus
}

/// The system Keychain.
public struct SystemKeychainItems: KeychainItems {
    public init() {}

    public func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        return (status, item as? Data)
    }

    public func add(_ attributes: [String: Any]) -> OSStatus {
        SecItemAdd(attributes as CFDictionary, nil)
    }
}

/// An id unique to this installation of the app (OPERATION LIBERATION 02-B,
/// SG-SYNC-01). The shared store binds the document to it, and a document
/// last written by a different installation continues under a new writer
/// `deviceId` (docs/BACKUP_AND_SYNC.md, "Writer lineage").
public protocol InstallationIdentifying: Sendable {
    /// The id, or nil when it cannot be read right now. Never a made-up
    /// replacement: a spurious new id forks the writer lineage.
    func installationId() -> String?
}

/// The installation id as a generic-password Keychain item.
///
/// `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` and no iCloud Keychain
/// sync: the item is never migrated to another device, and a device backup
/// restores it only onto the device that made it, while the document in the
/// file store goes wherever the backup goes. A phone set up from another
/// phone's backup (or by device-to-device migration) therefore has the old
/// document but no id (and makes a new one), which is exactly what the store
/// needs to tell the two writers apart.
///
/// - Item found: its value.
/// - `errSecItemNotFound`: a new random UUID is added and returned; if the add
///   reports `errSecDuplicateItem` (another reader won the race), the stored
///   one is read again and returned.
/// - Any other status (e.g. `errSecInteractionNotAllowed` before the first
///   unlock), or an unreadable value: nil, and nothing is written.
public struct KeychainInstallationIdentity: InstallationIdentifying {
    public static let service = "app.supergongik.installation"
    public static let account = "installation-id"

    private let keychain: any KeychainItems
    private let makeId: @Sendable () -> String

    public init(
        keychain: any KeychainItems = SystemKeychainItems(),
        makeId: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }
    ) {
        self.keychain = keychain
        self.makeId = makeId
    }

    public func installationId() -> String? {
        switch read() {
        case .found(let id): return id
        case .unavailable: return nil
        case .missing: break
        }
        let candidate = makeId()
        switch keychain.add(Self.addAttributes(id: candidate)) {
        case errSecSuccess:
            return candidate
        case errSecDuplicateItem:
            if case .found(let id) = read() { return id }
            return nil
        default:
            return nil
        }
    }

    private enum ReadResult {
        case found(String)
        case missing
        case unavailable
    }

    private func read() -> ReadResult {
        let (status, data) = keychain.copyMatching(Self.readQuery())
        switch status {
        case errSecSuccess:
            guard let data, let id = String(data: data, encoding: .utf8), !id.isEmpty else { return .unavailable }
            return .found(id)
        case errSecItemNotFound:
            return .missing
        default:
            return .unavailable
        }
    }

    /// Identifies the item. No `kSecAttrSynchronizable` key: queries then
    /// match only items that are not synced through iCloud Keychain.
    static func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword as String,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            // iOS always uses the data protection keychain; on macOS this
            // makes the accessibility class below apply as well.
            kSecUseDataProtectionKeychain as String: true,
        ]
    }

    static func readQuery() -> [String: Any] {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne as String
        return query
    }

    static func addAttributes(id: String) -> [String: Any] {
        var attributes = baseQuery()
        attributes[kSecValueData as String] = Data(id.utf8)
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String
        attributes[kSecAttrSynchronizable as String] = false
        return attributes
    }
}
