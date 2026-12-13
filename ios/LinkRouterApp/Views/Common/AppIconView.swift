import SwiftUI
import UIKit

/// App tile: a coloured rounded square with an SF Symbol (or the first letter),
/// like the icons in the Settings app. LinkRouter can't read other apps' icons.
struct AppIconView: View {
    var symbol: String?
    var color: String?
    var name: String
    var size: CGFloat = 44

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
        ZStack {
            shape.fill(LRTheme.color(hex: color).gradient)
            if let symbol, !symbol.isEmpty, UIImage(systemName: symbol) != nil {
                Image(systemName: symbol)
                    .font(.system(size: size * 0.46, weight: .semibold))
                    .foregroundStyle(.white)
            } else {
                Text(String(name.prefix(1)).uppercased())
                    .font(.system(size: size * 0.48, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

extension AppIconView {
    init(profile: RoutingProfile, size: CGFloat = 44) {
        self.init(symbol: profile.app.symbol, color: profile.app.color, name: profile.name, size: size)
    }
}

/// Settings-style row icon (29 pt coloured square).
struct SettingsIcon: View {
    let symbol: String
    let color: Color

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 29, height: 29)
            .background(color.gradient, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .accessibilityHidden(true)
    }
}

struct SettingsRow: View {
    let title: String
    let symbol: String
    let color: Color
    var value: String? = nil

    var body: some View {
        HStack(spacing: 12) {
            SettingsIcon(symbol: symbol, color: color)
            Text(title)
            Spacer(minLength: 8)
            if let value {
                Text(value).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Small coloured capsule label ("Verified", "AI", "Off").
struct Badge: View {
    let text: String
    var color: Color = .secondary

    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .foregroundStyle(color)
            .background(color.opacity(0.15), in: Capsule())
    }
}

/// Symbols offered when creating a custom app.
enum AppSymbols {
    static let choices = [
        "app.fill", "play.rectangle.fill", "music.note", "bubble.left.and.bubble.right.fill", "camera.fill",
        "gamecontroller.fill", "tv.fill", "map.fill", "paperplane.fill", "phone.bubble.fill", "book.fill",
        "newspaper.fill", "cart.fill", "bag.fill", "photo.fill", "film.fill", "headphones", "mic.fill",
        "globe", "star.fill", "heart.fill", "bolt.fill", "cloud.fill", "doc.fill", "link",
    ]

    static let colors = ["#0A84FF", "#30D158", "#FF9F0A", "#FF453A", "#BF5AF2", "#FF375F", "#64D2FF", "#FFD60A", "#8E8E93", "#5E5CE6"]
}
