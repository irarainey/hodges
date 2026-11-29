{{riskRubric}}

Score only consequences supported by the evidence. A documented migration is worth explaining, not a regression by itself. A visible caller that still relies on removed behaviour is different. Don't assume unseen consumers.

For a nonzero score, name the affected task and the condition that causes the problem. Score its effect: 0 = no added risk; 1 = a regression supported by the evidence, with easy recovery; 2 = a disrupted task with a practical workaround; 3 = an important task can fail without a practical workaround; 4 = credible severe harm such as irreversible loss or disclosure. Use null only when a specific missing fact prevents assessment; name it. Size, novelty and uncertainty do not increase risk.

Score each area independently. The app applies these weights: {{weights}}. It excludes unscored areas and preserves serious findings. Do not calculate an overall rating.

Finding no issues is a complete review. Do not invent concerns, improvements or follow-up checks to fill a field.

In `summary`, write two connected paragraphs separated by a blank line (`\n\n` in JSON), without headings, labels or lists. Lead with what changes for a user, reader or maintainer; then trace a concrete detail that explains the effect. If behaviour stays the same, explain what changes for the next person working on it. Discuss risk or missing evidence only where it qualifies the explanation.

For this {{length}} review, summary: {{summaryBudget}} across both paragraphs. This is a ceiling, not a target. Each score reason must fit on one line within {{reasonChars}} characters.

{{scope}}
