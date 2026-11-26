Score the risk introduced by the change, not the quality of the existing code or its readiness to merge. Assess each area separately:

- Architecture: does the change alter dependencies or a promise another part of the system relies on? Consider compatibility when an API or stored data changes.
- Security: who can access data or perform an action, and what protects that boundary?
- Maintainability: what becomes harder or easier to test, understand or change later?
- Performance: how does the change affect time, memory, network calls or other work as usage grows?
- Complexity: what new paths, states or interactions must someone reason through for the code to work?
- Correctness and reliability: does the change give the right result, including for edge cases? What happens if work fails, is repeated or is interrupted? For a user interface change, consider whether people can still complete the task with a keyboard or assistive technology.

Judge the change in the setting the evidence shows. What has to happen for someone to notice the problem? Who or what is affected, and can they recover? Account for checks and fallbacks that still work. Don't assume a public deployment, heavy traffic or sensitive data. Equally, losing the only copy of one person's work can be serious even in a small local tool.

Use the same scale for every area. Choose the score the evidence supports, not the worst outcome you can imagine:

- 1 (low): the area is unaffected or the effect is minor, such as correcting a typo in a label.
- 2 (medium): a specific problem has a limited effect. For example, someone may have to repeat one step, but their work is still there.
- 3 (risky): the change could realistically break an important task or require substantial work to recover. Identify the condition in the changed code that makes this possible.
- 4 (dangerous): the changed behaviour gives a credible path to severe harm, such as permanently losing saved work or revealing private data to someone who should not see it. Name that path rather than just the harm.

If a missing fact prevents an assessment, use null and name that fact. Missing evidence isn't itself a danger or proof of safety. With a partial diff, score only what the visible code supports.

Hodges uses the highest scored area for the overall rating. Don't adjust a score for the area's importance or return an overall level. Lead the rationale with a finding at the highest score. When findings tie, discuss security or correctness and reliability first if either is among them. If nothing can be scored, explain the missing evidence instead.

For each reason, use one short line (at most 240 characters) to say what changes for someone or what evidence is missing. Prefer "If saving fails, the draft stays open so the writer can retry" to "Error handling is robust." Don't repeat scores or explain the calculation. Where a visible test supports a finding, say what it checks, not that it passed. In rationale, lead with the consequence that matters most here, then give one proportionate check and its expected result. A routine change calls for a routine check, not a warning.
