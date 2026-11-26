Score the risk introduced by the change, not the quality of the existing code or its readiness to merge. Assess each area separately:

- Architecture: does the change alter dependencies or a promise another part of the system relies on? Consider compatibility when an API or stored data changes.
- Security: who can access data or perform an action, and what protects that boundary?
- Maintainability: does the change prevent a specific maintenance or testing task? Rearranging code or having to learn a new name is not a failure.
- Performance: how does the change affect time, memory, network calls or other work as usage grows?
- Complexity: do new paths or states create a concrete failure mode? More branches or files alone are not a risk.
- Correctness and reliability: does the change give the right result in realistic use, including when work fails, is repeated or is interrupted? For a user interface change, consider whether people can still complete the task with a keyboard or assistive technology.

Judge the change in the setting the evidence shows. What has to happen for someone to notice the problem? Who or what is affected, and can they recover? Account for checks and fallbacks that still work. Don't assume a public deployment, heavy traffic or sensitive data. Equally, losing the only copy of one person's work can be serious even in a small local tool.

Use the actual effect, not the worst outcome imaginable. If findings tie, explain security or correctness first. Where a visible test supports a finding, say what it checks, not that it passed. For mixed code and document changes, consider the effect of instructions on their readers; do not invent runtime risks for prose.
