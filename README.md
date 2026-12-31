# Website Launch

Offline checks for a rendered website and an evidence gate for a synthetic migration rehearsal. Maintained by ezStats. Use Node 24 or newer.

```sh
npm install --no-save https://github.com/ezStats-io/website-launch/releases/download/v0.1.0/ezstats-website-launch-0.1.0.tgz
npm exec -- website-launch demo --case broken
npm exec -- website-launch demo --case fixed
npm exec -- website-launch check ./dist
```

From a source checkout:

```sh
npm ci
npm test
node bin/website-launch.mjs demo --case broken --json
node bin/website-launch.mjs demo --case fixed --json
node bin/website-launch.mjs check /path/to/dist
node bin/website-launch.mjs skill install --client codex --dry-run
```

The broken rehearsal exits 3 for the missing redirect, duplicated navigation event and conversion for a rejected quote. The fixed rehearsal exits 0. Code 5 means required evidence is incomplete and 2 means input needs correction. Use the CLI's help for report and skill options. A report path must be new and outside the build. Relative skill paths are rooted in the current directory. Run `skill remove --client codex --apply` to remove intact installed copies.

Checks read local files and make no network calls. Tracking signals describe static markup. The migration gate accepts matching v1 fixture evidence only. The built-in demo uses synthetic records. No ezStats account is required.
