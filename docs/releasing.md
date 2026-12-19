# Releasing

Releases are built by GitHub Actions when a version tag is pushed. The workflow lives in
`.github/workflows/release.yml`.

## Versions

The version must be identical in three files, and the tag is `v` plus that version:

- `package.json` (`version`) - also shown on the Home page
- `src-tauri/Cargo.toml` (`version`) and `src-tauri/Cargo.lock` (the `sailway` package)
- `src-tauri/tauri.conf.json` (`version`)

The workflow fails early if any of them disagree with the tag.

## Cutting a release

1. Update the three versions and `CHANGELOG.md`. Run `cargo update -p sailway --offline` (or any
   `cargo check` in `src-tauri`) so `Cargo.lock` matches.
2. Commit to `main`, then tag and push:

   ```powershell
   git tag v1.0.1
   git push origin main v1.0.1
   ```

3. The **Windows release** workflow runs on `windows-latest`:
   it validates versions, runs `npm ci`, `npm test` and `npm run lint`, builds the Tauri app for
   `x86_64-pc-windows-msvc` with the NSIS bundler, checks that the executable is a real x64 binary,
   and publishes a GitHub release.

## Website

The web build is also published at <https://lucaslavallee.com/sailway/> (landing page, the app at `/sailway/app/`,
documentation, changelog, sitemap and `llms.txt`). After a release, run `npm run build` and copy `dist/`
into the `sailway/app` folder of the website repository (`src/sites/lucaslavallee.com`), and refresh the
generated landing, documentation and changelog pages. The site deploys on push to its `main` branch.

## Assets

Each release has two files (shown on the release page as `Sailway-<version>-windows-x64-setup.exe` and
`Sailway-<version>-windows-x64.exe`; the files themselves are named as below):

- `Sailway_<version>_x64-setup.exe` - the NSIS installer (registers the `.sail` association)
- `sailway.exe` - the standalone executable

Both require the Microsoft Edge WebView2 Runtime and are not code-signed. To add signing, supply a
certificate through the `bundle.windows` settings in `src-tauri/tauri.conf.json` and the workflow
secrets.

## Local installer build

```powershell
npm ci
npm run tauri -- build --bundles nsis
```

The output is under `src-tauri/target/release/bundle/nsis/`.
