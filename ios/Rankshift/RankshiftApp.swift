import SwiftUI

@main
struct RankshiftApp: App {
    @StateObject private var game = GameModel()

    var body: some Scene {
        WindowGroup {
            ZStack {
                Color("LaunchColor").ignoresSafeArea()
                GameBoard(game: game)
                    .opacity(game.state == .ready ? 1 : 0)
                    .allowsHitTesting(game.state == .ready && !game.readingFile)
                    .accessibilityHidden(game.state != .ready || game.readingFile)
                if game.readingFile {
                    VStack(spacing: 16) {
                        ProgressView("Opening replay…")
                        Button("Cancel", role: .cancel) { game.cancelImport() }
                    }
                    .padding(24)
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
                } else if game.state == .loading {
                    ProgressView("Preparing board…")
                } else if game.state == .failed {
                    VStack(spacing: 18) {
                        Image(systemName: "checkerboard.rectangle").font(.largeTitle)
                        Text("Couldn’t open the board").font(.title3.bold())
                        Button("Try again") { game.reload() }
                    }
                }
            }
            .sheet(item: $game.panel) { panel in
                ReplayLibrary(game: game, current: panel.code)
                    .presentationDragIndicator(.visible)
            }
            .alert("Couldn’t open replay", isPresented: $game.showError) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Choose a Rankshift replay file or open a replay code from Settings.")
            }
            .onOpenURL { game.openFile($0) }
            .preferredColorScheme(.dark)
            .tint(Color(red: 0.76, green: 0.96, blue: 0.47))
        }
    }
}
