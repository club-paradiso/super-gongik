import Foundation
import Security
import Testing
@testable import SGPersistence

/// An in-memory Keychain with scripted failures. Holds at most the one item
/// the installation id uses.
final class FakeKeychain: KeychainItems, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: Data?
    /// Statuses returned by the next reads, in order, before the real lookup.
    private var readFailures: [OSStatus]
    /// When set, `add` behaves as if another reader stored this id first.
    private let racingId: String?
    /// When set, `add` returns this status and stores nothing.
    private let addFailure: OSStatus?
    private(set) var reads: [[String: Any]] = []
    private(set) var adds: [[String: Any]] = []

    init(stored: Data? = nil, readFailures: [OSStatus] = [], racingId: String? = nil, addFailure: OSStatus? = nil) {
        self.stored = stored
        self.readFailures = readFailures
        self.racingId = racingId
        self.addFailure = addFailure
    }

    var storedText: String? { lock.withLock { stored.map { String(decoding: $0, as: UTF8.self) } } }
    var readCount: Int { lock.withLock { reads.count } }
    var addCount: Int { lock.withLock { adds.count } }

    func copyMatching(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
        lock.withLock { () -> (status: OSStatus, data: Data?) in
            reads.append(query)
            if !readFailures.isEmpty { return (readFailures.removeFirst(), nil) }
            guard let stored else { return (errSecItemNotFound, nil) }
            return (errSecSuccess, stored)
        }
    }

    func add(_ attributes: [String: Any]) -> OSStatus {
        lock.withLock { () -> OSStatus in
            adds.append(attributes)
            if let addFailure { return addFailure }
            if let racingId, stored == nil { stored = Data(racingId.utf8) }
            if stored != nil { return errSecDuplicateItem }
            stored = attributes[kSecValueData as String] as? Data
            return errSecSuccess
        }
    }
}

@Suite("Installation id (Keychain, device only)")
struct InstallationIdentityTests {
    func identity(_ keychain: FakeKeychain, id: String = "11111111-2222-4333-8444-555555555555") -> KeychainInstallationIdentity {
        KeychainInstallationIdentity(keychain: keychain, makeId: { id })
    }

    @Test("the first call creates a device-only, non-synced item and returns it")
    func createsOnFirstRead() throws {
        let keychain = FakeKeychain()
        #expect(identity(keychain).installationId() == "11111111-2222-4333-8444-555555555555")
        #expect(keychain.storedText == "11111111-2222-4333-8444-555555555555")
        #expect(keychain.addCount == 1)

        let attributes = try #require(keychain.adds.first)
        #expect(attributes[kSecClass as String] as? String == kSecClassGenericPassword as String)
        #expect(attributes[kSecAttrService as String] as? String == KeychainInstallationIdentity.service)
        #expect(attributes[kSecAttrAccount as String] as? String == KeychainInstallationIdentity.account)
        #expect(attributes[kSecAttrAccessible as String] as? String
            == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
        #expect(attributes[kSecAttrSynchronizable as String] as? Bool == false)

        // The lookup matches only this item, and never a synced copy.
        let query = try #require(keychain.reads.first)
        #expect(query[kSecAttrService as String] as? String == KeychainInstallationIdentity.service)
        #expect(query[kSecAttrAccount as String] as? String == KeychainInstallationIdentity.account)
        #expect(query[kSecAttrSynchronizable as String] == nil)
        #expect(query[kSecReturnData as String] as? Bool == true)
    }

    @Test("later calls return the stored id and write nothing")
    func stable() {
        let keychain = FakeKeychain()
        let first = identity(keychain, id: "first").installationId()
        // A different candidate proves the second value is read, not made.
        let second = identity(keychain, id: "second").installationId()
        #expect(first == "first")
        #expect(second == "first")
        #expect(keychain.addCount == 1)
    }

    @Test("not found, then a duplicate on add: the id stored by the other reader wins")
    func duplicateRace() {
        let keychain = FakeKeychain(racingId: "other")
        #expect(identity(keychain, id: "mine").installationId() == "other")
        #expect(keychain.addCount == 1)
        #expect(keychain.readCount == 2)
        #expect(keychain.storedText == "other")
    }

    @Test("duplicate on add but the re-read fails: nil, no second add")
    func duplicateThenUnreadable() {
        let keychain = FakeKeychain(readFailures: [errSecItemNotFound, errSecInteractionNotAllowed], racingId: "other")
        #expect(identity(keychain).installationId() == nil)
        #expect(keychain.addCount == 1)
    }

    @Test("locked or failing reads return nil and never create a new id",
          arguments: [errSecInteractionNotAllowed, errSecNotAvailable, errSecAuthFailed, errSecParam])
    func unreadable(status: OSStatus) {
        let keychain = FakeKeychain(stored: Data("existing".utf8), readFailures: [status])
        #expect(identity(keychain).installationId() == nil)
        #expect(keychain.addCount == 0)
        // Once readable again, the same id comes back.
        #expect(identity(keychain).installationId() == "existing")
        #expect(keychain.addCount == 0)
    }

    @Test("a stored value that is not text is not replaced")
    func unreadableValue() {
        let keychain = FakeKeychain(stored: Data())
        #expect(identity(keychain).installationId() == nil)
        #expect(keychain.addCount == 0)
    }

    @Test("a failed add returns nil instead of an id that was never stored")
    func addFails() {
        let keychain = FakeKeychain(addFailure: errSecInteractionNotAllowed)
        #expect(identity(keychain).installationId() == nil)
        #expect(keychain.addCount == 1)
        #expect(keychain.storedText == nil)
    }

    @Test("the default id is a random lowercase UUID")
    func defaultId() throws {
        let first = try #require(KeychainInstallationIdentity(keychain: FakeKeychain()).installationId())
        let second = try #require(KeychainInstallationIdentity(keychain: FakeKeychain()).installationId())
        #expect(UUID(uuidString: first) != nil)
        #expect(first == first.lowercased())
        #expect(first != second)
    }
}
