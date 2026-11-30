import Foundation
import SGPersistence

extension NativeHost {
    /// The optional `__sgHost.installationId()` (`packages/native-core/src/host.ts`,
    /// SG-SYNC-01): a string, or null when the id cannot be read. Without a
    /// provider the function is not installed at all, like an older host.
    static func installation(_ provider: (any InstallationIdentifying)?) -> [String: Any] {
        guard let provider else { return [:] }
        let installationId: @convention(block) () -> Any = {
            guard let id = provider.installationId() else { return NSNull() }
            return id
        }
        return ["installationId": installationId]
    }
}
