import Foundation
import Testing
@testable import SGCore
import SGFoundation
import SGPersistence

/// Institution CSV import through JavaScriptCore on real files: preview
/// (importer + crypto.subtle shim backed by CryptoKit), default selection,
/// commit, duplicate detection on re-import, and rollback.
@Suite("Record import through the shared importer")
struct ImportTests {
    /// Row 3 names a half day but its duration column says 4 hours: the
    /// importer marks it CONFLICTING (SG-IMP-02) and does not pre-select it.
    /// Row 4 is a recognized half-day notation with no duration.
    static let csv = "사용일자,복무상황,사용시간,비고\n2026-07-01,연가,8시간,여름\n2026-07-02,알수없음,8시간,\n2026-07-03,오전반가,4시간,병원\n2026-07-04,오후반가,,"

    @Test("preview, commit, re-import as duplicates, rollback")
    func lifecycle() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("sg-import-\(UUID().uuidString)")
        let runtime = try CoreRuntime(storage: try FileKeyValueStore(directory: directory))
        _ = try await runtime.open()
        _ = try await runtime.run("createProfile", [.object([
            "callUpDate": .string("2026-05-04"), "expectedDischargeDate": .string("2028-02-03"),
        ])])

        let first = try JSONValue(data: await runtime.callJSONAsync("importPreview", [Self.csv, "records.csv", "f".padding(toLength: 64, withPad: "0", startingAt: 0)]))
        let events = first["preview"]?["events"]?.arrayValue ?? []
        #expect(events.count == 4)
        #expect(events.map { $0["classification"]?.stringValue } == ["EXACT", "UNKNOWN", "CONFLICTING", "HALF_DAY_RECOGNIZED"])
        let fingerprint = events.first?["fingerprint"]?.stringValue ?? ""
        #expect(fingerprint.count == 64, "fingerprints come from crypto.subtle (CryptoKit-backed)")
        let accepted = first["acceptedRows"]?.arrayValue ?? []
        #expect(accepted.count == 2, "the unknown type and the half-day/duration conflict rows are not pre-selected")

        let commit = try JSONValue(data: await runtime.callJSONAsync("importCommit", [
            first["preview"]!.jsonText, "{}", JSONValue.array(accepted).jsonText, "[]",
        ]))
        #expect(commit["ok"]?.boolValue == true)
        var snapshot = try await runtime.snapshot()
        #expect(snapshot.data?.liveEvents.count == 2)

        let again = try JSONValue(data: await runtime.callJSONAsync("importPreview", [Self.csv, "records.csv", "f".padding(toLength: 64, withPad: "0", startingAt: 0)]))
        #expect(again["alreadyImported"]?.boolValue == true)
        #expect((again["acceptedRows"]?.arrayValue ?? []).isEmpty, "already imported rows are not selected again")

        let batchId = try #require(snapshot.data?.imports.first?.id)
        let rolledBack = try await runtime.run("rollbackImport", [.string(batchId)])
        #expect(rolledBack.ok)
        snapshot = try await runtime.snapshot()
        #expect(snapshot.data?.liveEvents.isEmpty == true)
    }

    @Test("a text PDF's positioned lines preview like the same table as CSV")
    func pdfPreview() async throws {
        let runtime = try CoreRuntime(storage: try FileKeyValueStore(directory: FileManager.default.temporaryDirectory.appendingPathComponent("sg-pdf-\(UUID().uuidString)")))
        _ = try await runtime.open()
        _ = try await runtime.run("createProfile", [.object([
            "callUpDate": .string("2026-05-04"), "expectedDischargeDate": .string("2028-02-03"),
        ])])
        func item(_ x: Double, _ y: Double, _ text: String) -> JSONValue {
            .object(["page": .number(1), "x": .number(x), "y": .number(y), "text": .string(text)])
        }
        let items = JSONValue.array([
            item(10, 700, "사용일자"), item(110, 700, "복무상황"), item(210, 700, "사용시간"), item(310, 700, "비고"),
            item(10, 680, "2026-07-01"), item(110, 680, "연가"), item(210, 680, "8시간"), item(310, 680, "여름"),
            item(10, 660, "2026-07-02"), item(110, 660, "병가"), item(210, 660, "8시간"), item(310, 660, ""),
        ])
        let preview = try JSONValue(data: await runtime.callJSONAsync("importPreviewPdf", [items.jsonText, "records.pdf", "e".padding(toLength: 64, withPad: "0", startingAt: 0)]))
        let events = preview["preview"]?["events"]?.arrayValue ?? []
        #expect(events.count == 2)
        #expect(events.first?["date"]?.stringValue == "2026-07-01")
        #expect(events.first?["eventType"]?.stringValue == "ANNUAL_LEAVE")
        #expect((preview["acceptedRows"]?.arrayValue ?? []).count == 2)
    }

    /// 복무상황부 layouts PDFKit produces: a status split over two lines
    /// around a centred date, a clock-range 조퇴, and a wrapped 비고 line. The
    /// TS reader is covered in `packages/native-core/tests/pdf-import.test.ts`;
    /// this proves the bundled sg-core.js carries the same reader.
    @Test("wrapped cells and clock ranges in a daily-service PDF")
    func pdfWrappedCells() async throws {
        let runtime = try CoreRuntime(storage: try FileKeyValueStore(directory: FileManager.default.temporaryDirectory.appendingPathComponent("sg-pdfwrap-\(UUID().uuidString)")))
        _ = try await runtime.open()
        _ = try await runtime.run("createProfile", [.object([
            "callUpDate": .string("2026-03-02"), "expectedDischargeDate": .string("2027-12-01"),
        ])])
        func item(_ x: Double, _ y: Double, _ text: String) -> JSONValue {
            .object(["page": .number(1), "x": .number(x), "y": .number(y), "text": .string(text)])
        }
        let items = JSONValue.array([
            item(92.5, 700, "날짜"), item(249.5, 700, "복무상황"), item(297.2, 700, "(확인자)"), item(473.8, 700, "비고"),
            item(155, 686, "병가"), item(63.9, 680, "2026-04-27"), item(155, 674, "조퇴"), item(440, 680, "2시간"),
            item(63.9, 656, "2026-04-28"), item(155, 656, "조퇴"), item(440, 656, "14:00~18:00"),
            item(63.9, 632, "2026-04-29"), item(155, 632, "연가"), item(198.3, 632, "[담당자]."),
            item(440, 632, "개인"), item(440, 624, "용무"),
        ])
        let preview = try JSONValue(data: await runtime.callJSONAsync("importPreviewPdf", [items.jsonText, "복무상황부.pdf", "c".padding(toLength: 64, withPad: "0", startingAt: 0)]))
        let events = preview["preview"]?["events"]?.arrayValue ?? []
        #expect(events.map { $0["date"]?.stringValue } == ["2026-04-27", "2026-04-28", "2026-04-29"])
        #expect(events.map { $0["eventType"]?.stringValue } == ["SICK_LEAVE", "EARLY_LEAVE", "ANNUAL_LEAVE"])
        #expect(events.dropFirst().first?["durationMinutes"]?.numberValue == 240)
        #expect(events.last?["note"]?.stringValue == "개인 용무")
    }

    @Test("CSV exports match the web formats")
    func csvExport() async throws {
        let runtime = try CoreRuntime(storage: try FileKeyValueStore(directory: FileManager.default.temporaryDirectory.appendingPathComponent("sg-csv-\(UUID().uuidString)")))
        _ = try await runtime.open()
        _ = try await runtime.run("createProfile", [.object([
            "callUpDate": .string("2026-05-04"), "expectedDischargeDate": .string("2028-02-03"),
        ])])
        _ = try await runtime.run("createServiceEvent", [.object([
            "eventType": .string("ANNUAL_LEAVE"), "startDate": .string("2026-07-01"), "endDate": .string("2026-07-01"),
            "timing": .object(["kind": .string("ALL_DAY"), "dayCount": .number(1)]), "title": .null, "note": .string("쉼표, 포함"),
        ])])
        let events = try JSONDecoder().decode(String.self, from: await runtime.callJSON("exportCsv", ["events", "2026-10-04"]))
        #expect(events.contains("2026-07-01"))
        #expect(events.contains("\"쉼표, 포함\""), "cells with commas are quoted")
        let leave = try JSONDecoder().decode(String.self, from: await runtime.callJSON("exportCsv", ["leave", "2026-10-04"]))
        #expect(leave.split(whereSeparator: \.isNewline).count >= 2, "header + at least one entry (CRLF lines)")
    }
}
