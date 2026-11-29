# 0008 — Keep line evidence for every serious file score

**Decision.** Every Risky or Dangerous file score needs a finding in its own scorecard area, anchored to changed lines. Keep at most three distinct findings per file unless four different areas each have a serious finding. In that case, keep one per area. Four notes in a single area are not an exception.

**Why.** The usual limit keeps diffs readable. Code and configuration each have four scorecard areas: a hard cap of three would force the model to omit evidence or understate a score. A single issue affecting several areas is not four independent findings.

**Consequence.** The [file report parser](../../packages/core/src/pull-report.ts) and [renderer validator](../../packages/web/src/api/review-payload.ts) accept the same exception. The scoring weights and severity thresholds do not change; a file with no serious findings has no line notes.
