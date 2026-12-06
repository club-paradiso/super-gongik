import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// An sRGB color as the HORIZON tokens define it. Kept as numbers (not only as
/// `Color`) so contrast can be verified in tests instead of assumed.
public struct RGB: Hashable, Sendable {
    public let red: Double, green: Double, blue: Double, alpha: Double

    public init(_ hex: UInt32, alpha: Double = 1) {
        red = Double((hex >> 16) & 0xff) / 255
        green = Double((hex >> 8) & 0xff) / 255
        blue = Double(hex & 0xff) / 255
        self.alpha = alpha
    }

    /// WCAG 2.x relative luminance.
    public var luminance: Double {
        func channel(_ c: Double) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
    }

    public static func contrast(_ a: RGB, _ b: RGB) -> Double {
        let (l1, l2) = (max(a.luminance, b.luminance), min(a.luminance, b.luminance))
        return (l1 + 0.05) / (l2 + 0.05)
    }

    public var color: Color { Color(.sRGB, red: red, green: green, blue: blue, opacity: alpha) }

    /// `top` composited over an opaque `base` (source-over), for checking
    /// the contrast of translucent strokes against the surface they sit on.
    public static func over(_ top: RGB, _ base: RGB) -> RGB {
        RGB(red: top.red * top.alpha + base.red * (1 - top.alpha),
            green: top.green * top.alpha + base.green * (1 - top.alpha),
            blue: top.blue * top.alpha + base.blue * (1 - top.alpha))
    }

    init(red: Double, green: Double, blue: Double, alpha: Double = 1) {
        self.red = red
        self.green = green
        self.blue = blue
        self.alpha = alpha
    }
}

/// A semantic token: one value per appearance, with an optional stronger value
/// for Increase Contrast and an optional value for the Warrior theme.
public struct SGToken: Hashable, Sendable {
    public let light: RGB
    public let dark: RGB
    public let lightHighContrast: RGB?
    public let darkHighContrast: RGB?
    /// Warrior theme values (Stitch RPG direction). `nil` keeps the standard value.
    public let warriorLight: RGB?
    public let warriorDark: RGB?
    /// Warrior values for Increase Contrast. Only meaningful with `warrior`.
    public let warriorLightHighContrast: RGB?
    public let warriorDarkHighContrast: RGB?

    public init(_ light: UInt32, _ dark: UInt32, highContrast: (light: UInt32, dark: UInt32)? = nil,
                warrior: (light: UInt32, dark: UInt32)? = nil,
                warriorHighContrast: (light: UInt32, dark: UInt32)? = nil) {
        self.light = RGB(light)
        self.dark = RGB(dark)
        self.lightHighContrast = highContrast.map { RGB($0.light) }
        self.darkHighContrast = highContrast.map { RGB($0.dark) }
        self.warriorLight = warrior.map { RGB($0.light) }
        self.warriorDark = warrior.map { RGB($0.dark) }
        self.warriorLightHighContrast = warriorHighContrast.map { RGB($0.light) }
        self.warriorDarkHighContrast = warriorHighContrast.map { RGB($0.dark) }
    }

    /// A decoration that exists only in the Warrior theme: fully transparent in
    /// the standard theme, so a component draws the same geometry in both.
    public init(warriorOnly warrior: (light: RGB, dark: RGB)) {
        light = RGB(0x000000, alpha: 0)
        dark = light
        lightHighContrast = nil
        darkHighContrast = nil
        warriorLight = warrior.light
        warriorDark = warrior.dark
        warriorLightHighContrast = nil
        warriorDarkHighContrast = nil
    }

    public init(fixed: UInt32, alpha: Double = 1) {
        light = RGB(fixed, alpha: alpha)
        dark = light
        lightHighContrast = nil
        darkHighContrast = nil
        warriorLight = nil
        warriorDark = nil
        warriorLightHighContrast = nil
        warriorDarkHighContrast = nil
    }

    /// The value for one theme, appearance and contrast. Precedence:
    /// 1. the theme's palette (a token without Warrior values uses the
    ///    standard ones in both themes),
    /// 2. within that palette, the Increase Contrast variant when it exists.
    /// So Warrior + Increase Contrast uses Warrior's own high-contrast values,
    /// never a standard value from another palette. `ContrastTests` checks
    /// every combination.
    public func rgb(theme: SGTheme = .standard, dark isDark: Bool, highContrast: Bool = false) -> RGB {
        if theme == .warrior, let value = isDark ? warriorDark : warriorLight {
            if highContrast, let strong = isDark ? warriorDarkHighContrast : warriorLightHighContrast { return strong }
            return value
        }
        if highContrast, let value = isDark ? darkHighContrast : lightHighContrast { return value }
        return isDark ? dark : light
    }

    /// Standard-theme color that follows appearance and Increase Contrast.
    /// Views use `.sg(token)` instead, which also follows the theme.
    public var color: Color {
        let token = self
        #if canImport(UIKit)
        return Color(uiColor: UIColor { traits in
            let value = token.rgb(dark: traits.userInterfaceStyle == .dark, highContrast: traits.accessibilityContrast == .high)
            return UIColor(red: value.red, green: value.green, blue: value.blue, alpha: value.alpha)
        })
        #else
        return Color(nsColor: NSColor(name: nil) { appearance in
            let value = token.rgb(dark: appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua)
            return NSColor(srgbRed: value.red, green: value.green, blue: value.blue, alpha: value.alpha)
        })
        #endif
    }
}

/// HORIZON brand palette, extracted from the official logo (docs/design/horizon.md).
/// Brand colors are identity anchors; screens use the semantic tokens below.
public enum SGBrand {
    public static let midnight = RGB(0x090C1C)
    public static let night = RGB(0x181B42)
    public static let navy = RGB(0x081F68)
    public static let indigo = RGB(0x1E2D78)
    public static let violet = RGB(0x3C348E)
    public static let ivory = RGB(0xFEF1D3)
    public static let sun = RGB(0xFDCF7C)
    public static let ember = RGB(0xFDA870)
    public static let coral = RGB(0xE2686E)
}

/// Semantic color tokens. Light/dark values come from
/// `apps/web/src/app/tokens.css`; high-contrast values are native additions;
/// Warrior values come from the Stitch RPG screens (Figma page 40, mode
/// "Warrior Light/Dark" on page 50). All are verified in `SGDesignSystemTests`.
public enum SGColor {
    // Canvas and surfaces
    public static let background = SGToken(0xF3F4F8, 0x0A0D20, warrior: (0xF4F1FB, 0x090C1C))
    public static let backgroundElevated = SGToken(0xECEEF5, 0x10142C, warrior: (0xECE8F8, 0x0C0F28))
    public static let surface = SGToken(0xFFFFFF, 0x151A35, warrior: (0xFFFFFF, 0x13173D))
    public static let surfaceRaised = SGToken(0xFFFFFF, 0x1C2242, warrior: (0xFFFFFF, 0x1B204E))
    public static let surfaceInteractive = SGToken(0xECEEF6, 0x222A4D, warrior: (0xEEECFF, 0x282D5E))
    public static let border = SGToken(0xDFE2EC, 0x2C3458, highContrast: (0x9AA1BA, 0x5A6390), warrior: (0xDCD5F2, 0x282D5E), warriorHighContrast: (0x8E86C9, 0x5A60A0))
    public static let borderStrong = SGToken(0xC5CADB, 0x3D4671, highContrast: (0x7C84A3, 0x6B75A0), warrior: (0xBEB5E6, 0x3B4178), warriorHighContrast: (0x6F68B0, 0x7077B8))

    // Text
    public static let textPrimary = SGToken(0x111735, 0xF3EFE6, warrior: (0x14173E, 0xFEF1D3))
    public static let textSecondary = SGToken(0x474E6A, 0xC3C8DC, highContrast: (0x2F3552, 0xE0E3EE), warrior: (0x454651, 0xCBD5E1), warriorHighContrast: (0x2E2F3A, 0xE2E8F0))
    public static let textTertiary = SGToken(0x5C6380, 0xA0A8C6, highContrast: (0x3D4462, 0xC9CEE0), warrior: (0x5E5F6B, 0x94A3B8), warriorHighContrast: (0x3E3F4A, 0xCBD5E1))

    // Interaction
    public static let accent = SGToken(0x2740A0, 0xA9B8FF, highContrast: (0x1A2D7C, 0xC6D0FF), warrior: (0x4F48A3, 0xFDCF7C), warriorHighContrast: (0x3A338A, 0xFFE2A8))
    public static let accentSecondary = SGToken(0x4A3FA6, 0xBDB3F5, warrior: (0x000C3F, 0xC7D2FE))
    public static let accentWarm = SGToken(0x8A5200, 0xFDCF7C)
    public static let onAccent = SGToken(0xFFFFFF, 0x0A1030, warrior: (0xFFFFFF, 0x090C1C))
    public static let selectedBackground = SGToken(0xE7EBFB, 0x1F2A5C, warrior: (0xE7E6FF, 0x1E2568))
    public static let selectedBorder = SGToken(0x9DADEA, 0x5D6FC4, warrior: (0x9D97E0, 0xFDCF7C))

    // Feedback — always paired with text or a symbol, never color alone.
    public static let success = SGToken(0x146150, 0x84DCBB)
    public static let successBackground = SGToken(0xE4F3EC, 0x143A33)
    public static let warning = SGToken(0x7D4E05, 0xF5C97F)
    public static let warningBackground = SGToken(0xFFF2DC, 0x372C1D)
    public static let warningBorder = SGToken(0xDCB46F, 0x8B6C40)
    public static let danger = SGToken(0xAD2C43, 0xFFA9B5)
    public static let dangerBackground = SGToken(0xFBE8EC, 0x3F2230)
    public static let dangerBorder = SGToken(0xDC9DAB, 0x9B5D6D)
    public static let info = SGToken(0x22539F, 0xA9C6FF)
    public static let infoBackground = SGToken(0xE7EEFB, 0x1C2E52)

    // Hero: always the night sky, in both appearances.
    public static let heroBackground = SGToken(fixed: 0x0C1446)
    public static let heroForeground = SGToken(fixed: 0xFEF1D3)
    public static let heroForeground2 = SGToken(fixed: 0xD3D8EF)
    public static let heroForeground3 = SGToken(fixed: 0xAAB3D6)
    public static let heroAccent = SGToken(fixed: 0xFDCF7C)
    public static let heroAccentStrong = SGToken(fixed: 0xFDA870)
    public static let heroTrack = SGToken(fixed: 0xD3D8EF, alpha: 0.18)
    /// Stitch hero tag plate ("COUNTDOWN PROTOCOL", tertiary-container 80 %).
    public static let heroTagFill = SGToken(fixed: 0x362400, alpha: 0.8)
    public static let heroLine = SGToken(fixed: 0xD3D8EF, alpha: 0.16)
    /// Hairline that lifts the hero edge off a dark canvas.
    public static let heroBorder = SGToken(fixed: 0xFFFFFF, alpha: 0.08)

    // Warrior ornaments (Figma `ornament`, `ornament/soft`, `hero/ornament`,
    // `hero/halo`). Transparent in the standard theme. Decorative only: they
    // never carry information and VoiceOver never reads them.
    /// Gilded hairline: today ring, sigil accents.
    public static let ornament = SGToken(warriorOnly: (RGB(0xB48A36), RGB(0xB8964F)))
    /// Quiet ornament: icon-tile sigil ring.
    public static let ornamentSoft = SGToken(warriorOnly: (RGB(0xB48A36, alpha: 0.30), RGB(0xFDCF7C, alpha: 0.28)))
    /// Hero crest frame and progress quarter markers (the hero is always dark).
    public static let heroOrnament = SGToken(warriorOnly: (RGB(0xFDCF7C, alpha: 0.40), RGB(0xFDCF7C, alpha: 0.40)))
    /// Hero halo arcs. Not drawn on iOS since Warrior v2 (they ran behind
    /// badges on card-sized heroes); kept because the Figma variable and the
    /// web token `--hero-halo` still exist.
    public static let heroHalo = SGToken(warriorOnly: (RGB(0xFDCF7C, alpha: 0.16), RGB(0xFDCF7C, alpha: 0.16)))
    /// Gilded cut corners of a crest plate (`SGCrestFrame`, `SGSigil`): bronze
    /// on vellum, gold on a night plate. Web `--crest-edge`.
    public static let crestEdge = SGToken(warriorOnly: (RGB(0xB48A36), RGB(0xFDCF7C, alpha: 0.9)))
    /// Hairline around a crest plate. Web `--crest-edge-soft`.
    public static let crestEdgeSoft = SGToken(warriorOnly: (RGB(0xB48A36, alpha: 0.45), RGB(0xFDCF7C, alpha: 0.32)))
}

/// A token as a shape style. Resolves per view from the environment: theme
/// (`\.sgTheme`), appearance and Increase Contrast.
public struct SGStyle: ShapeStyle, Sendable {
    let token: SGToken

    public func resolve(in environment: EnvironmentValues) -> Color {
        let value = token.rgb(
            theme: environment.sgTheme,
            dark: environment.colorScheme == .dark,
            highContrast: environment.colorSchemeContrast == .increased)
        return Color(.sRGB, red: value.red, green: value.green, blue: value.blue, opacity: value.alpha)
    }
}

public extension ShapeStyle where Self == SGStyle {
    static func sg(_ token: SGToken) -> SGStyle { SGStyle(token: token) }
}
