import Foundation
import os
import SGCore
import SGFoundation

/// Developer diagnostics. Never pass record content, notes, tokens or
/// imported document text; messages are logged `.private` regardless.
enum AppLog {
    private static let logger = Logger(subsystem: "app.supergongik", category: "app")

    static func error(_ message: String) { logger.error("\(message, privacy: .private)") }
    static func info(_ message: String) { logger.info("\(message, privacy: .private)") }
}

/// User-facing error copy. Raw core, HTTP or JSON errors are never shown;
/// each message says what happened and what is (or is not) affected.
enum ErrorCopy {
    static let startup = "앱을 시작하지 못했어요. 이 기기에 저장된 기록은 그대로 있어요. 앱을 다시 열어 주세요."
    static let storageUnreadable = "이 기기에 저장된 기록을 읽지 못해 앱을 열지 않았어요. 기록은 지우거나 덮어쓰지 않았어요. 기기 잠금을 해제한 뒤 앱을 완전히 닫고 다시 열어 주세요. 계속되면 앱을 삭제하지 마세요. 앱을 삭제하면 기록도 함께 지워져요."
    static let saveFailed = "저장하지 못했어요. 바뀐 내용은 없어요. 다시 시도해 주세요."
    static let readOnly = "새 버전 앱에서 저장한 데이터라 이 버전에서는 바꿀 수 없어요. 앱을 업데이트해 주세요."
    static let payUnavailable = "급여 계산을 불러오지 못했어요. 기록은 그대로 있어요. 다시 시도해 주세요."
    static let projectionFailed = "오늘 화면을 계산하지 못했어요."
    static let projectionFailedDetail = "이 기기에 저장된 기록은 그대로 있어요. 다시 불러와도 같으면 앱을 다시 열어 주세요."
    static let projectionStale = "최신 내용을 불러오지 못했어요. 마지막으로 계산한 화면을 보여 드려요."
    static let payStale = "최신 계산을 불러오지 못했어요. 마지막으로 계산한 결과를 보여 드려요."
}

/// "Today" for the app (Asia/Seoul). DEBUG builds accept `-SGToday 2026-03-14`
/// so screenshot QA and UI tests render the same date as the Figma sample
/// frames (page 52 draws 2026-03-14, D-306); release builds always use the
/// device clock.
enum AppClock {
    static func today(at instant: Date = .now) -> CivilDate {
        #if DEBUG
        if let pinned = pinnedToday { return pinned }
        #endif
        return SeoulClock.today(at: instant)
    }

    #if DEBUG
    static let pinnedToday: CivilDate? = UserDefaults.standard.string(forKey: "SGToday").flatMap { CivilDate($0) }
    #endif
}

enum Formatters {
    static let weekdays = ["일", "월", "화", "수", "목", "금", "토"]

    /// "10.7 (수)"
    static func shortDate(_ date: CivilDate) -> String {
        "\(date.month).\(date.day) (\(weekdays[date.weekday]))"
    }

    /// "2026년 10월 7일 (수)"
    static func longDate(_ date: CivilDate) -> String {
        "\(date.year)년 \(date.month)월 \(date.day)일 (\(weekdays[date.weekday]))"
    }

    /// "2026. 01. 15 (목)" (Stitch hero and ledger dates)
    static func dottedDateWithWeekday(_ date: CivilDate) -> String {
        String(format: "%d. %02d. %02d", date.year, date.month, date.day) + " (\(weekdays[date.weekday]))"
    }

    /// "2026년 10월"
    static func month(_ date: CivilDate) -> String { "\(date.year)년 \(date.month)월" }

    static func won(_ amount: Double) -> String {
        KoreanNumber.won(Int(amount.rounded()))
    }

    static func civilDate(from date: Date) -> CivilDate { SeoulClock.today(at: date) }

    /// Seoul-midnight `Date` for a civil date, for `DatePicker` bindings.
    static func date(from civil: CivilDate) -> Date { SeoulClock.startOfDay(civil) }
}

extension Calendar {
    /// Gregorian calendar in Asia/Seoul, for date pickers.
    static let seoul: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = SeoulClock.timeZone
        calendar.locale = Locale(identifier: "ko_KR")
        return calendar
    }()
}
