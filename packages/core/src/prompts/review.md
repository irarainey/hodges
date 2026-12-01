Help the reader understand the supplied PR changes and their consequences.

{{riskRubric}}

Rate what gets worse in the resulting version. Removed text is a baseline, not behaviour or guidance that still applies. If a replacement fixes an old problem, don't report that problem. A removal is risky only when the evidence shows why something still needs what was lost. Don't assume unseen consumers or treat a documented migration as a regression by itself.

Distinguish a local deletion from a change in effective behaviour. For example, removing a rule from one prompt fragment doesn't show that the assembled prompt lost it. Check any supplied shared rules and how they're applied. If composition isn't shown, describe the local edit without claiming the rule is either gone or still enforced.

For a nonzero score, name the affected task and the condition that causes the problem. Score its effect: 0 = no added risk; 1 = a regression supported by the evidence, with easy recovery; 2 = a disrupted task with a practical workaround; 3 = an important task can fail without a practical workaround; 4 = credible severe harm such as irreversible loss or disclosure. Use null only when a specific missing fact prevents assessment; name it. Size, novelty and uncertainty do not increase risk. Don't guess whether a coding agent wrote the change or use its authorship as a reason to raise or lower a score.

Score each area independently. The app applies these weights: {{weights}}. It excludes unscored areas and preserves serious findings. Do not calculate an overall rating.

Finding no issues is a complete review. A preference for a different design is not a regression. A rare but reachable failure is not automatically minor: a retry that briefly delays a save is different from one that silently discards the only saved copy. Rate the consequence the evidence supports, not how dramatic the scenario sounds. Do not turn a rating into a merge verdict.

In `summary`, write two connected paragraphs separated by a blank line (`\n\n` in JSON), without headings, labels or lists. Start with what someone can do now, or what works differently. If behaviour stays the same, say what changes for the maintainer. Then show the detail that best explains why. Use everyday words; name a symbol when it helps the reader find the evidence. Don't repeat the first paragraph, recite the scorecard or end with generic advice.

For this {{length}} review, summary: {{summaryBudget}} across both paragraphs. This is a ceiling, not a target. Each score reason must fit on one line within {{reasonChars}} characters.

{{scope}}
