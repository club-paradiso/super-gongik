import SwiftUI

/// Standard operational surface: flat, 1 pt border, card radius.
///
/// `plate` turns the card into a Warrior crest plate (`SGPlate`) for the
/// summary surfaces that carry the theme; without it the card keeps the
/// rounded surface in both themes, which is what forms, ledgers and pay
/// statements use. The standard theme draws the same card either way.
public struct SGCard<Content: View>: View {
    private let padding: CGFloat
    private let plate: SGPlateTone?
    private let content: Content

    public init(padding: CGFloat = SGSpacing.md, plate: SGPlateTone? = nil, @ViewBuilder content: () -> Content) {
        self.padding = padding
        self.plate = plate
        self.content = content()
    }

    public var body: some View {
        if let plate {
            content
                .padding(padding)
                .frame(maxWidth: .infinity, alignment: .leading)
                .sgPlate(cornerRadius: SGRadius.card, tone: plate, border: true)
                .sgShadow(.small)
        } else {
            content
                .padding(padding)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.sg(SGColor.surface), in: RoundedRectangle(cornerRadius: SGRadius.card, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: SGRadius.card, style: .continuous)
                        .strokeBorder(.sg(SGColor.border), lineWidth: 1))
                .sgShadow(.small)
                .sgWarriorFrame(cornerRadius: SGRadius.card, emphasis: 0.7)
        }
    }
}

public struct SGPrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(SGTypography.bodyStrong)
            .foregroundStyle(.sg(SGColor.onAccent))
            .frame(maxWidth: .infinity, minHeight: SGSize.primaryControl)
            .padding(.horizontal, SGSpacing.md)
            .background(.sg(SGColor.accent), in: RoundedRectangle(cornerRadius: SGRadius.control, style: .continuous))
            .opacity(isEnabled ? (configuration.isPressed ? 0.85 : 1) : 0.45)
            .contentShape(Rectangle())
    }
}

public struct SGSecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(SGTypography.bodyStrong)
            .foregroundStyle(.sg(SGColor.accent))
            .frame(maxWidth: .infinity, minHeight: SGSize.control)
            .padding(.horizontal, SGSpacing.md)
            .background(.sg(SGColor.surfaceInteractive), in: RoundedRectangle(cornerRadius: SGRadius.control, style: .continuous))
            .opacity(isEnabled ? (configuration.isPressed ? 0.8 : 1) : 0.45)
            .contentShape(Rectangle())
    }
}

/// Destructive action (delete, reset). Only after a confirmation step; the
/// label says what is lost, never only "삭제".
public struct SGDestructiveButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(SGTypography.bodyStrong)
            .foregroundStyle(.sg(SGColor.danger))
            .frame(maxWidth: .infinity, minHeight: SGSize.control)
            .padding(.horizontal, SGSpacing.md)
            .background(.sg(SGColor.dangerBackground), in: RoundedRectangle(cornerRadius: SGRadius.control, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: SGRadius.control, style: .continuous).strokeBorder(.sg(SGColor.dangerBorder)))
            .opacity(isEnabled ? (configuration.isPressed ? 0.8 : 1) : 0.45)
            .contentShape(Rectangle())
    }
}

/// Status tone. Every use pairs the tone with text and a symbol.
public enum SGTone: Sendable {
    case info, success, warning, danger, neutral

    public var foreground: SGToken {
        switch self {
        case .info: SGColor.info
        case .success: SGColor.success
        case .warning: SGColor.warning
        case .danger: SGColor.danger
        case .neutral: SGColor.textSecondary
        }
    }

    public var background: SGToken {
        switch self {
        case .info: SGColor.infoBackground
        case .success: SGColor.successBackground
        case .warning: SGColor.warningBackground
        case .danger: SGColor.dangerBackground
        case .neutral: SGColor.surfaceInteractive
        }
    }

    public var symbol: String {
        switch self {
        case .info: "info.circle.fill"
        case .success: "checkmark.circle.fill"
        case .warning: "exclamationmark.triangle.fill"
        case .danger: "xmark.octagon.fill"
        case .neutral: "circle.dashed"
        }
    }
}

/// Inline notice: symbol + text on a tinted surface.
public struct SGNotice: View {
    let tone: SGTone
    let title: String
    let message: String?

    public init(_ tone: SGTone, title: String, message: String? = nil) {
        self.tone = tone
        self.title = title
        self.message = message
    }

    public var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: SGSpacing.sm) {
            Image(systemName: tone.symbol)
                .foregroundStyle(.sg(tone.foreground))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: SGSpacing.xxs) {
                Text(title).font(SGTypography.label).foregroundStyle(.sg(SGColor.textPrimary))
                if let message {
                    Text(message).font(SGTypography.caption).foregroundStyle(.sg(SGColor.textSecondary))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(SGSpacing.sm)
        .background(.sg(tone.background), in: RoundedRectangle(cornerRadius: SGRadius.control, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// The warm progress bar (ivory → sun → ember → coral), used only for
/// service progress: "warm colors mark value, not decoration".
///
/// The Warrior theme adds quarter markers at the core's percent milestones
/// (`PERCENT_MILESTONES` 25/50/75 in `packages/domain`). They are drawn in
/// `SGColor.heroOrnament`, which is transparent in the standard theme, and
/// carry no information the percentage beside the bar does not already give.
public struct SGProgressBar: View {
    let fraction: Double
    let height: CGFloat
    let track: SGToken
    let markers: Bool
    let style: Style

    /// `ember`: the HORIZON sunset fill. `horizon`: Stitch Civic Codex's
    /// "Horizon Gauge" (lavender → gold → ivory on a translucent inset
    /// track, no quarter marks).
    public enum Style: Sendable { case ember, horizon }

    /// Quarter milestones, as fractions.
    static let markerFractions: [Double] = [0.25, 0.5, 0.75]

    public init(fraction: Double, height: CGFloat = 8, track: SGToken = SGColor.heroTrack, markers: Bool = true,
                style: Style = .ember) {
        self.fraction = min(1, max(0, fraction))
        self.height = height
        self.track = track
        self.markers = markers && style == .ember
        self.style = style
    }

    private var stops: [Gradient.Stop] {
        switch style {
        case .ember:
            [.init(color: SGBrand.ivory.color, location: 0),
             .init(color: SGBrand.sun.color, location: 0.55),
             .init(color: SGBrand.ember.color, location: 0.82),
             .init(color: SGBrand.coral.color, location: 1)]
        case .horizon:
            [.init(color: RGB(0xE3DFFF).color, location: 0),
             .init(color: RGB(0xFFDEA7).color, location: 0.5),
             .init(color: RGB(0xFEF1D3).color, location: 1)]
        }
    }

    public var body: some View {
        if style == .horizon {
            bar(height - 4)
                .padding(2)
                .background(Color.white.opacity(0.2), in: Capsule())
                .frame(height: height)
                .accessibilityHidden(true)
        } else {
            bar(height)
        }
    }

    private func bar(_ height: CGFloat) -> some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                if style == .ember { Capsule().fill(.sg(track)) }
                Capsule()
                    .fill(LinearGradient(stops: stops, startPoint: .leading, endPoint: .trailing))
                    // The gradient spans the full track and is revealed by
                    // the fill, so coral appears only near the end.
                    .frame(width: proxy.size.width)
                    .mask(alignment: .leading) {
                        Capsule().frame(width: max(height, proxy.size.width * fraction))
                    }
                    .opacity(fraction == 0 ? 0 : 1)
                if markers {
                    ForEach(Self.markerFractions, id: \.self) { marker in
                        Rectangle()
                            .fill(.sg(SGColor.heroOrnament))
                            .frame(width: 2, height: height)
                            .offset(x: proxy.size.width * marker - 1)
                    }
                }
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}

/// Night-sky hero background (the logo's sky): navy base, violet depth at the
/// top trailing corner, one restrained warm horizon at the bottom leading edge.
/// The Warrior theme deepens the sky and warms the horizon (Stitch
/// `super_gongik_master_synthesis`); both stay gradients only, no imagery.
public struct SGHeroBackground: View {
    let celebrate: Bool
    let stars: Bool
    @Environment(\.sgTheme) private var theme

    /// `stars`: Warrior's twinkling stars. Off by default: on card-sized
    /// heroes (급여, 내 정보, 한눈에 보기) the stars landed on badges and
    /// labels. Full-bleed backdrops with a clear sky ask for them.
    public init(celebrate: Bool = false, stars: Bool = false) {
        self.celebrate = celebrate
        self.stars = stars
    }

    public var body: some View {
        switch theme {
        case .standard:
            ZStack {
                LinearGradient(
                    colors: [RGB(0x0B2275).color, RGB(0x0E1752).color, RGB(0x151A45).color],
                    startPoint: UnitPoint(x: 0.25, y: 0), endPoint: UnitPoint(x: 0.75, y: 1))
                RadialGradient(
                    colors: [SGBrand.violet.color.opacity(0.55), .clear],
                    center: UnitPoint(x: 1, y: 0), startRadius: 0, endRadius: 260)
                RadialGradient(
                    colors: [SGBrand.ember.color.opacity(celebrate ? 0.42 : 0.30), SGBrand.coral.color.opacity(0.12), .clear],
                    center: UnitPoint(x: 0.12, y: 1.18), startRadius: 0, endRadius: 320)
            }
        case .warrior:
            ZStack {
                LinearGradient(
                    colors: [RGB(0x000C3F).color, RGB(0x081F68).color, RGB(0x14173E).color],
                    startPoint: .top, endPoint: .bottom)
                RadialGradient(
                    colors: [RGB(0x5952AD).color.opacity(0.6), .clear],
                    center: UnitPoint(x: 0.85, y: 0.05), startRadius: 0, endRadius: 280)
                // Warm horizon, kept low: at 36 % it washed the lower half of
                // card-sized heroes (내 정보, 급여) into a muddy mauve.
                RadialGradient(
                    colors: [RGB(0xFFDEA7).color.opacity(celebrate ? 0.34 : 0.18), SGBrand.ember.color.opacity(0.08), .clear],
                    center: UnitPoint(x: 0.5, y: 1.3), startRadius: 0, endRadius: 300)
                // No halo arcs: on card-sized heroes (급여, 내 정보) they ran
                // behind badges and stat tiles and read as cracks. The crest
                // plate's cut corners carry the ornament instead.
                // Twinkling stars (Stitch dark HUD); still with Reduce Motion.
                if stars {
                    SGStarfield()
                        .mask(LinearGradient(colors: [.black, .black, .clear], startPoint: .top, endPoint: .bottom))
                }
            }
        }
    }
}

/// The Warrior hero's crest: a gilded hairline inset inside a hero-shaped
/// container. Draws nothing in the standard theme. Overlay it on a hero card;
/// full-screen hero backgrounds (onboarding, privacy lock) do not use it.
public struct SGHeroCrest: View {
    let cornerRadius: CGFloat
    let topRadius: CGFloat?
    @Environment(\.sgTheme) private var theme

    /// `topRadius`: the radius of the two top corners when it differs from
    /// the bottom (0 for a full-bleed hero that is square at the top; the
    /// rounded top corners of a full crest used to cross the hero's pills).
    public init(cornerRadius: CGFloat = SGRadius.hero, topRadius: CGFloat? = nil) {
        self.cornerRadius = cornerRadius
        self.topRadius = topRadius
    }

    public var body: some View {
        if theme.showsOrnaments {
            let bottom = cornerRadius - SGSpacing.iconGap
            let top = topRadius.map { max(0, $0 - SGSpacing.iconGap) } ?? bottom
            UnevenRoundedRectangle(topLeadingRadius: top, bottomLeadingRadius: bottom,
                                   bottomTrailingRadius: bottom, topTrailingRadius: top, style: .continuous)
                .strokeBorder(.sg(SGColor.heroOrnament), lineWidth: 1)
                .padding(SGSpacing.iconGap)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

/// Section header used above grouped content.
///
/// `eyebrow` is the optional world-language tag from the Stitch direction
/// ("AGENDA", "SUPPLY"). It is flavor, not information: shown only in the
/// Warrior theme, after the Korean title, smaller and quieter, and VoiceOver
/// skips it.
public struct SGSectionHeader: View {
    let title: String
    let detail: String?
    let eyebrow: String?
    @Environment(\.sgTheme) private var theme
    @ScaledMetric(relativeTo: .headline) private var bannerHeight: CGFloat = 16

    public init(_ title: String, detail: String? = nil, eyebrow: String? = nil) {
        self.title = title
        self.detail = detail
        self.eyebrow = eyebrow
    }

    public var body: some View {
        // Captured as a value: alignment closures are Sendable.
        let bannerDrop = bannerHeight * 0.18
        HStack(alignment: .firstTextBaseline, spacing: SGSpacing.xs) {
            if theme.showsOrnaments {
                // Warrior banner bar. Aligned to the title's first baseline so
                // a wrapped title keeps the bar beside its first line.
                Capsule()
                    .fill(.sg(SGColor.accent))
                    .frame(width: 3, height: bannerHeight)
                    .alignmentGuide(.firstTextBaseline) { $0[.bottom] - bannerDrop }
                    .accessibilityHidden(true)
            }
            Text(title).font(SGTypography.cardTitle).foregroundStyle(.sg(SGColor.textPrimary))
                .accessibilityAddTraits(.isHeader)
            if let eyebrow { SGWorldEyebrow(eyebrow) }
            Spacer(minLength: SGSpacing.xs)
            if let detail {
                Text(detail).font(SGTypography.caption).foregroundStyle(.sg(SGColor.textTertiary))
            }
        }
    }
}
