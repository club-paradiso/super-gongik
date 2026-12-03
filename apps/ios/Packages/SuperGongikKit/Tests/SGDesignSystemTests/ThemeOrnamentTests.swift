import SwiftUI
import Testing
@testable import SGDesignSystem

/// Warrior ornaments are tokens that are transparent in the standard theme, so
/// one component draws both themes with the same geometry and the standard
/// theme never shows a Warrior decoration.
@Suite("Warrior ornaments")
struct ThemeOrnamentTests {
    static let ornaments: [SGToken] = [SGColor.ornament, SGColor.ornamentSoft, SGColor.heroOrnament, SGColor.heroHalo,
                                        SGColor.crestEdge, SGColor.crestEdgeSoft]

    @Test("ornaments are invisible in the standard theme", arguments: ornaments)
    func standardIsTransparent(token: SGToken) {
        for dark in [false, true] {
            for highContrast in [false, true] {
                #expect(token.rgb(theme: .standard, dark: dark, highContrast: highContrast).alpha == 0)
            }
        }
    }

    @Test("ornaments are visible in the Warrior theme", arguments: ornaments)
    func warriorIsVisible(token: SGToken) {
        for dark in [false, true] {
            #expect(token.rgb(theme: .warrior, dark: dark).alpha > 0)
            // Increase Contrast keeps the Warrior value rather than falling back.
            #expect(token.rgb(theme: .warrior, dark: dark, highContrast: true).alpha > 0)
        }
    }

    @Test("the gilded hairline stays visible on Warrior plates (non-text, 3:1)")
    func gildedHairline() {
        for dark in [false, true] {
            let ring = SGColor.ornament.rgb(theme: .warrior, dark: dark)
            #expect(RGB.contrast(ring, SGColor.surface.rgb(theme: .warrior, dark: dark)) >= 3)
        }
    }

    @Test("crest corners stay visible on vellum and on a night plate (non-text, 3:1)")
    func crestCorners() {
        // Vellum plate: the Warrior surface of the current appearance.
        for dark in [false, true] {
            let edge = SGColor.crestEdge.rgb(theme: .warrior, dark: dark)
            #expect(RGB.contrast(RGB.over(edge, SGColor.surface.rgb(theme: .warrior, dark: dark)),
                                 SGColor.surface.rgb(theme: .warrior, dark: dark)) >= 3)
        }
        // Night plate: always the Warrior Dark surfaces, in both appearances.
        let edge = SGColor.crestEdge.rgb(theme: .warrior, dark: true)
        for plate in [SGColor.surface, SGColor.surfaceRaised] {
            let fill = plate.rgb(theme: .warrior, dark: true)
            #expect(RGB.contrast(RGB.over(edge, fill), fill) >= 3)
        }
    }

    @Test("a crest plate keeps its two cut corners and stays inside its frame")
    func crestShape() {
        let rect = CGRect(x: 0, y: 0, width: 120, height: 80)
        let path = SGCrestShape(cut: 12).path(in: rect)
        #expect(rect.insetBy(dx: -0.01, dy: -0.01).contains(path.boundingRect))
        // The cut corners are outside the plate, the rounded ones inside.
        #expect(!path.contains(CGPoint(x: 2, y: 2)))
        #expect(!path.contains(CGPoint(x: 118, y: 78)))
        #expect(path.contains(CGPoint(x: 117, y: 3)))
        #expect(path.contains(CGPoint(x: 3, y: 77)))
        // Standard tiles stay rounded rectangles; Warrior tiles are cut.
        let tile = CGRect(x: 0, y: 0, width: 32, height: 32)
        #expect(SGTheme.standard.tileShape(cornerRadius: 9).path(in: tile)
            == RoundedRectangle(cornerRadius: 9, style: .continuous).path(in: tile))
        #expect(!SGTheme.warrior.tileShape(cornerRadius: 9).path(in: tile).contains(CGPoint(x: 1, y: 1)))
    }

    @Test("Warrior light has its own canvas, not the standard one")
    func warriorCanvas() {
        let warrior = SGColor.background.rgb(theme: .warrior, dark: false)
        #expect(warrior != SGColor.background.light)
        // Plates read on the canvas: the surface is lighter than the canvas.
        #expect(SGColor.surface.rgb(theme: .warrior, dark: false).luminance > warrior.luminance)
    }

    @Test("only Warrior shows layout-affecting ornaments and the English world language")
    func themeFlags() {
        #expect(SGTheme.warrior.showsOrnaments && !SGTheme.standard.showsOrnaments)
        #expect(SGTheme.warrior.showsWorldLanguage && !SGTheme.standard.showsWorldLanguage)
    }
}
