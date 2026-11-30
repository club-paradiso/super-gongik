import Foundation
import Security
import Testing
@testable import SGSync

/// One generic-password slot with the Security semantics the store relies
/// on (update needs an item, add refuses a duplicate). Each call can be made
/// to fail with a given OSStatus; every call is recorded.
final class FakeKeychain: KeychainItems, @unchecked Sendable {
    private let lock = NSLock()
    private var item: Data?
    private var accessible: String?
    private var log: [String] = []
    private var failures: [String: OSStatus] = [:]

    init(item: Data? = nil) { self.item = item }

    var stored: Data? { lock.lock(); defer { lock.unlock() }; return item }
    var storedAccessibility: String? { lock.lock(); defer { lock.unlock() }; return accessible }
    var calls: [String] { lock.lock(); defer { lock.unlock() }; return log }

    func fail(_ call: String, with status: OSStatus?) {
        lock.lock(); defer { lock.unlock() }
        failures[call] = status
    }

    func copyData(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
        lock.lock(); defer { lock.unlock() }
        log.append("copy")
        if let status = failures["copy"] { return (status, nil) }
        guard let item else { return (errSecItemNotFound, nil) }
        return (errSecSuccess, item)
    }

    func add(_ attributes: [String: Any]) -> OSStatus {
        lock.lock(); defer { lock.unlock() }
        log.append("add")
        if let status = failures["add"] { return status }
        guard item == nil else { return errSecDuplicateItem }
        item = attributes[kSecValueData as String] as? Data
        accessible = attributes[kSecAttrAccessible as String] as? String
        return errSecSuccess
    }

    func update(_ query: [String: Any], _ changes: [String: Any]) -> OSStatus {
        lock.lock(); defer { lock.unlock() }
        log.append("update")
        if let status = failures["update"] { return status }
        guard item != nil else { return errSecItemNotFound }
        item = changes[kSecValueData as String] as? Data
        return errSecSuccess
    }

    func delete(_ query: [String: Any]) -> OSStatus {
        lock.lock(); defer { lock.unlock() }
        log.append("delete")
        if let status = failures["delete"] { return status }
        guard item != nil else { return errSecItemNotFound }
        item = nil
        return errSecSuccess
    }
}

@Suite("Keychain session store")
struct KeychainSessionStoreTests {
    static let sessionA = StoredSession(accessToken: "access-A-secret", refreshToken: "refresh-A-secret",
                                        expiresAt: 4_000_000_000, userId: "u1", email: nil, provider: "kakao")
    static let sessionB = StoredSession(accessToken: "access-B-secret", refreshToken: "refresh-B-secret",
                                        expiresAt: 4_000_000_000, userId: "u1", email: nil, provider: "kakao")

    static func encoded(_ session: StoredSession) throws -> Data { try JSONEncoder().encode(session) }

    /// The session the fake Keychain holds right now, if it decodes.
    static func held(_ keychain: FakeKeychain) -> StoredSession? {
        keychain.stored.flatMap { try? JSONDecoder().decode(StoredSession.self, from: $0) }
    }

    @Test("saving over a session updates it in place; nothing is deleted first")
    func updateInPlace() throws {
        let keychain = FakeKeychain(item: try Self.encoded(Self.sessionA))
        let store = KeychainSessionStore(service: "test", keychain: keychain)
        try store.save(Self.sessionB)
        #expect(keychain.calls == ["update"])
        #expect(try store.load() == Self.sessionB)
    }

    @Test("the first save adds a this-device-only item")
    func firstSaveAdds() throws {
        let keychain = FakeKeychain()
        let store = KeychainSessionStore(service: "test", keychain: keychain)
        try store.save(Self.sessionA)
        #expect(keychain.calls == ["update", "add"])
        #expect(keychain.storedAccessibility == (kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String))
        #expect(try store.load() == Self.sessionA)
    }

    @Test("a failed update throws and keeps the previous session")
    func failedUpdateKeepsPrevious() throws {
        let keychain = FakeKeychain(item: try Self.encoded(Self.sessionA))
        keychain.fail("update", with: errSecInteractionNotAllowed)
        let store = KeychainSessionStore(service: "test", keychain: keychain)
        #expect(throws: KeychainSessionError.writeFailed(errSecInteractionNotAllowed)) {
            try store.save(Self.sessionB)
        }
        #expect(!keychain.calls.contains("delete"))
        #expect(!keychain.calls.contains("add"))
        #expect(Self.held(keychain) == Self.sessionA)
    }

    @Test("a failed add throws instead of passing for success")
    func failedAddThrows() throws {
        let keychain = FakeKeychain()
        keychain.fail("add", with: errSecInteractionNotAllowed)
        let store = KeychainSessionStore(service: "test", keychain: keychain)
        #expect(throws: KeychainSessionError.writeFailed(errSecInteractionNotAllowed)) {
            try store.save(Self.sessionA)
        }
        #expect(keychain.stored == nil)
    }

    @Test("a duplicate found by the add is updated instead")
    func duplicateOnAddUpdates() throws {
        let keychain = FakeKeychain()
        keychain.fail("update", with: errSecItemNotFound)
        keychain.fail("add", with: errSecDuplicateItem)
        let store = KeychainSessionStore(service: "test", keychain: keychain)
        // The retried update still reports not found: that is a failure.
        #expect(throws: KeychainSessionError.writeFailed(errSecItemNotFound)) {
            try store.save(Self.sessionA)
        }
        #expect(keychain.calls == ["update", "add", "update"])
    }

    @Test("no item is no session; an unreadable Keychain or item is an error")
    func loadDistinguishesMissingFromUnreadable() throws {
        let empty = KeychainSessionStore(service: "test", keychain: FakeKeychain())
        #expect(try empty.load() == nil)

        let locked = FakeKeychain(item: try Self.encoded(Self.sessionA))
        locked.fail("copy", with: errSecInteractionNotAllowed)
        #expect(throws: KeychainSessionError.readFailed(errSecInteractionNotAllowed)) {
            try KeychainSessionStore(service: "test", keychain: locked).load()
        }

        let damaged = KeychainSessionStore(service: "test", keychain: FakeKeychain(item: Data("{".utf8)))
        #expect(throws: KeychainSessionError.unreadableItem) { try damaged.load() }
    }

    @Test("delete tolerates a missing item and reports any other failure")
    func deleteStatuses() throws {
        let keychain = FakeKeychain()
        let store = KeychainSessionStore(service: "test", keychain: keychain)
        try store.delete()
        keychain.fail("delete", with: errSecInteractionNotAllowed)
        #expect(throws: KeychainSessionError.deleteFailed(errSecInteractionNotAllowed)) { try store.delete() }
    }

    @Test("errors carry the status only, never a token")
    func errorsCarryNoTokens() {
        let errors: [KeychainSessionError] = [
            .readFailed(errSecInteractionNotAllowed), .unreadableItem, .encodeFailed,
            .writeFailed(errSecInteractionNotAllowed), .deleteFailed(errSecInteractionNotAllowed),
        ]
        for error in errors {
            let text = String(describing: error)
            #expect(!text.contains("secret"))
            #expect(!text.contains(Self.sessionA.refreshToken))
        }
    }
}

@Suite("Supabase Auth over a failing Keychain")
struct SupabaseAuthKeychainTests {
    let config = SupabaseConfig(url: URL(string: "https://project.supabase.co")!, anonKey: "anon")
    static let refreshed = #"{"access_token":"a2","refresh_token":"r2","expires_in":3600,"user":{"id":"u1"}}"#

    @Test("a refresh whose Keychain write fails keeps the new session in memory and the old item intact")
    func refreshWithFailingWrite() async throws {
        let expired = StoredSession(accessToken: "a1", refreshToken: "r1", expiresAt: 0, userId: "u1", email: nil)
        let keychain = FakeKeychain(item: try JSONEncoder().encode(expired))
        keychain.fail("update", with: errSecInteractionNotAllowed)
        let auth = SupabaseAuth(config: config, http: ScriptedHTTP([(200, Self.refreshed)]),
                                store: KeychainSessionStore(service: "test", keychain: keychain))
        let session = await auth.currentSession()
        #expect(session?.refreshToken == "r2")
        #expect(!keychain.calls.contains("delete"))
        #expect(KeychainSessionStoreTests.held(keychain) == expired)
    }

    @Test("a Keychain unreadable at launch is not signed out: it is read again when a session is needed")
    func unreadableAtLaunch() async throws {
        let valid = StoredSession(accessToken: "a1", refreshToken: "r1", expiresAt: 4_000_000_000, userId: "u1", email: nil)
        let keychain = FakeKeychain(item: try JSONEncoder().encode(valid))
        keychain.fail("copy", with: errSecInteractionNotAllowed)
        let auth = SupabaseAuth(config: config, http: ScriptedHTTP([]),
                                store: KeychainSessionStore(service: "test", keychain: keychain))
        #expect(await auth.currentSession() == nil)
        // Still locked: nothing was deleted or overwritten.
        #expect(!keychain.calls.contains("delete"))
        #expect(!keychain.calls.contains("update"))

        keychain.fail("copy", with: nil) // the device was unlocked
        #expect(await auth.currentSession() == valid)
    }
}
