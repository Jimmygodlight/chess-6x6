import Darwin
import SwiftUI
import UniformTypeIdentifiers

extension UTType {
    static let rankshiftReplay = UTType(exportedAs: "com.jimmygodlight.rankshiftchess.replay",
                                         conformingTo: .plainText)
}

struct ReplayFile: FileDocument {
    static var readableContentTypes: [UTType] { [.rankshiftReplay] }
    static let pasteLimit = 8192
    private static let fileLimit = 4096
    private static let padding = CharacterSet(charactersIn: " \t\r\n")
    let code: String

    // Native filtering limits the transport to a single game fragment. The
    // game checks the exact rule set, move sequence and terminal conditions.
    private static func validatedCode(_ code: String) -> String? {
        let pattern = #"^#(?:[12][opn]|3[opn][78]|4[opn](?:[678]s|8r(?:[0-8][0-9]{2}|9[0-5][0-9])))\.[A-Za-z0-9_-]*$"#
        // Longest header + two letters per ply + at most 16 promotions.
        guard code.utf8.count <= 9 + 2 * 1024 + 16,
              code.range(of: pattern, options: .regularExpression) == code.startIndex..<code.endIndex
        else { return nil }
        return code
    }

    static func extract(_ input: String) -> String? {
        guard input.utf8.count <= pasteLimit else { return nil }
        let text = input.trimmingCharacters(in: padding)
        guard let start = text.firstIndex(of: "#") else { return nil }
        if start != text.startIndex {
            // Parse pasted web links locally. Never follow them or retain the prefix.
            let prefix = String(text[..<start])
            guard prefix.rangeOfCharacter(from: .controlCharacters) == nil,
                  prefix.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
                  !prefix.contains("\\"),
                  let parts = URLComponents(string: prefix),
                  let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
                  parts.host?.isEmpty == false, parts.user == nil, parts.password == nil,
                  (0...65535).contains(parts.port ?? 0) else { return nil }
        }
        return validatedCode(String(text[start...]))
    }

    // Files contain only a code, optionally with a UTF-8 BOM and whitespace.
    private static func fileCode(_ bytes: Data) -> String? {
        guard bytes.count <= fileLimit, var text = String(data: bytes, encoding: .utf8) else { return nil }
        if text.first == "\u{FEFF}" { text.removeFirst() }
        return validatedCode(text.trimmingCharacters(in: padding))
    }

    static func readCode(from url: URL) -> String? {
        guard url.isFileURL, (url.host ?? "").isEmpty, url.user == nil, url.password == nil,
              url.port == nil, url.query == nil, url.fragment == nil, !url.hasDirectoryPath,
              url.path.hasPrefix("/"), !url.path.contains("\0"),
              url.pathExtension.lowercased() == "rankshift" else { return nil }
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        // Check the opened file itself. Avoid following a replacement symlink
        // or blocking on a pipe between a metadata check and the first read.
        let descriptor = url.withUnsafeFileSystemRepresentation { path -> Int32 in
            guard let path else { return -1 }
            return Darwin.open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        }
        guard descriptor >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? file.close() }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0,
              metadata.st_mode & mode_t(Darwin.S_IFMT) == mode_t(Darwin.S_IFREG),
              metadata.st_size <= off_t(fileLimit) else { return nil }
        var bytes = Data()
        do {
            while let part = try file.read(upToCount: fileLimit + 1 - bytes.count), !part.isEmpty {
                bytes.append(part)
                guard bytes.count <= fileLimit else { return nil }
            }
        } catch { return nil }
        return fileCode(bytes)
    }

    #if RANKSHIFT_SIMULATOR_CHECK && targetEnvironment(simulator)
    static func checkImports() -> Bool {
        let hash = "#1o.Ny"
        let link = "https://example.test/game/" + hash
        let bytes = Data((hash + "\r\n").utf8)
        let full = bytes + Data(repeating: 32, count: fileLimit - bytes.count)
        guard extract(link) == hash, extract("prefix " + hash) == nil,
              extract("file:///game" + hash) == nil, extract(hash + "\u{202E}") == nil,
              replayTitle("A\u{202E}\nB") == "AB", replayTitle("♟️") == "♟️",
              fileCode(Data(link.utf8)) == nil, fileCode(bytes + bytes) == nil,
              fileCode(Data([0xff]) + bytes) == nil, fileCode(full + Data([32])) == nil else { return false }
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString).appendingPathExtension("rankshift")
        do {
            try full.write(to: file, options: .withoutOverwriting)
            defer { try? FileManager.default.removeItem(at: file) }
            return readCode(from: file) == hash
        } catch { return false }
    }
    #endif

    init(code: String) { self.code = code }

    init(configuration: ReadConfiguration) throws {
        guard configuration.file.isRegularFile,
              let bytes = configuration.file.regularFileContents, let value = Self.fileCode(bytes)
        else { throw CocoaError(.fileReadCorruptFile) }
        code = value
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data((code + "\n").utf8))
    }
}

// A single visible character can contain an arbitrary number of combining
// marks. Bound scalar work before counting characters. Keep language and emoji joiners.
private func replayTitle(_ raw: String) -> String {
    let controls = CharacterSet.controlCharacters.union(.newlines)
        .subtracting(CharacterSet(charactersIn: "\u{200C}\u{200D}"))
    var value = ""
    for scalar in raw.unicodeScalars.prefix(256) where !controls.contains(scalar) {
        value.unicodeScalars.append(scalar)
    }
    return String(value.prefix(60))
}

struct ReplayLibrary: View {
    private struct Entry: Codable, Identifiable {
        let name: String
        let date: Date
        let code: String
        var id: String { code }
        var displayName: String {
            let text = replayTitle(name).trimmingCharacters(in: .whitespacesAndNewlines)
            return text.isEmpty ? "Game" : text
        }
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
    @State private var inputTooLong = false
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
        let name = replayTitle(title).trimmingCharacters(in: .whitespacesAndNewlines)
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
                            TextField("Give this replay a name", text: Binding(
                                get: { title }, set: { title = replayTitle($0) }))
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
                    TextField("Paste a code or link", text: Binding(get: { input }, set: {
                        inputTooLong = $0.utf8.count > ReplayFile.pasteLimit
                        input = inputTooLong ? "" : $0
                    }), axis: .vertical)
                        .lineLimit(1...3)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    if inputTooLong {
                        Text("This link is too long. Paste just the replay code starting with #.")
                            .font(.footnote).foregroundStyle(.secondary)
                    } else if !input.isEmpty {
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
                                    Text(verbatim: entry.displayName).font(.headline).lineLimit(2)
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
                            .accessibilityLabel("Options for " + entry.displayName)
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
                Text(verbatim: entry.displayName)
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
