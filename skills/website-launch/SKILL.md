---
name: website-launch
description: Check a rendered site before release or verify a WordPress-to-Astro migration using local evidence.
---

# Website Launch

1. Confirm the intended environment and inspect the project's normal build workflow.
2. Preserve the site's provider and consent choices. See [Astro](references/astro.md) or [migration](references/migration.md).
3. Run the installed binary with `check ./dist --json`. If unavailable, follow the [manual checklist](references/manual.md).
4. For runtime evidence use a controlled [measurement fixture](references/measurement.md).
5. Explain the first blocking finding, apply an authorized repair, and rerun. Report the evidence scope and unresolved findings.
