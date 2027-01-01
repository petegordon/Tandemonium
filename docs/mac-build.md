# Building the playtest's Mac app on your own Mac

For when GitHub has no macOS machine free. Normally GitHub builds and uploads everything
(`.github/workflows/build-windows.yml`); this does the Mac part by hand.

## Once

1. Apple's tools: `xcode-select --install`
2. Node 24 from https://nodejs.org
3. GitHub's `gh` from https://cli.github.com, then `gh auth login` (used to fetch the Windows build)
4. Save the World Tourist map key, by itself, in `~/.tandemonium-tourist-key`, then
   `chmod 600 ~/.tandemonium-tourist-key`. It is the `GOOGLE_MAPS_API_KEY` the builds use. GitHub
   doesn't show a saved secret again: copy it from a dev machine's `.env` or from Google Cloud.
   Never commit it.
5. Get the code, and check:

   ```
   git clone https://github.com/petegordon/tandemonium.git
   cd tandemonium
   bash scripts/mac-build.sh --check
   ```

## Each time

```
git pull
bash scripts/mac-build.sh --upload
```

It builds the newest `steam-publishing` in `~/tandemonium-mac-build`, adds GitHub's Windows build of the
same commit, asks before uploading, and can only set the playtest's `dev-private` branch. The first
upload asks for your Steam password and Steam Guard code; that is Valve's `steamcmd` asking, and the
script never sees them.

Without `--upload` it only builds, and says where the app is.

GitHub's own Mac job may still be waiting. Cancel that run, or let it finish: it uploads the same code.

Not for self-hosted runners: this repo is public, and a runner on your Mac could be made to run a
stranger's pull request.
