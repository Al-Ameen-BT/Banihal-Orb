# Product versioning and releases

The B2B application uses the **`v-nn-nn-YY`** versioning format:

- `v` — literal prefix
- `nn` — 2-digit major/release number (`01`, `02`, …)
- `nn` — 2-digit minor/month number (`01`–`12`, …)
- `YY` — 2-digit year (`26`, `27`, …)

Example: `v-01-12-26` (release `01` in month `12`, `2026`).

## One product version

`VERSION` is authoritative. Run commands from the repository root:

```bash
node scripts/version.mjs check
node scripts/version.mjs set v-01-12-26
node --test scripts/version.test.mjs
```

`set` synchronizes client/server package manifests, their lockfile root versions, and `server/src/product-version.json`. Dependency versions are preserved. Do not use separate `npm version` commands inside client/server or edit the generated API version file manually. An interrupted multi-file update is detected by `check`; rerun `set` before building.

The frontend embeds its package version at build time and shows it in the sidebar. The API embeds `product-version.json` into the compiled build; `/api/version` returns `{product,version}` and `/health` includes `version`. API and frontend artifacts can therefore be compared after rollout without relying on mutable runtime environment variables.

## Release procedure

1. Complete the changes and update `CHANGELOG.md`, including migrations, machine/client compatibility and rollback requirements.
2. Use `set` for the desired version (e.g. `node scripts/version.mjs set v-01-12-26`). Commit the version files and changelog with the source changes. Run version checks, tests, and both application typechecks/builds.
3. Confirm a clean tree with `git status --short` and verify the exact commit. Check the tag value before creating it:

   ```bash
   node scripts/version.mjs check --tag v-01-12-26
   git tag -a v-01-12-26 -m "BanihalOrb v-01-12-26"
   git push origin v-01-12-26
   ```

4. CI checks version consistency and requires a pushed `v-*` tag to match `VERSION`.
5. Build both artifacts from the same tagged commit. Compare the sidebar and `/api/version` after rollout.

Never reuse a released version for changed code. Increment `nn` (or update `YY`) and retain prior tags.
