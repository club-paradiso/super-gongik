import SwiftUI

// Warrior v2 · "야간 문장판" (night crest plates).
//
// The first Warrior passes changed colour and added hairlines, so Warrior
// Light still read as the standard theme with a gold edge. This file changes
// the *shape* of the theme's summary surfaces instead:
//
// - `SGCrestShape`: a plate with two cut corners (top leading, bottom
//   trailing), the silhouette of every Warrior summary card;
// - `sgPlate`: a card surface — a night-sky plate (Stitch dark HUD) or a
//   vellum plate, with gilded cut corners;
// - `sgHeroPlate`: the same silhouette for cards that already draw the hero sky;
// - `SGPennant`, `SGRibbonShape`: flag-shaped section marks and world tags;
// - `SGSigil`: a shield-shaped icon tile.
//
// Every one of them draws exactly what the screen drew before in the
// standard theme (same rounded rectangle, same fill, same border), and none
// of them moves: nothing here needs a Reduce Motion branch. They are shapes
// behind content, never behind a line of text, and VoiceOver never sees them.

/// A rectangle whose top-leading and bottom-trailing corners are cut at 45°;
/// the other two keep a small radius. `cut` is the length removed from each
/// edge at a cut corner.
public struct SGCrestShape: InsettableShape {
    public var cut: CGFloat
    public var radius: CGFloat
    var insetAmount: CGFloat = 0

    public init(cut: CGFloat, radius: CGFloat = 4) {
        self.cut = cut
        self.radius = radius
    }

    public func path(in rect: CGRect) -> Path {
        let r = rect.insetBy(dx: insetAmount, dy: insetAmount)
        guard r.width > 0, r.height > 0 else { return Path() }
        let limit = min(r.width, r.height) / 2
        // Insetting a 45° cut by d shortens it by d·(2 − √2).
        let c = max(0, min(cut - insetAmount * 0.586, limit))
        let k = max(0, min(radius - insetAmount, limit))
        var path = Path()
        path.move(to: CGPoint(x: r.minX + c, y: r.minY))
        path.addLine(to: CGPoint(x: r.maxX - k, y: r.minY))
        path.addArc(tangent1End: CGPoint(x: r.maxX, y: r.minY), tangent2End: CGPoint(x: r.maxX, y: r.minY + k), radius: k)
        path.addLine(to: CGPoint(x: r.maxX, y: r.maxY - c))
        path.addLine(to: CGPoint(x: r.maxX - c, y: r.maxY))
        path.addLine(to: CGPoint(x: r.minX + k, y: r.maxY))
        path.addArc(tangent1End: CGPoint(x: r.minX, y: r.maxY), tangent2End: CGPoint(x: r.minX, y: r.maxY - k), radius: k)
        path.addLine(to: CGPoint(x: r.minX, y: r.minY + c))
        path.closeSubpath()
        return path
    }

    public func inset(by amount: CGFloat) -> SGCrestShape {
        var shape = self
        shape.insetAmount += amount
        return shape
    }

    /// The cut that matches a rounded card of `cornerRadius`.
    public static func cut(for cornerRadius: CGFloat) -> CGFloat { (cornerRadius * 0.85).rounded() }
}

/// Only the two cut edges of `SGCrestShape`, for the gilded corner strokes.
struct SGCrestCorners: Shape {
    let cut: CGFloat

    func path(in rect: CGRect) -> Path {
        let c = min(cut, min(rect.width, rect.height) / 2)
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.minY + c))
        path.addLine(to: CGPoint(x: rect.minX + c, y: rect.minY))
        path.move(to: CGPoint(x: rect.maxX, y: rect.maxY - c))
        path.addLine(to: CGPoint(x: rect.maxX - c, y: rect.maxY))
        return path
    }
}

public extension SGTheme {
    /// The silhouette of a small filled tile (a selected day, a tab plate, a
    /// quick-record button): a rounded rectangle in the standard theme, a
    /// crest plate in Warrior.
    func tileShape(cornerRadius: CGFloat) -> AnyShape {
        switch self {
        case .standard: AnyShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        case .warrior: AnyShape(SGCrestShape(cut: SGCrestShape.cut(for: cornerRadius) * 0.7, radius: 3))
        }
    }
}

/// The gilded edge of a crest plate: a hairline around the plate and a
/// heavier stroke on its two cut corners. Decorative.
struct SGCrestFrame: View {
    let cut: CGFloat
    let emphasis: Double
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        ZStack {
            SGCrestShape(cut: cut).strokeBorder(.sg(SGColor.crestEdgeSoft), lineWidth: 1)
            SGCrestCorners(cut: cut)
                .stroke(.sg(SGColor.crestEdge), style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .padding(1)
        }
        .opacity(contrast == .increased ? 1 : min(1, 0.8 * emphasis + 0.2))
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// How a plate is filled in the Warrior theme.
public enum SGPlateTone: Sendable {
    /// The night sky (Stitch dark HUD) in both appearances: summary surfaces.
    case night
    /// The theme's own surface: lists of records that sit on the canvas.
    case vellum
}

/// A card surface. Standard: the rounded surface the screens always drew
/// (optionally with the 1 pt border). Warrior: a crest plate with gilded cut
/// corners; a `night` plate also switches its content to the dark palette, so
/// every token inside it resolves to the tested Warrior Dark value.
public struct SGPlate: ViewModifier {
    let cornerRadius: CGFloat
    let tone: SGPlateTone
    let border: Bool
    let emphasis: Double
    @Environment(\.sgTheme) private var theme
    @Environment(\.colorScheme) private var colorScheme

    public func body(content: Content) -> some View {
        switch theme {
        case .standard:
            content
                .background(.sg(SGColor.surface), in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                .overlay {
                    if border {
                        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                            .strokeBorder(.sg(SGColor.border), lineWidth: 1)
                    }
                }
        case .warrior:
            let cut = SGCrestShape.cut(for: cornerRadius)
            let night = tone == .night
            content
                .background {
                    if night {
                        SGNightPlateFill().clipShape(SGCrestShape(cut: cut))
                    } else {
                        SGCrestShape(cut: cut).fill(.sg(SGColor.surface))
                    }
                }
                .overlay { SGCrestFrame(cut: cut, emphasis: emphasis) }
                .environment(\.colorScheme, night ? .dark : colorScheme)
                .contentShape(SGCrestShape(cut: cut))
        }
    }
}

/// The night plate's fill: the Warrior Dark raised surface settling into the
/// surface, with a faint violet lift at the top trailing corner. Flat enough
/// that text contrast is the tested `surface` / `surfaceRaised` contrast.
struct SGNightPlateFill: View {
    var body: some View {
        let top = SGColor.surfaceRaised.rgb(theme: .warrior, dark: true).color
        let bottom = SGColor.surface.rgb(theme: .warrior, dark: true).color
        LinearGradient(colors: [top, bottom], startPoint: .top, endPoint: .bottom)
    }
}

public extension View {
    /// Card surface for a summary or a record row (`SGPlate`). Replaces
    /// `.background(surface, in: RoundedRectangle)`; shadows stay with the caller.
    func sgPlate(cornerRadius: CGFloat, tone: SGPlateTone = .night, border: Bool = false, emphasis: Double = 1) -> some View {
        modifier(SGPlate(cornerRadius: cornerRadius, tone: tone, border: border, emphasis: emphasis))
    }

    /// For a card that already draws a dark hero background: clips it to the
    /// rounded card (standard, with the optional hero hairline) or to the
    /// crest plate with gilded corners (Warrior).
    func sgHeroPlate(cornerRadius: CGFloat, border: Bool = true) -> some View {
        modifier(SGHeroPlate(cornerRadius: cornerRadius, border: border))
    }
}

public struct SGHeroPlate: ViewModifier {
    let cornerRadius: CGFloat
    let border: Bool
    @Environment(\.sgTheme) private var theme

    public func body(content: Content) -> some View {
        switch theme {
        case .standard:
            content
                .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                .overlay {
                    if border {
                        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                            .strokeBorder(.sg(SGColor.heroBorder))
                    }
                }
        case .warrior:
            let cut = SGCrestShape.cut(for: cornerRadius)
            content
                .clipShape(SGCrestShape(cut: cut, radius: 6))
                .overlay { SGCrestFrame(cut: cut, emphasis: 1.2).environment(\.colorScheme, .dark) }
        }
    }
}

// MARK: Pennant and ribbon

/// A small swallow-tailed flag: the Warrior section mark.
public struct SGPennantShape: Shape {
    public init() {}

    public func path(in rect: CGRect) -> Path {
        let notch = rect.height * 0.28
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY - notch))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
        path.closeSubpath()
        return path
    }
}

/// A tag with a V notch cut into its trailing edge: the Warrior world tag.
public struct SGRibbonShape: InsettableShape {
    var insetAmount: CGFloat = 0
    public init() {}

    public func path(in rect: CGRect) -> Path {
        let r = rect.insetBy(dx: insetAmount, dy: insetAmount)
        let notch = min(r.height * 0.32, r.width / 4)
        var path = Path()
        path.move(to: CGPoint(x: r.minX, y: r.minY))
        path.addLine(to: CGPoint(x: r.maxX, y: r.minY))
        path.addLine(to: CGPoint(x: r.maxX - notch, y: r.midY))
        path.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
        path.addLine(to: CGPoint(x: r.minX, y: r.maxY))
        path.closeSubpath()
        return path
    }

    public func inset(by amount: CGFloat) -> SGRibbonShape {
        var shape = self
        shape.insetAmount += amount
        return shape
    }
}

/// Section header for a summary section: a mark, the Korean title, the
/// decorative world tag (Warrior) and an optional trailing control.
/// Standard: a short accent bar, as before. Warrior: a gilded pennant.
public struct SGBannerHeader<Trailing: View>: View {
    let title: String
    let world: String?
    let trailing: Trailing
    @Environment(\.sgTheme) private var theme

    public init(_ title: String, world: String? = nil, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.world = world
        self.trailing = trailing()
    }

    public var body: some View {
        HStack(spacing: 6) {
            mark.accessibilityHidden(true)
            Text(title)
                .font(SGTypography.title3)
                .foregroundStyle(.sg(SGColor.textPrimary))
                .accessibilityAddTraits(.isHeader)
                .layoutPriority(1)
            if let world { SGWorldTag(world) }
            Spacer(minLength: SGSpacing.xs)
            trailing
        }
    }

    @ViewBuilder
    private var mark: some View {
        switch theme {
        case .standard:
            Capsule().fill(.sg(SGColor.accent)).frame(width: 4, height: 15)
        case .warrior:
            SGPennantShape()
                .fill(LinearGradient(colors: [SGGlow.gold, SGGlow.amber], startPoint: .top, endPoint: .bottom))
                .overlay(SGPennantShape().stroke(.sg(SGColor.ornament), lineWidth: 0.75))
                .frame(width: 9, height: 17)
        }
    }
}

public extension SGBannerHeader where Trailing == EmptyView {
    init(_ title: String, world: String? = nil) {
        self.init(title, world: world) { EmptyView() }
    }
}

// MARK: Sigil

/// A heater shield: flat top, straight sides, a pointed base.
public struct SGShieldShape: InsettableShape {
    var insetAmount: CGFloat = 0
    public init() {}

    public func path(in rect: CGRect) -> Path {
        let r = rect.insetBy(dx: insetAmount, dy: insetAmount)
        let corner = r.width * 0.16
        let shoulder = r.minY + r.height * 0.56
        var path = Path()
        path.move(to: CGPoint(x: r.minX + corner, y: r.minY))
        path.addLine(to: CGPoint(x: r.maxX - corner, y: r.minY))
        path.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY + corner), control: CGPoint(x: r.maxX, y: r.minY))
        path.addLine(to: CGPoint(x: r.maxX, y: shoulder))
        path.addQuadCurve(to: CGPoint(x: r.midX, y: r.maxY), control: CGPoint(x: r.maxX, y: r.maxY - r.height * 0.12))
        path.addQuadCurve(to: CGPoint(x: r.minX, y: shoulder), control: CGPoint(x: r.minX, y: r.maxY - r.height * 0.12))
        path.addLine(to: CGPoint(x: r.minX, y: r.minY + corner))
        path.addQuadCurve(to: CGPoint(x: r.minX + corner, y: r.minY), control: CGPoint(x: r.minX, y: r.minY))
        path.closeSubpath()
        return path
    }

    public func inset(by amount: CGFloat) -> SGShieldShape {
        var shape = self
        shape.insetAmount += amount
        return shape
    }
}

/// The plate behind a tile's icon. Standard: the tinted rounded square.
/// Warrior: a shield with a gilded edge; the icon sits a little higher so it
/// stays in the shield's body.
public struct SGSigil<Icon: View>: View {
    let side: CGFloat
    let cornerRadius: CGFloat
    let fill: SGToken
    let icon: Icon
    @Environment(\.sgTheme) private var theme

    public init(side: CGFloat, cornerRadius: CGFloat = SGRadius.small, fill: SGToken = SGColor.surfaceInteractive,
                @ViewBuilder icon: () -> Icon) {
        self.side = side
        self.cornerRadius = cornerRadius
        self.fill = fill
        self.icon = icon()
    }

    public var body: some View {
        switch theme {
        case .standard:
            icon
                .frame(width: side, height: side)
                .background(.sg(fill), in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        case .warrior:
            icon
                .offset(y: -side * 0.05)
                .frame(width: side, height: side * 1.08)
                .background(.sg(fill), in: SGShieldShape())
                .overlay(SGShieldShape().strokeBorder(.sg(SGColor.crestEdge), lineWidth: 1).accessibilityHidden(true))
        }
    }
}
