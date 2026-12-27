# 0.3.2 verification checklist

- [x] Preserve the original public README commit, import reviewed source and verify the 0.3.1 tag
- [x] Install a locked toolchain, scan available history and build outputs, run dependency checks
- [x] Rebuild offline game, web player, multiplayer Worker and bundled iOS HTML
- [x] Verify a missing database ID stops deployment and a synthetic binding passes validation
- [x] Apply both migrations locally twice and exercise two seats on a disposable D1 database
- [x] Compare clean build digest, test local recovery and verify Cloudflare dry run
- [x] Exercise Chromium, Firefox and WebKit web paths and measure responsiveness
- [x] Publish source under the owner's GitHub account and run hosted security checks
- [x] Verify unsigned iPhone simulator build, launch and basic gameplay on Xcode 16.4
- [ ] Owner selects Cloudflare account and starts deployment via the button (deferred)
- [ ] Verify the new public host, provider recovery and account limits after deployment
- [ ] Physical Apple devices, distribution signing and store review

# 0.3.1 verification checklist

- [x] Identify baseline commit 61f962d, published version 6, two web delivery profiles, packaged iOS target and isolated test boundaries
- [x] Baseline technical release and disposable SQLite restore
- [x] Web control inventory and real-browser outcomes by scenario
- [x] Desktop, tablet and phone checks, including keyboard, touch and error recovery
- [x] Measure original and candidate with the same local workload
- [x] Gameplay, protocol, authorization, expiry, privacy and storage review
- [x] PWA, offline HTML and iOS review
- [x] Technical gate including history, build, dependencies and rollback
- [x] Rendered experience gate
- [x] Independent clean checkout gate
- [x] Publication and safe delivery check, or record blocker
- [x] Evidence report, residual risks and ownership handoff
