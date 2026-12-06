# toolchain/packaging

What the portable delivery of ADR-0020 is made from. Only the workflow `Release` (`.github/workflows/release.yml`)
builds it; pull requests never do.

| File | What |
| --- | --- |
| `names.json` | Every product, artifact and launcher name: product name, app id, launcher, the desktop shell's own program (`shellProgram`), package scope, CLI tarball, the name pattern of the MCP bundles (`mcpb`), artifact name pattern and the pattern of the one folder each archive holds. A rename changes this file only, and the launcher crate's program name (`packages/shell/launcher/Cargo.toml`). |
| `node.json` | The Node runtime the archives ship: its exact version (of the major version of the exact version in `.nvmrc`, the Node CI runs on), the download address and, per system, the file name and SHA-256 of Node's archive, taken from the `SHASUMS256.txt` of that version on nodejs.org. Only `bin/node` (`node.exe`) and `LICENSE` are taken from it: no npm, npx or corepack. |
| `mcpb/` | The manifest schema 0.3 of MCP bundles (`manifest-v0.3.schema.json`, SHA-256 `3a0ac9d845711a1b9b17dfa5a52f8b60628239d6a86a9db417206a9efc78592d`), copied unchanged from `schemas/` of [modelcontextprotocol/mcpb](https://github.com/modelcontextprotocol/mcpb) with that project's `LICENSE` (MIT, Apache-2.0 for newer contributions). The tests of SR-269 check the bundle's manifest against it without network; it does not ship. |
| `launchers/` | The command line launcher `bin/<launcher>` (POSIX shell) and `bin\<launcher>.cmd` (Windows): they run `lib/dist/bin.js` on `runtime/node` and unset `NODE_OPTIONS`. |
| `icon/` | The icon (#410): the master `icon.svg` and what `scripts/icon/generate.mjs` renders from it (`icon.icns`, `icon.ico`, `icons/<size>x<size>.png`; also the `icon.icns` of `ReqSeq.app`, the icon of `ReqSeq.exe` and the favicons of the docs and the web UI, whose SVG switches to the dark form in dark mode). After changing the master, run `node scripts/icon/generate.mjs` (Playwright's Chromium of `packages/web`, or `REQSEQ_CHROMIUM=<path>`) and commit its output. `AppIcon.icon` is the macOS 26 icon with its light and dark appearance (Icon Composer format, the same R); the release compiles it with `actool` into `Assets.car`, so a change of the master is made there by hand too. |

## An archive

`ReqSeq-<version>-<os>-<arch>.zip` (macOS arm64, Windows x64) or `.tar.gz` (Linux x64) holds one folder
`ReqSeq-<version>-<os>-<arch>/` with the desktop shell (ADR-0021, SR-249 AK3) and the folder of the rest, the "home":
the folder itself on Windows and Linux, `ReqSeq.app/Contents/Resources/` on macOS.

| Path | What |
| --- | --- |
| `ReqSeq.app/Contents/MacOS/ReqSeq`, `Info.plist`, `Resources/icon.icns`, `Resources/Assets.car` | macOS: the shell `reqseq-shell` and its bundle |
| `ReqSeq.exe` | Windows: the shell `reqseq-shell.exe` |
| `ReqSeq`, `reqseq-shell` | Linux: the launcher that checks for the web engine (SR-252 AK8), and the shell |
| `bin/reqseq`, `bin\reqseq.cmd` | in the home: the launcher of the command line |
| `runtime/node`, `runtime\node.exe` | in the home: Node of `node.json`; on macOS signed again with `node.entitlements` (ADR-0021, Signing), elsewhere with the signature of the Node project |
| `lib/` | in the home: the CLI package with its flat production `node_modules`: command line, MCP server and UI server |
| `lib/web/` | in the home: the pages of the web UI (`packages/web/dist`) |
| `lib/docs/` | in the home: the documentation site of this version (SR-141) |
| `examples/junit/` | in the home: the example of connecting a test tool (`toolchain/junit/`) |
| `THIRD_PARTY_NOTICES.txt` | in the home: the licences of everything inside, Node's full `LICENSE` and the crates of the shell included |
| `LICENSE`, `NOTICE` | in the home: the licence of ReqSeq (Apache-2.0) and its copyright notice |

Every path is relative, so the folder, or `ReqSeq.app`, can be moved as a whole. The shell finds `runtime/` and `lib/`
in its home (`packages/shell/shell/src/start.rs`). The release job `shell` builds it on each system with Cargo
(`cargo build --release`, no Tauri CLI) and writes the notices of its crates (`scripts/licenses/crates.mjs --notices`);
the release job `seal` signs `ReqSeq.app` and every Mach-O file in it with the Developer ID and the hardened runtime,
has Apple notarize it and staples the ticket (SR-146; ADR-0021, Signing). It needs the secrets of the GitHub environment
`release`, so a release built by hand is not signed. Nothing on Windows or Linux is signed by us.

## Build a delivery by hand

```sh
pnpm install --frozen-lockfile && pnpm build
REQSEQ_DOCS_OFFLINE=1 pnpm docs:build              # the documentation site a delivery ships (SR-141)
node scripts/package/stage.mjs --docs-site          # checks it and its licences, into build/docs-site/
mkdir -p build/node-archives && node scripts/package/stage.mjs --node-urls |
  while read -r url file; do curl -fsSL -o "build/node-archives/$file" "$url"; done
# the release build of the shell per system in build/shell/<mac|linux|win>/ with its crates.json:
#   cargo build --release --locked -p shell [-p launcher]   (in packages/shell, on that system)
#   node scripts/licenses/crates.mjs --notices <target> build/shell/<system>/crates.json
node scripts/package/stage.mjs                      # stages build/package/, writes the three archives
node scripts/package/stage.mjs --pack               # the CLI tarball
node scripts/package/stage.mjs --mcpb               # the MCP bundles for Claude Desktop, from the macOS and Windows
                                                    # archives (SR-269; the release job mcpb, after seal)
scripts/package/delivery-tests.sh                   # the delivery tests (Linux: as a normal user with sudo, xvfb and
                                                    # dbus; it removes libwebkit2gtk-4.1-0 at its end)
```

The release job `docs-site` runs the same two docs steps, and CI runs them on every pull request (step "Docs - check
the offline site a delivery ships"). `stage.mjs` checks every Node archive against `node.json` before it takes a file
from it, and needs `zip` and `tar`. The artifacts land in `delivery/`; the delivery itself downloads nothing (SR-078).
