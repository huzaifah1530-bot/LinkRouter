import SwiftUI

/// Community profiles. Nothing here runs until you import it and turn it on.
struct DiscoverView: View {
    @State private var sort: CommunitySort = .popular
    @State private var search = ""
    @State private var category: String?
    @State private var verifiedOnly = false
    @State private var listings: [CommunityListing] = []
    @State private var nextOffset: Int?
    @State private var loading = false
    @State private var error: String?

    private let catalogue = CatalogueStore.shared

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Picker("Sort", selection: $sort) {
                        ForEach(CommunitySort.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.menu)
                    Toggle("Verified Only", isOn: $verifiedOnly)
                }

                if !APIClient.shared.isConfigured {
                    Section {
                        ContentUnavailableView(
                            "Not Connected",
                            systemImage: "network.slash",
                            description: Text("Community profiles come from a LinkRouter server. Add one in Settings › Account. The built-in catalogue still works under Home › Add App.")
                        )
                    }
                } else if let error, listings.isEmpty {
                    Section {
                        ContentUnavailableView("Couldn't Load", systemImage: "exclamationmark.triangle", description: Text(error))
                        Button("Try Again") { Task { await load(reset: true) } }
                    }
                } else if listings.isEmpty && !loading {
                    Section {
                        ContentUnavailableView.search(text: search)
                    }
                } else {
                    Section {
                        ForEach(listings) { listing in
                            NavigationLink(value: listing.id) {
                                ListingRow(listing: listing)
                            }
                        }
                        if nextOffset != nil {
                            HStack {
                                Spacer()
                                ProgressView()
                                Spacer()
                            }
                            .task { await load(reset: false) }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Discover")
            .navigationDestination(for: String.self) { id in
                CommunityProfileView(id: id)
            }
            .searchable(text: $search, prompt: "Apps, websites, schemes")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Picker("Category", selection: $category) {
                            Text("All Categories").tag(String?.none)
                            ForEach(catalogue.categories, id: \.self) { item in
                                Text(item).tag(String?.some(item))
                            }
                        }
                    } label: {
                        Image(systemName: category == nil ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    }
                    .accessibilityLabel("Category")
                }
            }
            .overlay {
                if loading && listings.isEmpty { ProgressView() }
            }
            .refreshable { await load(reset: true) }
            .task(id: "\(sort.rawValue)|\(category ?? "")|\(verifiedOnly)") { await load(reset: true) }
            .onSubmit(of: .search) { Task { await load(reset: true) } }
            .onChange(of: search) { _, value in
                if value.isEmpty { Task { await load(reset: true) } }
            }
        }
    }

    private func load(reset: Bool) async {
        guard APIClient.shared.isConfigured else { return }
        if loading { return }
        loading = true
        defer { loading = false }
        do {
            let page = try await CommunityService.list(sort: sort, query: search, category: category, verifiedOnly: verifiedOnly, offset: reset ? 0 : (nextOffset ?? 0))
            listings = reset ? page.profiles : listings + page.profiles
            nextOffset = page.nextOffset
            error = nil
        } catch {
            self.error = error.localizedDescription
            nextOffset = nil
        }
    }
}

private struct ListingRow: View {
    let listing: CommunityListing

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            AppIconView(symbol: listing.app.symbol, color: listing.app.color, name: listing.name, size: 44)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(listing.name).font(.headline)
                    if listing.verified { Image(systemName: "checkmark.seal.fill").foregroundStyle(.blue).font(.caption) }
                }
                if !listing.description.isEmpty {
                    Text(listing.description).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                }
                Text(listing.patterns.prefix(2).joined(separator: "  ·  "))
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                HStack(spacing: 10) {
                    Label(listing.author.displayName, systemImage: "person")
                    Label("v\(listing.version)", systemImage: "number")
                    Label("\(listing.downloads)", systemImage: "arrow.down.circle")
                    if let average = listing.rating.average {
                        Label(String(format: "%.1f", average), systemImage: "star.fill")
                    }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .labelStyle(.titleAndIcon)
            }
        }
        .padding(.vertical, 4)
    }
}

/// Everything about a community profile before you import it.
struct CommunityProfileView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    let id: String

    @State private var detail: CommunityDetail?
    @State private var reviews: [CommunityReview] = []
    @State private var error: String?
    @State private var importing = false
    @State private var showImportConfirm = false
    @State private var showReport = false
    @State private var showReview = false
    @State private var showCode: Converter?

    var body: some View {
        List {
            if let detail {
                header(detail)
                Section("Websites") {
                    ForEach(detail.domains, id: \.self) { Text($0).font(.body.monospaced()) }
                }
                Section("Links It Opens") {
                    ForEach(detail.profile.swaps) { swap in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(swap.name)
                            Text("\(swap.match.summary) → \(swap.output.summary)").font(.caption.monospaced()).foregroundStyle(.secondary)
                        }
                    }
                }
                if !detail.contentTypes.isEmpty {
                    Section("Content Types") { Text(detail.contentTypes.joined(separator: ", ")) }
                }
                Section {
                    ForEach(detail.requiredSchemes, id: \.self) { Text("\($0)://").font(.body.monospaced()) }
                } header: {
                    Text("Needs an App That Opens")
                }
                if !detail.profile.converters.isEmpty {
                    Section {
                        ForEach(detail.profile.converters) { converter in
                            Button {
                                showCode = converter
                            } label: {
                                VStack(alignment: .leading) {
                                    Text(converter.name).foregroundStyle(.primary)
                                    if let text = converter.description { Text(text).font(.caption).foregroundStyle(.secondary) }
                                }
                            }
                        }
                    } header: {
                        Text("JavaScript Converters")
                    } footer: {
                        Text("Tap to read the code. Converters run in a sandbox with no internet access, only after you import and turn on this profile.")
                    }
                }
                if !detail.compatibility.isEmpty {
                    Section("Compatibility") {
                        ForEach(detail.compatibility, id: \.self) { Label($0, systemImage: "info.circle").font(.footnote) }
                    }
                }
                Section("Changelog") {
                    ForEach(detail.changelog, id: \.version) { change in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Version \(change.version)").font(.subheadline.weight(.semibold))
                            if !change.changelog.isEmpty { Text(change.changelog).font(.footnote) }
                            Text(change.date.prefix(10)).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                Section("Ratings") {
                    if let average = detail.rating.average {
                        LabeledContent("Average", value: String(format: "%.1f ★ (%ld)", average, detail.rating.count))
                    }
                    ForEach(reviews) { review in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(String(repeating: "★", count: review.rating) + String(repeating: "☆", count: 5 - review.rating))
                                .foregroundStyle(.orange)
                            if !review.review.isEmpty { Text(review.review).font(.subheadline) }
                            Text(review.author.displayName).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    if AccountStore.shared.isSignedIn && !detail.isOwner {
                        Button("Write a Review") { showReview = true }
                    }
                }
                if AccountStore.shared.isSignedIn && !detail.isOwner {
                    Section {
                        Button("Report a Problem", role: .destructive) { showReport = true }
                    }
                }
            } else if let error {
                ContentUnavailableView("Couldn't Load", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                HStack { Spacer(); ProgressView(); Spacer() }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(detail?.name ?? "Profile")
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            if detail != nil {
                Button {
                    showImportConfirm = true
                } label: {
                    HStack {
                        if importing { ProgressView().tint(.white) }
                        Text("Import").font(.headline)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(importing)
                .padding()
                .background(.bar)
            }
        }
        .confirmationDialog("Import \(detail?.name ?? "this profile")?", isPresented: $showImportConfirm, titleVisibility: .visible) {
            Button("Import") { Task { await importProfile() } }
        } message: {
            Text("It's added to your apps turned off. Look over its rules, then turn it on.")
        }
        .sheet(item: $showCode) { converter in
            NavigationStack {
                CodeEditor(text: .constant(converter.code), isEditable: false)
                    .navigationTitle(converter.name)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showCode = nil } } }
            }
        }
        .sheet(isPresented: $showReport) {
            NavigationStack { ReportView(profileID: id) }
        }
        .sheet(isPresented: $showReview) {
            NavigationStack { ReviewView(profileID: id) { Task { await load() } } }
        }
        .task { await load() }
    }

    private func header(_ detail: CommunityDetail) -> some View {
        Section {
            HStack(spacing: 14) {
                AppIconView(symbol: detail.app.symbol, color: detail.app.color, name: detail.name, size: 60)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(detail.name).font(.title3.weight(.bold))
                        if detail.verified { Image(systemName: "checkmark.seal.fill").foregroundStyle(.blue) }
                    }
                    Text("by \(detail.author.displayName) · v\(detail.version) · \(detail.downloads) downloads")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            if !detail.description.isEmpty { Text(detail.description) }
            if detail.usesJavaScript { Badge(text: "Uses JavaScript", color: .purple) }
            if !detail.verified { Badge(text: "Not verified", color: LRTheme.warning) }
        }
    }

    private func load() async {
        do {
            detail = try await CommunityService.detail(id: id)
            reviews = (try? await CommunityService.reviews(id: id)) ?? []
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func importProfile() async {
        importing = true
        defer { importing = false }
        do {
            let profile = try await CommunityService.importProfile(id: id)
            let report = model.validate(profile)
            guard report.ok, var valid = report.profile else {
                error = report.errors.first?.message ?? "This profile isn't valid."
                return
            }
            valid.enabled = false
            valid.metadata.source = "community"
            let added = model.add(valid)
            StatusPillCenter.shared.flash("Imported \(added.name), turned off")
            router.tab = .home
            router.openProfileID = added.id
        } catch {
            StatusPillCenter.shared.flash(error.localizedDescription, success: false)
        }
    }
}

private struct ReportView: View {
    @Environment(\.dismiss) private var dismiss
    let profileID: String
    @State private var reason = "broken"
    @State private var text = ""
    @State private var error: String?

    var body: some View {
        Form {
            Picker("Reason", selection: $reason) {
                Text("Doesn't work").tag("broken")
                Text("Harmful or malicious").tag("malicious")
                Text("Spam").tag("spam")
                Text("Inappropriate").tag("inappropriate")
                Text("Copyright").tag("copyright")
                Text("Something else").tag("other")
            }
            TextField("Details (optional)", text: $text, axis: .vertical)
            if let error { Text(error).foregroundStyle(.red) }
        }
        .navigationTitle("Report")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Send") {
                    Task {
                        do {
                            try await CommunityService.report(id: profileID, reason: reason, description: text)
                            StatusPillCenter.shared.flash("Thanks for the report")
                            dismiss()
                        } catch {
                            self.error = error.localizedDescription
                        }
                    }
                }
            }
        }
    }
}

private struct ReviewView: View {
    @Environment(\.dismiss) private var dismiss
    let profileID: String
    let onDone: () -> Void
    @State private var rating = 5
    @State private var text = ""
    @State private var error: String?

    var body: some View {
        Form {
            Picker("Rating", selection: $rating) {
                ForEach(1...5, id: \.self) { Text(String(repeating: "★", count: $0)).tag($0) }
            }
            .pickerStyle(.segmented)
            TextField("What worked? What didn't?", text: $text, axis: .vertical)
            if let error { Text(error).foregroundStyle(.red) }
        }
        .navigationTitle("Review")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Post") {
                    Task {
                        do {
                            try await CommunityService.review(id: profileID, rating: rating, text: text)
                            onDone()
                            dismiss()
                        } catch {
                            self.error = error.localizedDescription
                        }
                    }
                }
            }
        }
    }
}
