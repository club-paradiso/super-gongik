import CryptoKit
import SGCore
import SGDesignSystem
import SGFoundation
import SwiftUI
import UniformTypeIdentifiers

/// 기관 기록 가져오기 (CSV/TSV). Parsing, row statuses, default selection,
/// user edits and the commit are the web import panel's shared rules
/// (`packages/app-model/src/import-model.ts` + `packages/importer`). Nothing is stored until the
/// user confirms the preview.
struct RecordImportView: View {
    struct Candidate: Decodable, Sendable, Identifiable {
        let sourceRowIndex: Int
        let date: String?
        let eventType: String?
        let durationDays: Double?
        let durationMinutes: Double?
        let halfDay: Bool?
        let note: String?
        let warnings: [Warning]
        var id: Int { sourceRowIndex }
    }

    struct Warning: Decodable, Sendable, Hashable {
        let code: String
        let message: String
    }

    struct Snapshot: Decodable, Sendable, Identifiable {
        let sourceRowIndex: Int
        let leaveType: String?
        let asOfDate: String?
        let remainingDays: Double?
        let confidence: Double
        var id: Int { sourceRowIndex }
    }

    struct Preview: Decodable, Sendable {
        let events: [Candidate]
        let snapshots: [Snapshot]
    }

    struct RowStatus: Decodable, Sendable {
        let decision: String
        let message: String?
    }

    struct Result: Decodable, Sendable {
        let preview: Preview
        let statuses: [String: RowStatus]
        let acceptedRows: [Int]
        let acceptedSnapshots: [Int]
        let alreadyImported: Bool
    }

    @Environment(AppModel.self) private var model
    @State private var importing = false
    @State private var fileName = ""
    @State private var rawPreview: JSONValue?
    @State private var result: Result?
    @State private var accepted: Set<Int> = []
    @State private var acceptedSnapshots: Set<Int> = []
    @State private var notice: (SGTone, String)?
    @State private var usedLegacyEncoding = false
    @State private var confirmingRollback: ImportRecord?

    var body: some View {
        Form {
            Group {
                Section {
                    Button {
                        importing = true
                    } label: {
                        Label(result == nil ? "파일 선택 (PDF·CSV·TSV)" : "다른 파일 선택", systemImage: "doc.badge.plus")
                    }
                } footer: {
                    Text("사회복무포털 복무상황부나 기관에서 받은 휴가 사용 내역(PDF·CSV)으로 기록을 채워요. 두 줄로 나뉜 칸과 시간 단위 지각·조퇴·외출도 읽어요. 미리보기에서 확인한 행만 저장해요. 사진으로 된 PDF, 엑셀, 한글 파일은 아직 웹 슈퍼공익에서만 읽을 수 있어요.")
                }

                if let result {
                    previewSections(result)
                }

                if let notice {
                    Section { SGNotice(notice.0, title: notice.1) }
                        .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }

                let history = (model.document?.imports ?? []).sorted { $0.createdAt > $1.createdAt }
                if !history.isEmpty {
                    Section("가져오기 이력") {
                        ForEach(history) { record in
                            HStack {
                                VStack(alignment: .leading, spacing: SGSpacing.xxxs) {
                                    Text(record.fileName).font(SGTypography.bodyStrong).lineLimit(1)
                                    Text("\(record.eventCount)건 · \(record.status == "ACTIVE" ? "반영됨" : "취소됨")")
                                        .font(SGTypography.caption).foregroundStyle(.sg(SGColor.textTertiary))
                                }
                                Spacer()
                                if record.status == "ACTIVE" {
                                    Button("취소") { confirmingRollback = record }
                                        .font(SGTypography.label)
                                        .disabled(model.isReadOnly)
                                }
                            }
                        }
                    }
                }
            }
            .sgListRowSurface()
        }
        .sgGroupedChrome()
        .navigationTitle("기관 기록 가져오기")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if result != nil {
                ToolbarItem(placement: .confirmationAction) {
                    Button("저장 \(accepted.count + acceptedSnapshots.count)건") { Task { await commit() } }
                        .disabled(accepted.isEmpty && acceptedSnapshots.isEmpty || model.isReadOnly)
                }
            }
        }
        .fileImporter(isPresented: $importing,
                      allowedContentTypes: [.pdf, .commaSeparatedText, .tabSeparatedText, .plainText, .text]) { picked in
            Task { await load(picked) }
        }
        .confirmationDialog("이 파일에서 가져온 기록을 취소할까요?", isPresented: Binding(
            get: { confirmingRollback != nil }, set: { if !$0 { confirmingRollback = nil } }),
                            titleVisibility: .visible, presenting: confirmingRollback) { record in
            Button("가져오기 취소", role: .destructive) { Task { await rollback(record) } }
        } message: { _ in
            Text("이 파일로 추가한 기록만 지워요. 직접 입력한 기록은 그대로예요.")
        }
    }

    @ViewBuilder
    private func previewSections(_ result: Result) -> some View {
        if result.alreadyImported {
            Section { SGNotice(.warning, title: "이미 가져온 파일이에요.", message: "같은 기록은 중복으로 건너뛰어요.") }
                .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
        }
        if usedLegacyEncoding {
            Section { SGNotice(.info, title: "한글 인코딩(CP949)으로 읽었어요.", message: "글자가 깨져 보이면 파일을 UTF-8 CSV로 다시 저장해 주세요.") }
                .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
        }
        let usable = result.preview.events.filter { $0.date != nil && $0.eventType != nil }
        let skipped = result.preview.events.filter { $0.date == nil || $0.eventType == nil }
        let clash = Self.clashSummary(result.statuses)
        if let clash {
            Section { SGNotice(.warning, title: clash.title, message: clash.message) }
                .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
        }
        Section {
            Button("선택한 \(accepted.count + acceptedSnapshots.count)건 저장") { Task { await commit() } }
                .disabled(accepted.isEmpty && acceptedSnapshots.isEmpty || model.isReadOnly)
                .frame(maxWidth: .infinity)
        } footer: {
            Text("아래 목록에서 켜 둔 행만 저장돼요. 겹치는지 판단할 수 없는 행과 경고가 있는 행은 기본으로 꺼 둬요. 직접 확인한 뒤 켜 주세요. 저장 전에는 아무것도 바뀌지 않아요.")
        }
        Section("가져올 복무 기록 \(usable.count)행 · 선택 \(accepted.count)") {
            if usable.isEmpty {
                Text("가져올 휴가 기록을 찾지 못했어요. 날짜·종류 열이 있는 파일인지 확인해 주세요. 맞는 파일이 없으면 캘린더에서 직접 입력할 수 있어요.")
                    .font(SGTypography.body).foregroundStyle(.sg(SGColor.textSecondary))
            }
            ForEach(usable) { row in
                let status = result.statuses[String(row.sourceRowIndex)]
                let duplicate = Self.isDuplicate(status)
                Toggle(isOn: Binding(
                    get: { accepted.contains(row.sourceRowIndex) },
                    set: { on in if on { accepted.insert(row.sourceRowIndex) } else { accepted.remove(row.sourceRowIndex) } })) {
                    VStack(alignment: .leading, spacing: SGSpacing.xxxs) {
                        Text("\(row.date ?? "날짜 없음") · \(row.eventType.map(model.label(for:)) ?? "종류 확인 필요")")
                            .font(SGTypography.bodyStrong).monospacedDigit()
                        Text(amount(row)).font(SGTypography.caption).foregroundStyle(.sg(SGColor.textSecondary))
                        if let message = status?.message, !message.isEmpty {
                            Text(message).font(SGTypography.caption).foregroundStyle(.sg(SGColor.warning))
                        }
                        ForEach(row.warnings, id: \.self) { warning in
                            Text(warning.message).font(SGTypography.caption).foregroundStyle(.sg(SGColor.warning))
                        }
                    }
                }
                // Same rule as the web panel: a record that is already stored
                // cannot be added a second time.
                .disabled(duplicate)
                .accessibilityHint(duplicate ? "이미 저장된 기록이라 고를 수 없어요." : "")
            }
        }
        if !skipped.isEmpty {
            Section {
                DisclosureGroup("건너뛰는 행 \(skipped.count)개 (정상출근 등)") {
                    ForEach(skipped) { row in
                        VStack(alignment: .leading, spacing: SGSpacing.xxxs) {
                            Text(row.date ?? "날짜 없음").font(SGTypography.caption).monospacedDigit()
                            if let message = row.warnings.first?.message {
                                Text(message).font(SGTypography.caption)
                                    .foregroundStyle(.sg(SGColor.textTertiary))
                            }
                        }
                    }
                }
            } footer: {
                Text("정상출근처럼 휴가·병가가 아닌 날이나 종류를 알 수 없는 행은 저장하지 않아요. 휴가 기록이 빠졌다면 해당 행의 종류 표기를 확인해 주세요.")
            }
        }
        if !result.preview.snapshots.isEmpty {
            Section("기관 잔여 연가 \(result.preview.snapshots.count)행") {
                ForEach(result.preview.snapshots) { snapshot in
                    Toggle(isOn: Binding(
                        get: { acceptedSnapshots.contains(snapshot.sourceRowIndex) },
                        set: { on in
                            if on { acceptedSnapshots.insert(snapshot.sourceRowIndex) } else { acceptedSnapshots.remove(snapshot.sourceRowIndex) }
                        })) {
                        Text("\(snapshot.asOfDate ?? "기준일 없음") · 잔여 \(snapshot.remainingDays.map { String(format: "%g", $0) } ?? "?")일")
                            .monospacedDigit()
                    }
                }
            }
        }
    }

    /// 90 → "1시간 30분": hour-unit 지각·조퇴·외출 read as the ledger prints them.
    nonisolated static func minutesText(_ minutes: Int) -> String {
        let hours = minutes / 60, rest = minutes % 60
        if hours > 0 && rest > 0 { return "\(hours)시간 \(rest)분" }
        return hours > 0 ? "\(hours)시간" : "\(rest)분"
    }

    nonisolated static func isDuplicate(_ status: RowStatus?) -> Bool {
        status?.decision == "DUPLICATE_IMPORT" || status?.decision == "DUPLICATE_CONTENT"
    }

    /// One line above the rows saying how many of them meet records already
    /// stored, so a long file does not hide its clashes below the fold.
    nonisolated static func clashSummary(_ statuses: [String: RowStatus]) -> (title: String, message: String)? {
        let duplicates = statuses.values.filter { isDuplicate($0) }.count
        let conflicts = statuses.values.filter { $0.decision == "CONFLICT" }.count
        guard duplicates + conflicts > 0 else { return nil }
        var parts: [String] = []
        if duplicates > 0 { parts.append("이미 저장된 기록 \(duplicates)행은 다시 저장하지 않아요.") }
        if conflicts > 0 { parts.append("이미 저장된 휴가와 날짜가 겹치는 \(conflicts)행은 꺼 두었어요. 켜기 전에 캘린더에서 그날 기록을 확인해 주세요.") }
        return ("저장된 기록과 겹치는 행이 \(duplicates + conflicts)개 있어요.", parts.joined(separator: " "))
    }

    private func amount(_ row: Candidate) -> String {
        if row.halfDay == true { return "반일" }
        if let days = row.durationDays { return String(format: "%g일", days) }
        if let minutes = row.durationMinutes { return Self.minutesText(Int(minutes)) }
        return "사용량 확인 필요"
    }

    private func load(_ picked: Swift.Result<URL, Error>) async {
        notice = nil
        let url: URL
        switch picked {
        case .success(let picked): url = picked
        case .failure(let error):
            // A cancel is not an error; anything else is said out loud.
            if (error as NSError).code != NSUserCancelledError {
                notice = (.danger, "파일을 열지 못했어요. 다시 골라 주세요.")
            }
            return
        }
        guard let runtime = model.core else { return }
        // A new file replaces the old preview before anything else: a failed
        // second file used to leave the first file's rows committable under
        // the second file's error.
        result = nil
        rawPreview = nil
        accepted = []
        acceptedSnapshots = []
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url), data.count <= 10 * 1024 * 1024 else {
            notice = (.danger, "파일을 읽지 못했어요. 10MB 이하의 PDF·CSV·TSV 파일인지 확인해 주세요.")
            return
        }
        fileName = url.lastPathComponent
        let sha = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        let isPDF = url.pathExtension.lowercased() == "pdf" || data.starts(with: Array("%PDF".utf8))
        do {
            let json: Data
            if isPDF {
                usedLegacyEncoding = false
                let items: [PDFRecordText.Item]
                do {
                    items = try PDFRecordText.items(from: data)
                } catch PDFRecordText.Failure.noText {
                    notice = (.warning, "사진처럼 스캔한 PDF라 앱에서는 글자를 읽지 못해요. 웹 슈퍼공익에서 글자 인식으로 가져오거나, 기관에 CSV 파일이나 글자를 고를 수 있는 PDF를 달라고 해 주세요.")
                    return
                } catch {
                    notice = (.danger, "PDF를 열지 못했어요. 암호가 걸렸거나 손상된 파일인지 확인해 주세요.")
                    return
                }
                let itemsJSON = String(data: try JSONEncoder().encode(items), encoding: .utf8) ?? "[]"
                json = try await runtime.callJSONAsync("importPreviewPdf", [itemsJSON, fileName, sha])
            } else {
                let text: String
                if let utf8 = String(data: data, encoding: .utf8) {
                    text = utf8
                    usedLegacyEncoding = false
                } else {
                    let cp949 = CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.dosKorean.rawValue))
                    guard let legacy = String(data: data, encoding: String.Encoding(rawValue: cp949)) else {
                        notice = (.danger, "글자를 읽지 못했어요. 파일을 UTF-8 CSV로 다시 저장해 주세요.")
                        return
                    }
                    text = legacy
                    usedLegacyEncoding = true
                }
                json = try await runtime.callJSONAsync("importPreview", [text, fileName, sha])
            }
            let value = try JSONValue(data: json)
            rawPreview = value["preview"]
            result = try JSONDecoder().decode(Result.self, from: json)
            accepted = Set(result?.acceptedRows ?? [])
            acceptedSnapshots = Set(result?.acceptedSnapshots ?? [])
        } catch {
            AppLog.error("import preview failed: \(error)")
            notice = (.danger, "이 파일에서 표를 찾지 못했어요. 기관에서 받은 복무상황 파일인지 확인해 주세요.")
        }
    }

    private func commit() async {
        guard let runtime = model.core, let rawPreview else { return }
        do {
            let data = try await runtime.callJSONAsync("importCommit", [
                rawPreview.jsonText, "{}",
                JSONValue.array(accepted.sorted().map { .number(Double($0)) }).jsonText,
                JSONValue.array(acceptedSnapshots.sorted().map { .number(Double($0)) }).jsonText,
            ])
            let outcome = try JSONValue(data: data)
            await model.reloadAfterExternalWrite()
            if outcome["ok"]?.boolValue == true {
                notice = (.success, outcome["message"]?.stringValue ?? "저장했어요.")
                result = nil
                self.rawPreview = nil
            } else {
                notice = (.danger, outcome["errors"]?.arrayValue?.first?["message"]?.stringValue ?? "가져오지 못했어요.")
            }
        } catch {
            AppLog.error("import commit failed: \(error)")
            notice = (.danger, "가져오지 못했어요. 기록은 그대로 있어요.")
        }
    }

    private func rollback(_ record: ImportRecord) async {
        let issues = await model.run("rollbackImport", [.string(record.id)])
        notice = issues.isEmpty
            ? (.success, "가져온 기록을 취소했어요. 직접 입력한 기록은 그대로예요.")
            : (.danger, issues.first?.message ?? "취소하지 못했어요.")
    }
}

/// CSV exports (same files as the web backup panel).
struct CSVExportSection: View {
    @Environment(AppModel.self) private var model
    @State private var document: BackupDocument?
    @State private var fileName = ""
    @State private var exporting = false
    /// A failed export used to be silent (logged only).
    @State private var failure: String?

    var body: some View {
        Section {
            Button { Task { await prepare("events", "super-gongik-events") } } label: { Label("복무기록 CSV", systemImage: "tablecells") }
                .disabled(model.document?.events.isEmpty ?? true)
            Button { Task { await prepare("leave", "super-gongik-leave-ledger") } } label: { Label("연가 내역 CSV", systemImage: "list.bullet.rectangle") }
                .disabled(model.projection?.ledger?.entries.isEmpty ?? true)
            if let failure {
                Text(failure).font(SGTypography.caption).foregroundStyle(.sg(SGColor.danger))
            }
        } footer: {
            Text("표 계산 앱에서 열어 볼 수 있는 파일이에요. 복원할 때는 백업 파일을 써 주세요.")
        }
        .fileExporter(isPresented: $exporting, document: document, contentType: .commaSeparatedText,
                      defaultFilename: fileName) { result in
            if case .failure(let error) = result, (error as NSError).code != NSUserCancelledError {
                failure = "CSV 파일을 저장하지 못했어요. 기록은 그대로 있어요. 다시 시도해 주세요."
            }
        }
    }

    private func prepare(_ kind: String, _ prefix: String) async {
        guard let runtime = model.core else { return }
        failure = nil
        do {
            let data = try await runtime.callJSON("exportCsv", [kind, model.today.description])
            let text = try JSONDecoder().decode(String.self, from: data)
            document = BackupDocument(text: text)
            fileName = BackupDocument.fileName(at: .now)
                .replacingOccurrences(of: "super-gongik-backup", with: prefix)
                .replacingOccurrences(of: ".json", with: ".csv")
            exporting = true
        } catch {
            AppLog.error("csv export failed: \(error)")
            failure = "CSV 파일을 만들지 못했어요. 기록은 그대로 있어요. 다시 시도해 주세요."
        }
    }
}
