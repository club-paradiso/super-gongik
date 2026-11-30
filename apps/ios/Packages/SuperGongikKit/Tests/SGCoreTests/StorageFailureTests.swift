import Foundation
import Testing
@testable import SGCore
import SGFoundation
import SGPersistence

/// A storage read error must reach the shared store as a failure (host.ts
/// `NativeReadFailure`), never as "nothing stored": an existing user would
/// land in onboarding, and a wipe would leave recovery copies behind while
/// reporting success.
@Suite("Storage read failures across the bridge")
struct StorageFailureTests {
    static let current = "super-gongik:data:v2"
    static let quarantine = "super-gongik:quarantine:2026-10-03T00:00:00.000Z"

    static let profile: JSONValue = .object([
        "callUpDate": .string("2026-05-04"),
        "expectedDischargeDate": .string("2028-02-03"),
        "serviceCategory": .null, "workplaceType": .null,
        "defaultCommuteCost": .null, "defaultMealAllowanceOverride": .null,
        "timezone": .string("Asia/Seoul"),
    ])

    @Test("a failed read opens read-only, not as an empty first launch, and writes nothing")
    func unreadableDocument() async throws {
        let stored = "{\"schemaVersion\":3,\"documentRevision\":7}"
        let storage = FaultyStore([Self.current: stored], failGet: true)
        let runtime = try CoreRuntime(storage: storage)

        let snapshot = try await runtime.open()
        #expect(snapshot.isReady)
        #expect(snapshot.readOnly == true)
        #expect(snapshot.notice == nil)
        #expect(snapshot.lastError != nil)
        #expect(snapshot.storageUnreadableAtOpen)

        let attempt = try await runtime.run("createProfile", [Self.profile])
        #expect(!attempt.ok)
        #expect(storage.mutations == 0)
        #expect(storage.value(Self.current) == stored)
    }

    @Test("a document whose bytes are not UTF-8 is left byte for byte")
    func invalidUTF8Document() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("sg-core-\(UUID().uuidString)")
        let storage = try FileKeyValueStore(directory: directory)
        // Find the document's file through the store itself, then corrupt it.
        try storage.set(Self.current, "{}")
        let names = try FileManager.default.contentsOfDirectory(atPath: directory.path)
        let file = directory.appendingPathComponent(try #require(names.first))
        #expect(names.count == 1)
        let bytes = Data([0x7b, 0xff, 0xfe, 0x7d])
        try bytes.write(to: file)

        let runtime = try CoreRuntime(storage: storage)
        let snapshot = try await runtime.open()
        #expect(snapshot.storageUnreadableAtOpen)
        let attempt = try await runtime.run("createProfile", [Self.profile])
        #expect(!attempt.ok)
        #expect(try Data(contentsOf: file) == bytes)
        // No lossy quarantine copy was written next to it either.
        #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path).count == 1)
    }

    @Test("a failed key listing fails the wipe instead of leaving recovery copies silently")
    func unlistableKeys() async throws {
        let storage = FaultyStore(failKeys: true)
        let runtime = try CoreRuntime(storage: storage)
        let opened = try await runtime.open()
        #expect(opened.readOnly != true)
        #expect(try await runtime.run("createProfile", [Self.profile]).ok)
        storage.inject(Self.quarantine, "unreadable copy")

        let wiped = try await runtime.wipeAll()
        #expect(!wiped.ok)
        #expect(wiped.errors?.isEmpty == false)
        #expect(storage.value(Self.quarantine) != nil)
    }
}

/// An in-memory store that fails reads on purpose and counts every write
/// attempt.
final class FaultyStore: KeyValueStoring, @unchecked Sendable {
    struct InjectedFailure: Error, CustomStringConvertible {
        var description: String { "injected read failure" }
    }

    private let lock = NSLock()
    private var values: [String: String]
    private var writeAttempts = 0
    private let failGet: Bool
    private let failKeys: Bool

    init(_ values: [String: String] = [:], failGet: Bool = false, failKeys: Bool = false) {
        self.values = values
        self.failGet = failGet
        self.failKeys = failKeys
    }

    var mutations: Int {
        lock.lock()
        defer { lock.unlock() }
        return writeAttempts
    }

    func value(_ key: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        return values[key]
    }

    func inject(_ key: String, _ value: String) {
        lock.lock()
        defer { lock.unlock() }
        values[key] = value
    }

    func get(_ key: String) throws -> String? {
        lock.lock()
        defer { lock.unlock() }
        if failGet { throw InjectedFailure() }
        return values[key]
    }

    func set(_ key: String, _ value: String) throws {
        lock.lock()
        defer { lock.unlock() }
        writeAttempts += 1
        values[key] = value
    }

    func remove(_ key: String) throws {
        lock.lock()
        defer { lock.unlock() }
        writeAttempts += 1
        values[key] = nil
    }

    func keys() throws -> [String] {
        lock.lock()
        defer { lock.unlock() }
        if failKeys { throw InjectedFailure() }
        return values.keys.sorted()
    }

    func compareAndSet(_ key: String, expected: String?, value: String) throws -> Bool {
        lock.lock()
        defer { lock.unlock() }
        writeAttempts += 1
        if failGet { throw InjectedFailure() }
        guard values[key] == expected else { return false }
        values[key] = value
        return true
    }
}
