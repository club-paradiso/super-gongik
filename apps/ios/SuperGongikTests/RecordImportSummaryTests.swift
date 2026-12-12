import Foundation
import Testing
@testable import SuperGongik

/// 기관 기록 가져오기: rows that meet records already stored are summed up
/// above the list, and duplicates cannot be switched on (web panel parity).
@Suite("Record import clash summary")
struct RecordImportSummaryTests {
    private func statuses(_ json: String) throws -> [String: RecordImportView.RowStatus] {
        try JSONDecoder().decode([String: RecordImportView.RowStatus].self, from: Data(json.utf8))
    }

    @Test("no summary when every row is new")
    func allNew() throws {
        let rows = try statuses(#"{"1":{"decision":"NEW","message":null}}"#)
        #expect(RecordImportView.clashSummary(rows) == nil)
    }

    @Test("duplicates and conflicts are counted separately")
    func counts() throws {
        let rows = try statuses("""
        {"1":{"decision":"DUPLICATE_IMPORT","message":"이미 가져온 기록"},
         "2":{"decision":"DUPLICATE_CONTENT","message":"같은 기록이 이미 있음"},
         "3":{"decision":"CONFLICT","message":"기존 휴가와 겹침"},
         "4":{"decision":"NEW","message":null}}
        """)
        let summary = try #require(RecordImportView.clashSummary(rows))
        #expect(summary.title == "저장된 기록과 겹치는 행이 3개 있어요.")
        #expect(summary.message.contains("이미 저장된 기록 2행"))
        #expect(summary.message.contains("겹치는 1행"))
        #expect(RecordImportView.isDuplicate(rows["1"]))
        #expect(RecordImportView.isDuplicate(rows["2"]))
        #expect(!RecordImportView.isDuplicate(rows["3"]), "a conflict stays selectable after the user checks it")
    }

    @Test("hour-unit amounts read like the ledger")
    func minutes() {
        #expect(RecordImportView.minutesText(90) == "1시간 30분")
        #expect(RecordImportView.minutesText(240) == "4시간")
        #expect(RecordImportView.minutesText(30) == "30분")
    }
}
