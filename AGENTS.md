# Bliss release conventions

- Publish only to `dev/crestt119` after explicit approval. Test locally first. Never push to `main` without separate authorization.
- Write commit titles, release notes, changelog entries and in-app update notices in English.
- Invent a distinct English name for each update, inspired by its main change. Use `Bliss X.Y.Z — Name` with no subtitle, epigraph or promotional intro.
- Prepend the new entry to `CHANGELOG.md`. Use concise emoji section headings, specific bullets and a platform/topic footer. Identify features that require a service rollout.
- Keep `renderer/release.mjs`, the README development link and both npm version fields in sync. Run `npm test` and the Electron UI checks before publishing.
