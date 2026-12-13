import SwiftUI

/// Server address, sign in / create account, and account management.
struct AccountView: View {
    @Environment(AppModel.self) private var model
    private var account: AccountStore { .shared }

    var body: some View {
        Form {
            ServerSection()
            if account.isSignedIn, let user = account.user {
                SignedInSections(user: user)
            } else {
                SignInSections()
            }
        }
        .navigationTitle("Account")
        .navigationBarTitleDisplayMode(.inline)
        .task { await account.refreshProfile() }
    }
}

private struct ServerSection: View {
    @AppStorage(AppPreferences.apiBaseURLKey) private var serverURL = ""
    @State private var status: String?

    var body: some View {
        Section {
            TextField("https://api.example.com", text: $serverURL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
            Button("Check Connection") {
                Task {
                    struct Root: Decodable { var name: String; var profileSchemaVersion: Int }
                    do {
                        let root: Root = try await APIClient.shared.send("GET", "")
                        status = "Connected to \(root.name) (profile format \(root.profileSchemaVersion))"
                    } catch {
                        status = error.localizedDescription
                    }
                }
            }
            .disabled(AppPreferences.apiBaseURL == nil)
            if let status { Text(status).font(.footnote).foregroundStyle(.secondary) }
        } header: {
            Text("Server")
        } footer: {
            Text("The LinkRouter backend you use for accounts, sync, community profiles and AI. Leave empty to use LinkRouter offline.")
        }
    }
}

private struct SignInSections: View {
    @Environment(AppModel.self) private var model
    @State private var creating = false
    @State private var email = ""
    @State private var password = ""
    @State private var displayName = ""
    @State private var error: String?
    @State private var showForgot = false
    private var account: AccountStore { .shared }

    var body: some View {
        Section {
            Picker("", selection: $creating) {
                Text("Sign In").tag(false)
                Text("Create Account").tag(true)
            }
            .pickerStyle(.segmented)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())

            if creating {
                TextField("Name shown on shared profiles", text: $displayName)
                    .textContentType(.nickname)
            }
            TextField("Email", text: $email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            SecureField("Password", text: $password)
                .textContentType(creating ? .newPassword : .password)
            if creating {
                Text("At least 10 characters.").font(.footnote).foregroundStyle(.secondary)
            }
            if let error {
                Text(error).font(.footnote).foregroundStyle(.red)
            }
            Button {
                Task { await submit() }
            } label: {
                HStack {
                    Text(creating ? "Create Account" : "Sign In").font(.headline)
                    if account.isWorking { Spacer(); ProgressView() }
                }
            }
            .disabled(!canSubmit)
            if !creating {
                Button("Forgot Password?") { showForgot = true }.font(.footnote)
            }
        } footer: {
            Text("An account is only needed for sync, sharing and AI. LinkRouter stores your email, display name and the profiles you sync. Your browsing is never uploaded.")
        }
        .alert("Reset Password", isPresented: $showForgot) {
            TextField("Email", text: $email)
            Button("Send Link") {
                Task {
                    try? await account.requestPasswordReset(email: email)
                    StatusPillCenter.shared.flash("If that account exists, an email is on its way")
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("We'll email a link that opens LinkRouter to choose a new password.")
        }
    }

    private var canSubmit: Bool {
        guard APIClient.shared.isConfigured, !account.isWorking, email.contains("@") else { return false }
        return creating ? password.count >= 10 && !displayName.trimmingCharacters(in: .whitespaces).isEmpty : !password.isEmpty
    }

    private func submit() async {
        error = nil
        do {
            if creating {
                try await account.register(email: email, password: password, displayName: displayName)
            } else {
                try await account.signIn(email: email, password: password)
            }
            password = ""
            SyncService.shared.prepareFirstSync(model: model)
            await SyncService.shared.sync(model: model, visible: true)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct SignedInSections: View {
    @Environment(AppModel.self) private var model
    let user: APIUser
    @State private var displayName = ""
    @State private var syncEnabled = true
    @State private var showChangePassword = false
    @State private var showDelete = false
    @State private var deletePassword = ""
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var error: String?
    private var account: AccountStore { .shared }

    var body: some View {
        Section {
            LabeledContent("Email", value: user.email)
            TextField("Display Name", text: $displayName)
                .onSubmit { Task { try? await account.update(displayName: displayName) } }
            Toggle("Cloud Sync", isOn: $syncEnabled)
                .onChange(of: syncEnabled) { _, value in
                    guard value != user.syncEnabled else { return }
                    Task { try? await account.update(syncEnabled: value) }
                }
            LabeledContent("Member Since", value: String(user.createdAt.prefix(10)))
        } header: {
            Text("Account")
        }

        if let error {
            Section { Text(error).foregroundStyle(.red) }
        }

        Section {
            Button("Change Password") { showChangePassword = true }
            Button("Sign Out") { Task { await account.signOut() } }
            Button("Sign Out Everywhere") {
                Task {
                    do { try await account.signOutEverywhere() } catch { self.error = error.localizedDescription }
                }
            }
        } footer: {
            Text("Signing out keeps your apps on this iPhone.")
        }

        Section {
            Button("Delete Account", role: .destructive) { showDelete = true }
        } footer: {
            Text("Deletes your account, synced profiles, published profiles, reviews and AI history from the server. Apps on this iPhone stay.")
        }
        .onAppear {
            displayName = user.displayName
            syncEnabled = user.syncEnabled
        }
        .alert("Change Password", isPresented: $showChangePassword) {
            SecureField("Current Password", text: $currentPassword)
            SecureField("New Password (10+ characters)", text: $newPassword)
            Button("Change") {
                Task {
                    do {
                        try await account.changePassword(current: currentPassword, new: newPassword)
                        StatusPillCenter.shared.flash("Password changed. Sign in again")
                    } catch {
                        self.error = error.localizedDescription
                    }
                    currentPassword = ""
                    newPassword = ""
                }
            }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Delete Account?", isPresented: $showDelete) {
            SecureField("Password", text: $deletePassword)
            Button("Delete", role: .destructive) {
                Task {
                    do {
                        try await account.deleteAccount(password: deletePassword)
                        StatusPillCenter.shared.flash("Account deleted")
                    } catch {
                        self.error = error.localizedDescription
                    }
                    deletePassword = ""
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This can't be undone. Enter your password to confirm.")
        }
    }
}

/// Opened from the reset email link (linkrouter://reset-password?token=…).
struct ResetPasswordView: View {
    @Environment(\.dismiss) private var dismiss
    let token: String
    @State private var password = ""
    @State private var error: String?
    @State private var working = false

    var body: some View {
        Form {
            Section {
                SecureField("New Password", text: $password).textContentType(.newPassword)
            } footer: {
                Text("At least 10 characters. You'll be signed out on every device.")
            }
            if let error { Section { Text(error).foregroundStyle(.red) } }
        }
        .navigationTitle("New Password")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") {
                    Task {
                        working = true
                        defer { working = false }
                        do {
                            try await AccountStore.shared.resetPassword(token: token, newPassword: password)
                            StatusPillCenter.shared.flash("Password changed. Sign in with it now")
                            dismiss()
                        } catch {
                            self.error = error.localizedDescription
                        }
                    }
                }
                .disabled(password.count < 10 || working)
            }
        }
    }
}

struct AboutView: View {
    var body: some View {
        Form {
            Section {
                LabeledContent("Version", value: AppPreferences.appVersion)
                LabeledContent("Profile Format", value: "Version \(RoutingProfile.currentSchemaVersion)")
                LabeledContent("Converter Watchdog", value: ConverterSandbox.hasWatchdog ? "On" : "Unavailable")
            }
            Section {
                NavigationLink("Privacy Policy") { LegalText(title: "Privacy Policy", text: LegalCopy.privacy) }
                NavigationLink("Terms of Service") { LegalText(title: "Terms of Service", text: LegalCopy.terms) }
                NavigationLink("Open-Source Licences") { LegalText(title: "Open-Source Licences", text: LegalCopy.licences) }
            }
            Section("Support") {
                Text("Something not opening? Use Settings › Try a Link to see each step LinkRouter takes for a link, then check the app's rules.")
                    .font(.footnote)
            }
        }
        .navigationTitle("About")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct LegalText: View {
    let title: String
    let text: String

    var body: some View {
        ScrollView {
            Text(text)
                .font(.callout)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
                .textSelection(.enabled)
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

enum LegalCopy {
    static let privacy = """
    LinkRouter decides where links open on your iPhone. Links you visit are checked on the device by the Safari extension and are never sent to LinkRouter's servers.

    Without an account, nothing leaves your iPhone.

    With an account, the server you connect to stores: your email address, your display name, a hash of your password, the profiles and settings you sync, the profiles you publish, your reviews and reports, and (if you leave generation history on) your AI requests and their results. When you use AI features, your description and profile are sent to the server's AI provider to generate a reply.

    You can delete your account and everything stored with it at any time in Settings › Account.
    """

    static let terms = """
    LinkRouter is provided as is, without warranty. Profiles from the catalogue, the community or AI may be wrong or stop working when apps change. Review a profile before turning it on.

    Don't publish profiles that are harmful, misleading or that you don't have the right to share. Published profiles can be read by anyone and may be removed after reports.
    """

    static let licences = """
    Zod (MIT License). Copyright (c) 2020 Colin McDonnell.
    Used by the routing engine for profile validation.

    JavaScriptCore and SwiftUI are part of iOS.
    """
}
