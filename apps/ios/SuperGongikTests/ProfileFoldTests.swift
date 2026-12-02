import Testing
@testable import SuperGongik

/// 복무 설정 folds 기관·중식비·교통비·화면 설정 to one summary row each. An
/// empty answer, a deep link and a refused field must still open the section.
@Suite("Profile folding")
struct ProfileFoldTests {
    @Test("empty answers start open, answered ones folded")
    func emptyAnswersOpen() {
        var draft = ProfileEditView.Draft()
        #expect(ProfileEditView.initiallyExpanded(draft, focus: nil) == [.institution, .transport])
        draft.institution = "서울특별시 성북구"
        draft.commute = "0"
        #expect(ProfileEditView.initiallyExpanded(draft, focus: nil).isEmpty, "a 0 won fare (walking) is an answer")
    }

    @Test("a deep link opens its section; unfoldable sections are not tracked")
    func focusOpens() {
        var draft = ProfileEditView.Draft()
        draft.institution = "경기도교육청"
        draft.commute = "2900"
        #expect(ProfileEditView.initiallyExpanded(draft, focus: .transport) == [.transport])
        #expect(ProfileEditView.initiallyExpanded(draft, focus: .priorService).isEmpty)
    }

    @Test("a refused field maps to the folded section that holds it")
    func issueOpensSection() {
        #expect(ProfileEditView.section(forField: "defaultCommuteCost") == .transport)
        #expect(ProfileEditView.section(forField: "residenceRegion") == .transport)
        #expect(ProfileEditView.section(forField: "defaultMealAllowanceOverride") == .meal)
        #expect(ProfileEditView.section(forField: "institutionName") == .institution)
        #expect(ProfileEditView.section(forField: "callUpDate") == nil)
        #expect(ProfileEditView.section(forField: nil) == nil)
    }
}
