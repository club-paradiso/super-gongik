import SGCore
import SGDesignSystem
import SwiftUI

/// Load notices from the shared repository: a migrated, recovered, corrupt
/// or newer-version document. Never dismissible for NEWER_VERSION, and the
/// unreadable copy can be exported before anything else happens.
struct StorageNoticeBanner: View {
    @Environment(AppModel.self) private var model
    @State private var exportText: BackupDocument?
    @State private var exporting = false
    /// Why "읽지 못한 원본 저장" did not produce a file. It used to do nothing.
    @State private var exportError: String?

    var body: some View {
        if let notice = model.snapshot?.notice {
            VStack(alignment: .leading, spacing: SGSpacing.xs) {
                SGNotice(tone(notice), title: title(notice), message: message(notice))
                HStack {
                    if let key = notice.quarantineKey {
                        Button("읽지 못한 원본 저장") {
                            Task { await exportRaw(key) }
                        }
                        .font(SGTypography.label)
                    }
                    Spacer()
                    if notice.kind != "NEWER_VERSION" {
                        Button("확인") { Task { await model.dismissNotice() } }
                            .font(SGTypography.label)
                    }
                }
                if let exportError {
                    Text(exportError).font(SGTypography.caption).foregroundStyle(.sg(SGColor.danger))
                }
            }
            .padding(.horizontal, SGSpacing.gutter)
            .padding(.vertical, SGSpacing.xs)
            .background(.sg(SGColor.background))
            .fileExporter(isPresented: $exporting, document: exportText, contentType: .json,
                          defaultFilename: "super-gongik-unreadable-data.json") { result in
                if case .failure(let error) = result, (error as NSError).code != NSUserCancelledError {
                    exportError = "원본 파일을 저장하지 못했어요. 원본은 기기에 그대로 있어요. 다시 시도해 주세요."
                }
            }
        }
    }

    private func exportRaw(_ key: String) async {
        exportError = nil
        do {
            guard let raw = try await model.readRaw(key: key) else {
                exportError = "보관한 원본을 찾지 못했어요. 앱을 다시 열어 확인해 주세요."
                return
            }
            exportText = BackupDocument(text: raw)
            exporting = true
        } catch {
            AppLog.error("raw export read failed: \(error)")
            exportError = "보관한 원본을 읽지 못했어요. 원본은 지우지 않았어요. 다시 시도해 주세요."
        }
    }

    private func tone(_ notice: LoadNotice) -> SGTone {
        switch notice.kind {
        case "MIGRATED": .info
        case "RECOVERED", "PARTIAL": .warning
        default: .danger
        }
    }

    private func title(_ notice: LoadNotice) -> String {
        switch notice.kind {
        case "MIGRATED": "저장 형식을 새 버전으로 옮겼어요."
        case "RECOVERED": "최근 저장본을 읽지 못해 직전 저장본으로 복구했어요."
        case "PARTIAL": "일부 기록을 읽지 못했어요."
        case "CORRUPT": "저장된 데이터를 읽지 못했어요."
        case "NEWER_VERSION": "새 버전 앱에서 저장한 데이터예요."
        default: "저장 상태를 확인해 주세요."
        }
    }

    private func message(_ notice: LoadNotice) -> String? {
        switch notice.kind {
        case "MIGRATED": "기록은 그대로예요."
        case "RECOVERED": "읽지 못한 원본은 지우지 않고 따로 보관했어요. 원본 파일로 저장할 수 있어요."
        case "PARTIAL": "나머지 기록은 모두 불러왔어요. 읽지 못한 기록이 든 원본은 지우지 않고 따로 보관했어요. 원본 파일로 저장할 수 있어요."
        case "CORRUPT": "원본은 지우지 않고 따로 보관했어요. 백업 파일이 있다면 복원해 주세요."
        case "NEWER_VERSION": ErrorCopy.readOnly
        default: nil
        }
    }
}
