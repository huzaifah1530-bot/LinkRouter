import SwiftUI

/// Create an app by hand: name, URL scheme, websites. Swaps are added on the next screen.
struct CustomAppForm: View {
    let onCreate: (RoutingProfile) -> Void

    @State private var name = ""
    @State private var scheme = ""
    @State private var extraSchemes = ""
    @State private var bundleID = ""
    @State private var domainsText = ""
    @State private var symbol = "app.fill"
    @State private var color = AppSymbols.colors[0]
    @State private var addStarterSwap = true
    @State private var testResult: Bool?

    private var cleanScheme: String {
        scheme.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().replacingOccurrences(of: "://", with: "").replacingOccurrences(of: ":", with: "")
    }

    private var domains: [String] {
        domainsText
            .split(whereSeparator: { $0 == "," || $0 == "\n" || $0 == " " })
            .map { String($0).trimmingCharacters(in: .whitespaces).lowercased() }
            .map { $0.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "") }
            .map { String($0.split(separator: "/").first ?? "") }
            .filter { !$0.isEmpty }
    }

    private var schemeIsValid: Bool {
        cleanScheme.range(of: "^[a-z][a-z0-9+.-]*$", options: .regularExpression) != nil && !["http", "https", "javascript", "data", "file"].contains(cleanScheme)
    }

    private var canCreate: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty && schemeIsValid && !domains.isEmpty
    }

    var body: some View {
        Form {
            Section {
                HStack {
                    Spacer()
                    AppIconView(symbol: symbol, color: color, name: name.isEmpty ? "?" : name, size: 72)
                    Spacer()
                }
                .listRowBackground(Color.clear)
                TextField("Name", text: $name)
            }

            Section {
                TextField("myapp", text: $scheme)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.body.monospaced())
                if !scheme.isEmpty && !schemeIsValid {
                    Text("A scheme starts with a letter and uses letters, numbers, + . or -").font(.footnote).foregroundStyle(.red)
                }
                Button {
                    SchemeTester.test(scheme: cleanScheme) { testResult = $0 }
                } label: {
                    Label("Test \(cleanScheme.isEmpty ? "scheme" : cleanScheme + "://")", systemImage: "play.circle")
                }
                .disabled(!schemeIsValid)
                if let testResult {
                    Label(testResult ? "An app opened" : "No installed app answered", systemImage: testResult ? "checkmark.circle.fill" : "xmark.circle.fill")
                        .foregroundStyle(testResult ? LRTheme.success : .red)
                }
            } header: {
                Text("URL Scheme")
            } footer: {
                Text("The app's own link type, without ://. Sideloaded apps usually list theirs in their README or Info.plist (CFBundleURLSchemes).")
            }

            Section {
                TextField("example.com, ex.am", text: $domainsText, axis: .vertical)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .font(.body.monospaced())
            } header: {
                Text("Websites")
            } footer: {
                Text("Links to these sites open in the app. www., m. and mobile. versions are included. Use *.example.com for every subdomain.")
            }

            Section {
                Toggle("Add a starter swap", isOn: $addStarterSwap)
            } footer: {
                Text("Sends every page on these sites to \(cleanScheme.isEmpty ? "the app" : cleanScheme + "://") with the same path. You can change it afterwards.")
            }

            Section("Appearance") {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: 12) {
                    ForEach(AppSymbols.choices, id: \.self) { item in
                        Button {
                            symbol = item
                        } label: {
                            Image(systemName: item)
                                .frame(width: 36, height: 36)
                                .background(symbol == item ? LRTheme.color(hex: color).opacity(0.3) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                        }
                        .buttonStyle(.plain)
                    }
                }
                HStack {
                    ForEach(AppSymbols.colors, id: \.self) { hex in
                        Circle()
                            .fill(LRTheme.color(hex: hex))
                            .frame(width: 26, height: 26)
                            .overlay(Circle().stroke(Color.primary, lineWidth: color == hex ? 2 : 0))
                            .onTapGesture { color = hex }
                    }
                }
            }

            Section("Optional") {
                TextField("Other schemes (comma separated)", text: $extraSchemes)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                TextField("Bundle ID", text: $bundleID)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
        }
        .navigationTitle("Custom App")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Create") { create() }.disabled(!canCreate)
            }
        }
    }

    private func create() {
        let trimmedName = name.trimmingCharacters(in: .whitespaces)
        let extras = extraSchemes.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty && $0 != cleanScheme }
        var app = AppInfo(scheme: cleanScheme, extraSchemes: extras, symbol: symbol, color: color)
        let bundle = bundleID.trimmingCharacters(in: .whitespaces)
        if !bundle.isEmpty { app.bundleIdentifier = bundle }
        var profile = RoutingProfile(id: AppModel.slug(trimmedName), name: trimmedName, app: app, domains: domains)
        if addStarterSwap {
            profile.swaps = [Swap(id: "everything", name: "Every page", match: .path("/*"), output: .template("\(cleanScheme)://{pathAndQuery}"))]
        }
        profile.metadata.source = "manual"
        onCreate(profile)
    }
}
