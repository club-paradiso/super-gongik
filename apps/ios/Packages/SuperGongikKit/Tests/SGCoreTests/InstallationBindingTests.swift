import Foundation
import Testing
@testable import SGCore
import SGFoundation
import SGPersistence

/// A fixed installation id; nil behaves like a locked Keychain.
struct FixedInstallation: InstallationIdentifying {
    let id: String?
    func installationId() -> String? { id }
}

/// OPERATION LIBERATION 02-B (SG-SYNC-01) through the Swift host: a document
/// last written by another installation (a device migration or a restored
/// device backup copies the files, never the device-only Keychain item)
/// continues under a new writer `deviceId`. Mirrors
/// `packages/native-core/tests/installation.test.ts`.
@Suite("Installation binding through the Swift host")
struct InstallationBindingTests {
    struct Stored {
        let deviceId: String?
        let installationId: String?
    }

    func makeStorage() throws -> FileKeyValueStore {
        try FileKeyValueStore(directory: FileManager.default.temporaryDirectory
            .appendingPathComponent("sg-installation-\(UUID().uuidString)"))
    }

    func stored(_ storage: FileKeyValueStore) throws -> Stored {
        let text = try #require(try storage.get("super-gongik:data:v2"))
        let object = try #require(try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
        return Stored(deviceId: object["deviceId"] as? String, installationId: object["installationId"] as? String)
    }

    /// Writes a document with a profile on installation `phone-a` and returns
    /// its writer id.
    func seed(_ storage: FileKeyValueStore) async throws -> String {
        let runtime = try CoreRuntime(storage: storage, installation: FixedInstallation(id: "phone-a"))
        _ = try await runtime.open()
        let created = try await runtime.run("createProfile", [.object([
            "callUpDate": .string("2026-05-04"),
            "expectedDischargeDate": .string("2028-02-03"),
            "serviceCategory": .null, "workplaceType": .null,
            "defaultCommuteCost": .null, "defaultMealAllowanceOverride": .null,
            "timezone": .string("Asia/Seoul"),
        ])])
        #expect(created.ok)
        let written = try stored(storage)
        #expect(written.installationId == "phone-a")
        return try #require(written.deviceId)
    }

    @Test("a document written by another installation gets a new writer deviceId")
    func forksOnAnotherInstallation() async throws {
        let storage = try makeStorage()
        let original = try await seed(storage)

        let runtime = try CoreRuntime(storage: storage, installation: FixedInstallation(id: "phone-b"))
        let snapshot = try await runtime.open()
        let deviceId = try #require(snapshot.data?.deviceId)
        #expect(deviceId != original)
        #expect(snapshot.data?.profile != nil, "records are unchanged")
        let after = try stored(storage)
        #expect(after.deviceId == deviceId)
        #expect(after.installationId == "phone-b")
    }

    @Test("the same installation keeps its writer (control)")
    func keepsOnSameInstallation() async throws {
        let storage = try makeStorage()
        let original = try await seed(storage)

        let runtime = try CoreRuntime(storage: storage, installation: FixedInstallation(id: "phone-a"))
        let snapshot = try await runtime.open()
        #expect(snapshot.data?.deviceId == original)
        #expect(try stored(storage).deviceId == original)
    }

    @Test("no provider, or an id that cannot be read, changes nothing")
    func unreadableIdChangesNothing() async throws {
        for installation in [nil, FixedInstallation(id: nil)] as [(any InstallationIdentifying)?] {
            let storage = try makeStorage()
            let original = try await seed(storage)

            let runtime = try CoreRuntime(storage: storage, installation: installation)
            let snapshot = try await runtime.open()
            #expect(snapshot.data?.deviceId == original)
            let after = try stored(storage)
            #expect(after.deviceId == original)
            #expect(after.installationId == "phone-a")
        }
    }
}
