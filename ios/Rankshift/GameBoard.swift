import UIKit
import SwiftUI
import WebKit

@MainActor
final class GameModel: ObservableObject {
    enum State { case loading, ready, failed }
    struct Panel: Identifiable {
        let id = UUID()
        let code: String?
    }

    static let document = Bundle.main.url(forResource: "Board", withExtension: "html")
    @Published var state = State.loading
    @Published var panel: Panel?
    @Published var showError = false
    @Published private(set) var readingFile = false
    @Published var haptics = UserDefaults.standard.object(forKey: "haptics") as? Bool ?? true {
        didSet { UserDefaults.standard.set(haptics, forKey: "haptics") }
    }

    weak var board: WKWebView?
    private var pendingReplay: String?

    private var navigation: WKNavigation?
    private var loadTimeout: Task<Void, Never>?
    private var lastRecovery: Date?
    private var importID: UUID?
    private var importTimeout: Task<Void, Never>?

    func reload() {
        loadTimeout?.cancel()
        navigation = nil
        guard let url = Self.document, let board,
              let request = board.loadFileURL(url, allowingReadAccessTo: url) else {
            state = .failed
            return
        }
        state = .loading
        navigation = request
        loadTimeout = Task { [weak self] in
            do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
            self?.failed(request)
        }
    }

    func failed(_ request: WKNavigation?) {
        guard let request, request === navigation else { return }
        navigation = nil
        loadTimeout?.cancel()
        state = .failed
        board?.stopLoading()
    }

    func processStopped() {
        // One automatic retry, then give the user control if WebKit repeatedly exits.
        if let lastRecovery, Date().timeIntervalSince(lastRecovery) < 30 {
            loadTimeout?.cancel()
            navigation = nil
            state = .failed
            return
        }
        lastRecovery = Date()
        reload()
    }

    func loaded(_ request: WKNavigation?) async {
        guard let request, request === navigation, let board else { return }
        do {
            let value = try await board.callAsyncJavaScript(
                "return !!document.querySelector('#board [data-sq]') && typeof window.openRankshiftReplay === 'function'",
                contentWorld: .defaultClient
            )
            guard request === navigation else { return }
            guard value as? Bool == true else {
                failed(request)
                return
            }
            loadTimeout?.cancel()
            navigation = nil
            state = .ready
            #if RANKSHIFT_SIMULATOR_CHECK && targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("--rankshift-smoke") {
                await checkOfflineGame(board)
            }
            #endif
            if let pendingReplay { openReplay(pendingReplay) }
        } catch {
            failed(request)
        }
    }

    #if RANKSHIFT_SIMULATOR_CHECK && targetEnvironment(simulator)
    // Only the isolated simulator build runs this against a fresh data store.
    private func checkOfflineGame(_ board: WKWebView) async {
        guard let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first,
              ReplayFile.checkImports(),
              let code = ReplayFile.extract("#4o8r518.") else { return }
        let result = try? await board.callAsyncJavaScript(
            """
            const click = selector => document.querySelector(selector).click()
            const cells = () => document.querySelectorAll('#board [data-sq]').length
            const moves = () => document.querySelectorAll('.move').length
            if (location.protocol !== 'file:' || cells() !== 36) return false
            click('[data-act=settings]')
            click('[data-act=privacy]')
            if (!document.querySelector('#privacy[open] .policy h2')) return false
            click('#privacy button')
            if (!document.querySelector('#dialog[open] [data-act=privacy]')) return false
            click('#dialog [data-act=close]')
            click('#actions [data-act=new]')
            click('dialog [data-val=local]')
            click('dialog [data-act=start]')
            click('#board [aria-label^="a2 "]')
            click('#board [aria-label^="a3 "]')
            if (!document.querySelector('#board [aria-label^="a3 White pawn"]') || moves() !== 1) return false
            click('[data-act=undo]')
            if (!document.querySelector('#board [aria-label^="a2 White pawn"]') || moves() !== 0) return false
            window.openRankshiftReplay(code)
            return document.title.startsWith('Replay') && cells() === 64
            """,
            arguments: ["code": code],
            contentWorld: .defaultClient
        )
        let status = result as? Bool == true ? "passed" : "failed"
        try? status.write(to: cache.appendingPathComponent("rankshift-smoke.txt"),
                          atomically: true, encoding: .utf8)
    }
    #endif

    func cancelImport() {
        importID = nil
        importTimeout?.cancel()
        readingFile = false
    }

    func openFile(_ file: URL) {
        cancelImport()
        panel = nil
        pendingReplay = nil
        let id = UUID()
        importID = id
        readingFile = true
        importTimeout = Task { [weak self] in
            do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
            guard self?.importID == id else { return }
            self?.cancelImport()
            self?.showError = true
        }
        Task {
            let code = await Task.detached(priority: .userInitiated) {
                ReplayFile.readCode(from: file)
            }.value
            // A delayed document provider must not replace a newer selection.
            guard importID == id else { return }
            cancelImport()
            guard let code else {
                showError = true
                return
            }
            openReplay(code)
        }
    }

    func openReplay(_ input: String) {
        cancelImport()
        panel = nil
        guard let code = ReplayFile.extract(input) else {
            showError = true
            return
        }
        guard state == .ready, let board else {
            pendingReplay = code
            return
        }
        pendingReplay = nil
        Task {
            do {
                // No string interpolation of user input into JavaScript.
                _ = try await board.callAsyncJavaScript(
                    "window.openRankshiftReplay(code)",
                    arguments: ["code": code],
                    contentWorld: .defaultClient
                )
            } catch {
                showError = true
            }
        }
    }
}

struct GameBoard: UIViewRepresentable {
    @ObservedObject var game: GameModel

    func makeCoordinator() -> Coordinator { Coordinator(game: game) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        let scripts = config.userContentController
        if let url = Bundle.main.url(forResource: "NativeBridge", withExtension: "js"),
           let source = try? String(contentsOf: url, encoding: .utf8) {
            scripts.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd,
                                               forMainFrameOnly: true, in: .defaultClient))
        }
        scripts.add(context.coordinator, contentWorld: .defaultClient, name: "rankshift")
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.websiteDataStore = .default()
        let board = WKWebView(frame: .zero, configuration: config)
        board.navigationDelegate = context.coordinator
        board.isOpaque = false
        board.scrollView.contentInsetAdjustmentBehavior = .never
        board.allowsLinkPreview = false
        game.board = board
        Task { @MainActor in game.reload() }
        return board
    }

    func updateUIView(_ board: WKWebView, context: Context) {}

    static func dismantleUIView(_ board: WKWebView, coordinator: Coordinator) {
        board.navigationDelegate = nil
        board.configuration.userContentController.removeScriptMessageHandler(
            forName: "rankshift", contentWorld: .defaultClient
        )
        board.stopLoading()
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        let game: GameModel

        init(game: GameModel) { self.game = game }

        private func bundled(_ url: URL?) -> Bool {
            guard let url, let document = GameModel.document else { return false }
            return url.isFileURL && (url.host ?? "") == (document.host ?? "") &&
                url.standardizedFileURL.path == document.standardizedFileURL.path
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let allowed = action.targetFrame?.isMainFrame == true && bundled(action.request.url)
            decisionHandler(allowed ? .allow : .cancel)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            Task { await game.loaded(navigation) }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            game.failed(navigation)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            game.failed(navigation)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            game.processStopped()
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard game.state == .ready, game.panel == nil, !game.readingFile,
                  message.name == "rankshift", message.frameInfo.isMainFrame,
                  bundled(message.frameInfo.request.url), message.webView === game.board,
                  let body = message.body as? [String: String], let type = body["type"] else { return }
            switch type {
            case "library":
                game.panel = .init(code: nil)
            case "share":
                guard let value = body["code"], let code = ReplayFile.extract(value), code == value else {
                    game.showError = true
                    return
                }
                game.panel = .init(code: code)
            case "move" where game.haptics && game.panel == nil && UIApplication.shared.applicationState == .active:
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            default: break
            }
        }
    }
}
