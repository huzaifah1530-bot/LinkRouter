import SwiftUI
import Observation

/// App-wide status pill for work the user asked for (sync, import, publish).
@MainActor @Observable
final class StatusPillCenter {
    static let shared = StatusPillCenter()

    enum Phase: Equatable { case busy, success, failure }

    struct Pill: Identifiable, Equatable {
        let id: UUID
        var text: String
        var phase: Phase
    }

    private(set) var pill: Pill?
    @ObservationIgnored private var hideTask: Task<Void, Never>?

    private init() {}

    @discardableResult
    func begin(_ text: String) -> UUID {
        let id = UUID()
        pill = Pill(id: id, text: text, phase: .busy)
        scheduleHide(id, after: 20)
        return id
    }

    func finish(_ id: UUID, success: Bool, text: String) {
        guard pill?.id == id else { return }
        pill = Pill(id: id, text: text, phase: success ? .success : .failure)
        scheduleHide(id, after: success ? 1.6 : 3.5)
    }

    func flash(_ text: String, success: Bool = true) {
        let id = UUID()
        pill = Pill(id: id, text: text, phase: success ? .success : .failure)
        scheduleHide(id, after: success ? 1.6 : 3.5)
    }

    private func scheduleHide(_ id: UUID, after seconds: Double) {
        hideTask?.cancel()
        hideTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, let self, self.pill?.id == id else { return }
            self.pill = nil
        }
    }
}

extension View {
    @MainActor
    func statusPillHost() -> some View {
        overlay(alignment: .top) { StatusPillOverlay() }
    }
}

private struct StatusPillOverlay: View {
    private var center: StatusPillCenter { .shared }

    var body: some View {
        ZStack(alignment: .top) {
            if let pill = center.pill {
                StatusPillView(pill: pill)
                    .padding(.top, 6)
                    .padding(.horizontal, 24)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .frame(maxWidth: .infinity, alignment: .top)
        .animation(.spring(response: 0.38, dampingFraction: 0.78), value: center.pill)
        .allowsHitTesting(false)
    }
}

private struct StatusPillView: View {
    let pill: StatusPillCenter.Pill

    var body: some View {
        HStack(spacing: 8) {
            Group {
                if pill.phase == .busy {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: pill.phase == .success ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(pill.phase == .success ? Color.green : Color.yellow)
                }
            }
            .frame(width: 18, height: 18)
            Text(pill.text)
                .font(.subheadline.weight(.semibold))
                .lineLimit(2)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .lrGlass(cornerRadius: 999)
        .accessibilityElement(children: .combine)
    }
}
