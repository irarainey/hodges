# 0008 — Keep line evidence for every serious file score

**Decision.** Every Risky or Dangerous file score needs a finding in its own scorecard area, anchored to changed lines. Keep at most three distinct findings per file unless four different areas each have a serious finding. In that case, keep one per area. Four notes in a single area are not an exception.

**Why.** The usual limit keeps diffs readable. Code and configuration each have four scorecard areas: a hard cap of three would force the model to omit evidence or understate a score. A single issue affecting several areas is not four independent findings.

A finding must describe a regression in the resulting version. A faulty replacement belongs on the added line. A removed line may be the anchor only when the assessment explains the consequence of losing it. In documentation, clarity and completeness alone cannot justify a serious finding; that requires a concrete safety consequence for the reader.

Before showing a serious finding, Hodges checks it in a fresh model session. When related code is available, the model gets short excerpts from the same commit. If the check fails, Hodges doesn't show the draft. After a push, an unchanged file diff isn't enough to reuse a checked report: a caller or safeguard may have changed. This also applies when the check dismissed the original warning.

A commit review compares the commit with its parent. Even if the other evidence needs shortening, the model gets the strongest serious finding from that comparison. It must check whether the consequence holds for the commit as a whole. A confirmed finding sets the minimum rating; a higher rating needs evidence that changes in different files compound the harm. If the evidence conflicts and the model can't resolve it, the review explains why and gives no numeric rating.

**Consequence.** The [file report parser](../../packages/core/src/review/reports/parse.ts) and [renderer validator](../../packages/web/src/api/review-payload.ts) accept the same four-area exception. The scoring weights do not change. If a file has no serious findings, Hodges adds no review notes. Comments posted by users are separate.
