import SwiftUI
import UniformTypeIdentifiers

extension UTType {
    static let rankshiftReplay = UTType(exportedAs: "com.jimmygodlight.rankshiftchess.replay",
                                         conformingTo: .plainText)
}

struct ReplayFile: FileDocument {
    static var readableContentTypes: [UTType] { [.rankshiftReplay] }
    let code: String

    // Native filtering limits the transport to a single game fragment. The
    // game checks the exact rule set, move sequence and terminal conditions.
    static func extract(_ input: String) -> String? {
        guard input.utf8.count <= 8192, let start = input.firstIndex(of: "#") else { return nil }
        let code = String(input[start...]).trimmingCharacters(in: .whitespacesAndNewlines)
        let pattern = #"^#(?:[12][opn]|3[opn][78]|4[opn](?:[678]s|8r(?:[0-8][0-9]{2}|9[0-5][0-9])))\.[A-Za-z0-9_-]*$"#
        guard code.utf8.count <= 3081, code.range(of: pattern, options: .regularExpression) != nil
        else { return nil }
        return code
    }

    static func readCode(from url: URL) -> String? {
        guard url.isFileURL, (url.host ?? "").isEmpty,
              url.pathExtension.lowercased() == "rankshift" else { return nil }
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        guard let metadata = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
              metadata.isRegularFile == true, metadata.isSymbolicLink != true,
              let file = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? file.close() }
        var bytes = Data()
        do {
            while let part = try file.read(upToCount: 4097 - bytes.count), !part.isEmpty {
                bytes.append(part)
                guard bytes.count <= 4096 else { return nil }
            }
        } catch { return nil }
        guard let text = String(data: bytes, encoding: .utf8) else { return nil }
        return extract(text)
    }

    init(code: String) { self.code = code }

    init(configuration: ReadConfiguration) throws {
        guard let bytes = configuration.file.regularFileContents, bytes.count <= 4096,
              let text = String(data: bytes, encoding: .utf8), let value = Self.extract(text)
        else { throw CocoaError(.fileReadCorruptFile) }
        code = value
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data((code + "\n").utf8))
    }
}

struct ReplayLibrary: View {
    private struct Entry: Codable, Identifiable {
        let name: String
        let date: Date
        let code: String
        var id: String { code }
    }

    @ObservedObject var game: GameModel
    let current: String?
    private static let libraryKey = "rankshift.library"
    @State private var entries: [Entry] = []
    @State private var snapshot: Data?
    @State private var writable = false
    @State private var removeEntry: Entry?
    @State private var confirmRemoval = false
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var input = ""
    @State private var exportFile: ReplayFile?
    @State private var showExport = false
    @State private var showImport = false
    @State private var showFailure = false

    private func loadLibrary() {
        let source = UserDefaults.standard.object(forKey: Self.libraryKey)
        guard let source else {
            entries = []
            snapshot = nil
            writable = true
            return
        }
        // Do not replace an unreadable or newer-format library with an empty one.
        writable = false
        guard let bytes = source as? Data, bytes.count <= 1_048_576,
              let saved = try? JSONDecoder().decode([Entry].self, from: bytes),
              saved.count <= 100 else { return }
        var seen = Set<String>()
        let readable = saved.filter {
            ReplayFile.extract($0.code) == $0.code && seen.insert($0.code).inserted
        }
        entries = readable
        snapshot = bytes
        writable = readable.count == saved.count
    }

    private func write(_ records: [Entry]) {
        guard writable else { return }
        let defaults = UserDefaults.standard
        let existing = defaults.object(forKey: Self.libraryKey)
        guard (existing == nil && snapshot == nil) ||
              (snapshot != nil && existing as? Data == snapshot),
              let next = try? JSONEncoder().encode(records), next.count <= 1_048_576 else {
            writable = false
            return
        }
        defaults.set(next, forKey: Self.libraryKey)
        guard defaults.data(forKey: Self.libraryKey) == next else {
            writable = false
            return
        }
        entries = records
        snapshot = next
    }

    private func save(_ code: String) {
        guard entries.count < 100, !entries.contains(where: { $0.code == code }) else { return }
        let name = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        let record = Entry(name: name.isEmpty ? "Game " + Date().formatted() : name,
                           date: Date(), code: code)
        write([record] + entries)
    }

    private func export(_ code: String) {
        exportFile = ReplayFile(code: code)
        showExport = true
    }

    @ViewBuilder
    private func shareOptions(_ code: String) -> some View {
        ShareLink(item: code) { Label("Share replay code", systemImage: "square.and.arrow.up") }
        Button { export(code) } label: { Label("Save to Files", systemImage: "doc.badge.plus") }
    }

    private func removeButton(_ entry: Entry) -> some View {
        Button(role: .destructive) {
            removeEntry = entry
            confirmRemoval = true
        } label: {
            Label("Remove", systemImage: "trash")
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if let code = current {
                    Section {
                        shareOptions(code)
                        if entries.contains(where: { $0.code == code }) {
                            Label("Saved to your library", systemImage: "checkmark.circle.fill")
                        } else if !writable {
                            Text("Use Save to Files to keep this replay.")
                        } else if entries.count < 100 {
                            TextField("Give this replay a name", text: $title)
                                .onChange(of: title) { title = String($0.prefix(60)) }
                            Button { save(code) } label: {
                                Label("Save to library", systemImage: "bookmark")
                            }
                        } else {
                            Text("Your library is full. Remove a replay to save another one.")
                        }
                    } footer: {
                        Text("Shared codes and files contain only the game rules, starting position and moves.")
                    }
                }
                Section("Open a replay") {
                    TextField("Paste a code or link", text: $input, axis: .vertical)
                        .lineLimit(1...3)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    if !input.isEmpty {
                        if let code = ReplayFile.extract(input) {
                            Button("Review moves") { game.openReplay(code) }
                        } else {
                            Text("Paste a replay code starting with # or a link containing one.")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    Button { showImport = true } label: {
                        Label("Browse Files", systemImage: "folder")
                    }
                }
                Section {
                    if !writable {
                        Text("The library could not be updated safely. Reopen it to try again. You can still export available games.")
                            .font(.footnote)
                    } else if entries.isEmpty {
                        Text("Tap Share in Move history to save a game here.")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(entries) { entry in
                        HStack {
                            Button { game.openReplay(entry.code) } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(verbatim: entry.name).font(.headline).lineLimit(2)
                                    Text(entry.date, style: .date).font(.caption).foregroundStyle(.secondary)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            Menu {
                                shareOptions(entry.code)
                                if writable { removeButton(entry) }
                            } label: {
                                Image(systemName: "ellipsis.circle").frame(width: 44, height: 44)
                            }
                            .accessibilityLabel("Options for " + entry.name)
                        }
                        .swipeActions(allowsFullSwipe: false) {
                            if writable { removeButton(entry) }
                        }
                    }
                } header: {
                    Text("My replays")
                } footer: {
                    if !entries.isEmpty && writable { Text("Saved on this device. Swipe left or use the menu to remove a game.") }
                }
                Section {
                    Toggle("Move haptics", isOn: $game.haptics)
                }
            }
            .onAppear { loadLibrary() }
            .confirmationDialog("Remove saved replay?", isPresented: $confirmRemoval,
                                titleVisibility: .visible, presenting: removeEntry) { entry in
                Button("Remove from library", role: .destructive) {
                    write(entries.filter { $0.code != entry.code })
                    removeEntry = nil
                }
                Button("Cancel", role: .cancel) { removeEntry = nil }
            } message: { entry in
                Text(verbatim: entry.name)
            }
            .navigationTitle(current == nil ? "Replay library" : "Share replay")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .fileImporter(isPresented: $showImport, allowedContentTypes: [.rankshiftReplay]) { result in
                switch result {
                case .success(let file): game.openFile(file)
                case .failure(let error): showFailure = (error as NSError).code != NSUserCancelledError
                }
            }
            .fileExporter(isPresented: $showExport, document: exportFile,
                          contentType: .rankshiftReplay, defaultFilename: "Rankshift") { result in
                if case .failure(let error) = result {
                    showFailure = (error as NSError).code != NSUserCancelledError
                }
            }
            .alert("Couldn’t access the file", isPresented: $showFailure) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Choose another file or location and try again.")
            }
        }
    }
}
