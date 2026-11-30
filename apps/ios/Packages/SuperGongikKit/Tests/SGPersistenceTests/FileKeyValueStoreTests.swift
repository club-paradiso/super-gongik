import Foundation
import Testing
@testable import SGPersistence

/// Provider obligations of the domain `KeyValueStorage` port.
@Suite("File key-value store")
struct FileKeyValueStoreTests {
    func makeStore() throws -> FileKeyValueStore {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("sg-kv-\(UUID().uuidString)", isDirectory: true)
        return try FileKeyValueStore(directory: directory)
    }

    @Test func roundTripsExactText() throws {
        let store = try makeStore()
        let text = "{\"note\":\"여름 휴가 🫡\\n\",\"n\":1}"
        try store.set("super-gongik:data:v2", text)
        #expect(try store.get("super-gongik:data:v2") == text)
        #expect(try store.get("missing") == nil)
    }

    @Test func listsAndRemovesKeys() throws {
        let store = try makeStore()
        try store.set("super-gongik:data:v2", "a")
        try store.set("super-gongik:quarantine:2026-10-03T00:00:00.000Z", "b")
        #expect(try store.keys() == ["super-gongik:data:v2", "super-gongik:quarantine:2026-10-03T00:00:00.000Z"])
        try store.remove("super-gongik:data:v2")
        try store.remove("super-gongik:data:v2") // removing twice is not an error
        #expect(try store.keys() == ["super-gongik:quarantine:2026-10-03T00:00:00.000Z"])
    }

    @Test func compareAndSetOnlyWritesOverExpectedValue() throws {
        let store = try makeStore()
        #expect(try store.compareAndSet("k", expected: nil, value: "1"))
        #expect(try !store.compareAndSet("k", expected: nil, value: "2"))
        #expect(try !store.compareAndSet("k", expected: "0", value: "2"))
        #expect(try store.compareAndSet("k", expected: "1", value: "2"))
        #expect(try store.get("k") == "2")
    }

    @Test func overwriteIsAtomicReplacement() throws {
        let store = try makeStore()
        try store.set("k", String(repeating: "a", count: 100_000))
        try store.set("k", "short")
        #expect(try store.get("k") == "short")
        // No temporary files are left behind next to the value.
        let files = try FileManager.default.contentsOfDirectory(atPath: store.directory.path)
        #expect(files.count == 1)
    }

    /// Bytes that are not UTF-8 are a read error, never replacement text
    /// (U+FFFD would be quarantined and saved over the original) and never
    /// "absent" (the repository would open an empty document).
    @Test func invalidUTF8IsAReadErrorAndBytesAreKept() throws {
        let store = try makeStore()
        try store.set("k", "x")
        let file = store.directory.appendingPathComponent(try FileKeyValueStore.fileName(for: "k"))
        let bytes = Data([0xff, 0xfe])
        try bytes.write(to: file)
        #expect(throws: FileKeyValueStore.StoreError.notUTF8) { try store.get("k") }
        // compare-and-set reads under the same lock: it fails, not overwrites.
        #expect(throws: FileKeyValueStore.StoreError.notUTF8) {
            try store.compareAndSet("k", expected: nil, value: "y")
        }
        #expect(try Data(contentsOf: file) == bytes)
        // Valid UTF-8 still round-trips exactly, a byte-order mark included.
        try store.set("bom", "\u{FEFF}{}")
        #expect(try store.get("bom") == "\u{FEFF}{}")
    }

    /// A file that exists but cannot be read throws instead of reading as
    /// absent. (Root ignores file permissions, so the check needs a user.)
    @Test(.enabled(if: geteuid() != 0, "root can read any file"))
    func unreadableFileIsAReadError() throws {
        let store = try makeStore()
        try store.set("k", "x")
        let file = store.directory.appendingPathComponent(try FileKeyValueStore.fileName(for: "k"))
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: file.path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path) }
        #expect(throws: FileKeyValueStore.StoreError.self) { try store.get("k") }
        #expect(throws: FileKeyValueStore.StoreError.self) {
            try store.compareAndSet("k", expected: nil, value: "y")
        }
    }

    @Test func rejectsEmptyKey() throws {
        let store = try makeStore()
        #expect(throws: FileKeyValueStore.StoreError.invalidKey) { try store.set("", "x") }
    }
}
