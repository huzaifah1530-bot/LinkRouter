import SwiftUI
import Observation

enum AppTab: Hashable {
    case home, discover, settings
}

/// Lets any view switch tabs or open a sheet without threading closures around.
@MainActor @Observable
final class AppRouter {
    var tab: AppTab = .home
    var showAddApp = false
    var showImport = false
    var importText: String = ""
    var resetToken: String?
    /// Set to open an app's detail page from anywhere (after adding or importing).
    var openProfileID: String?
}

@main
struct LinkRouterApp: App {
    @State private var model = AppModel()
    @State private var router = AppRouter()
    @AppStorage(AppPreferences.appearanceKey) private var appearance = AppPreferences.Appearance.dark.rawValue
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(router)
                .preferredColorScheme(AppPreferences.Appearance(rawValue: appearance)?.colorScheme)
                .tint(LRTheme.accent)
                .onOpenURL { url in handle(url) }
                .onAppear {
                    model.onLocalChange = { [weak model] in
                        guard let model else { return }
                        SyncService.shared.syncIfAllowed(model: model)
                    }
                }
                .onChange(of: scenePhase, initial: true) { _, phase in
                    guard phase == .active else { return }
                    model.refreshExtensionStatus()
                    CatalogueStore.shared.detectInstalledApps()
                    SyncService.shared.syncIfAllowed(model: model)
                }
        }
    }

    /// linkrouter://                         opens the app (from the Safari extension menu)
    /// linkrouter://reset-password?token=…   finishes a password reset
    /// linkrouter://import?json=…            imports a profile shared as a link
    /// file URLs                             imports a .json profile opened from Files
    private func handle(_ url: URL) {
        if url.isFileURL {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            if let text = try? String(contentsOf: url, encoding: .utf8) {
                router.importText = text
                router.showImport = true
            }
            return
        }
        guard url.scheme?.lowercased() == "linkrouter" else { return }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        switch url.host?.lowercased() {
        case "reset-password":
            if let token = items.first(where: { $0.name == "token" })?.value {
                router.tab = .settings
                router.resetToken = token
            }
        case "import":
            if let json = items.first(where: { $0.name == "json" })?.value {
                router.importText = json
                router.showImport = true
            }
        default:
            router.tab = .home
        }
    }
}

struct RootView: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var router = router
        Group {
            if #available(iOS 18.0, *) {
                TabView(selection: $router.tab) {
                    Tab("Home", systemImage: "house.fill", value: AppTab.home) { HomeView() }
                    Tab("Discover", systemImage: "sparkle.magnifyingglass", value: AppTab.discover) { DiscoverView() }
                    Tab("Settings", systemImage: "gearshape.fill", value: AppTab.settings) { SettingsView() }
                }
                .tabViewStyle(.sidebarAdaptable)
            } else {
                TabView(selection: $router.tab) {
                    HomeView().tabItem { Label("Home", systemImage: "house.fill") }.tag(AppTab.home)
                    DiscoverView().tabItem { Label("Discover", systemImage: "sparkle.magnifyingglass") }.tag(AppTab.discover)
                    SettingsView().tabItem { Label("Settings", systemImage: "gearshape.fill") }.tag(AppTab.settings)
                }
            }
        }
        .sheet(isPresented: $router.showAddApp) {
            AddAppView()
        }
        .sheet(isPresented: $router.showImport) {
            NavigationStack { ImportView(initialText: router.importText) }
        }
        .sheet(item: Binding(
            get: { router.resetToken.map { ResetTokenItem(token: $0) } },
            set: { router.resetToken = $0?.token }
        )) { item in
            NavigationStack { ResetPasswordView(token: item.token) }
        }
        .statusPillHost()
    }
}

struct ResetTokenItem: Identifiable {
    var token: String
    var id: String { token }
}
