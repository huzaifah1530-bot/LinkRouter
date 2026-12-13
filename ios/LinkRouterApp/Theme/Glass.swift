import SwiftUI

/// Liquid Glass surfaces (same approach as the Vela app). On iOS 26+ this uses
/// Apple's `glassEffect`; older systems get a material fallback.
/// The iOS 26 branch is gated on `#if compiler(>=6.2)` because the API only
/// exists in the iOS 26 SDK.
struct LiquidGlassBackground: ViewModifier {
    var cornerRadius: CGFloat
    var interactive: Bool

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
    }

    @ViewBuilder
    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            if interactive {
                content.glassEffect(.regular.interactive(), in: .rect(cornerRadius: cornerRadius))
            } else {
                content.glassEffect(.regular, in: .rect(cornerRadius: cornerRadius))
            }
        } else {
            fallback(content)
        }
        #else
        fallback(content)
        #endif
    }

    @ViewBuilder
    private func fallback(_ content: Content) -> some View {
        content.background(
            shape
                .fill(.ultraThinMaterial)
                .overlay(shape.stroke(Color.primary.opacity(0.12), lineWidth: 1))
        )
    }
}

extension View {
    /// Glass surface for cards, pills and floating controls.
    func lrGlass(cornerRadius: CGFloat = 22, interactive: Bool = false) -> some View {
        modifier(LiquidGlassBackground(cornerRadius: cornerRadius, interactive: interactive))
    }
}

enum LRTheme {
    static let accent = Color(red: 0.25, green: 0.52, blue: 1.0)
    static let success = Color.green
    static let warning = Color.orange

    static func color(hex: String?) -> Color {
        guard let hex, hex.count == 7, hex.hasPrefix("#"), let value = UInt32(hex.dropFirst(), radix: 16) else { return accent }
        return Color(
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255
        )
    }
}
