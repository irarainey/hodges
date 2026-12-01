Score the risk introduced by the change, not the quality of the existing code or its readiness to merge. Assess each area separately:

- Correctness and reliability: does the change give the right result for existing callers and stored data, including when work fails, is repeated or is interrupted? For a user interface change, consider whether people can still complete the task with a keyboard or assistive technology.
- Security: who can access data or perform an action, and what protects that boundary?
- Design and maintainability: does the structure make a specific change or test harder to carry out safely? For example, a new dependency might force an isolated test to contact a real service.
- Performance and resources: does the change materially affect latency, memory, storage, network calls or cost at the scale the evidence shows?

Use architecture and complexity to spot consequences, not as separate scores. A retry that saves twice is a correctness issue; don't also flag its extra branch as a design issue. If a refactor is intricate but no regression is evident, use the narrative to help the engineer follow it rather than penalising its size or shape.

Judge the change in the setting the evidence shows. What has to happen for someone to notice the problem? Who or what is affected, and can they recover? Account for checks and fallbacks that still work. Don't assume a public deployment, heavy traffic or sensitive data. Equally, losing the only copy of one person's work can be serious even in a small local tool.

Use the actual effect, not the worst outcome imaginable. Follow a changed input, call or state transition so a human engineer can see how the behaviour changes. Where a visible test supports a finding, say what it checks, not that it passed. An unfamiliar extension alone is not evidence that the file executes.
