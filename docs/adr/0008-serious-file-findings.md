# 0008 — Keep line evidence for every serious file score

**Decision.** Every Risky or Dangerous file score needs a finding in its own scorecard area, anchored to changed lines. Keep at most three distinct findings per file unless four different areas each have a serious finding. In that case, keep one per area. Four notes in a single area are not an exception.

**Why.** The usual limit keeps diffs readable. Code and configuration each have four scorecard areas: a hard cap of three would force the model to omit evidence or understate a score. A single issue affecting several areas is not four independent findings.

A finding must describe a regression in the resulting version. A faulty replacement belongs on the added line. A removed line may be the anchor only when the assessment explains the consequence of losing it. In documentation, clarity and completeness alone cannot justify a serious finding; that requires a concrete safety consequence for the reader.

Before publishing a file with serious findings, check the candidates in a fresh model session against bounded, revision-pinned related source where available. Do not publish the first draft on verification failure. A checked report, including one where the warning was dismissed, cannot be promoted across revisions on file fingerprint alone: a caller or safeguard can change independently.

Commit synthesis receives the strongest serious finding from its own parent-relative diff, even when the remaining evidence must be condensed. The reviewer must validate the consequence, not copy its score. A confirmed finding is a minimum; escalation requires a supported cross-file consequence. An unresolved contradiction calls for an explanation and no numeric commit rating, not a forced red flag.

**Consequence.** The [file report parser](../../packages/core/src/review/reports/parse.ts) and [renderer validator](../../packages/web/src/api/review-payload.ts) accept the same four-area exception. The scoring weights do not change; a file with no serious findings has no line notes.
