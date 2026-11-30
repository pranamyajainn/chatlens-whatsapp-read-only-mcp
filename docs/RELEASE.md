# Release checklist (do not run without Pranamya's yes)

ChatLens is built for reuse and possible sale, but nothing is published or sold until Pranamya decides, after a legal check (plan/ASSUMPTIONS.md D13).

## 1. Decisions and legal (Pranamya)

- [ ] Final product name. Must not contain "WhatsApp" (Meta trademark). Current working name: ChatLens.
- [ ] Legal check: WhatsApp Terms of Service and Meta's position on reading local app data; trademark use in docs ("works with WhatsApp" wording only, no logo).
- [ ] India DPDP Act review if ChatLens Cloud handles other people's chats: privacy policy, data processing terms, grievance contact.
- [ ] Privacy policy and terms of use written and published (the dashboard's /privacy page is a plain-words summary, not a policy).
- [ ] Decide pricing and who may install it.

## 2. Apple signing (needs an Apple Developer ID, $99/year)

- [ ] Enrol in the Apple Developer Program.
- [ ] Create a "Developer ID Application" certificate.
- [ ] Sign each binary with the entitlements Bun needs:
      `com.apple.security.cs.allow-jit`, `com.apple.security.cs.allow-unsigned-executable-memory`
      `codesign --entitlements entitlements.plist --options runtime --sign "Developer ID Application: …" dist/chatlens-darwin-arm64`
- [ ] Notarize: `xcrun notarytool submit … --wait`, then staple.
- [ ] Sign the Claude desktop bundle: `bunx @anthropic-ai/mcpb@2.1.2 sign dist/chatlens.mcpb`.
- [ ] Check on a clean Mac that Gatekeeper opens it without warnings and Full Disk Access sticks to the signed binary.

## 3. Build and test

- [ ] `scripts/ci.sh` passes (frozen lockfile, typecheck, lint, all tests, worker tests, secret scan, doctor --fixture).
- [ ] `bun run build` and `bun run bundle`.
- [ ] Real-device checks from plan/TASKS.md Phase 7 done on a personal and a business account.
- [ ] Version number bumped in package.json, src/version.ts, bundle/manifest.json.

## 4. Distribution

- [ ] GitHub release with both binaries, `install.sh`, `chatlens.mcpb`, SHA-256 sums.
- [ ] Optional: Homebrew tap.
- [ ] ChatLens Cloud deployed under the right account and domain (docs/DEPLOY.md), with the rate-limit rule.
- [ ] Support email and an incident plan (how to tell users to `chatlens pause` if WhatsApp changes or a bug is found).

## 5. After release

- [ ] Watch for WhatsApp app updates: run `chatlens doctor` after each one; schema changes show up as `schema_changed`.
- [ ] Re-check MCP SDK (v1 support ends around 2027-01-27; move to v2) and the MCP spec (2026-07-28 support in the cloud endpoint).
