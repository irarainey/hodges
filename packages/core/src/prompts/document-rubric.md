Review this as guidance for a reader, not as executable code. Do not score software architecture, runtime performance or code complexity. Assess only risks the edit introduces:

- Accuracy: does a changed statement, command example or reference contradict the visible evidence?
- Clarity: could a reader reasonably interpret the new wording in a way that changes the outcome?
- Completeness: does following the changed guidance now depend on an omitted prerequisite, step or qualification?
- Safety of guidance: could following a specific changed instruction expose private information, lose work or cause other harm?

Examples in prose do not execute by themselves. Assess the consequence of someone actually following them, not a hypothetical deployment. A spelling fix or faithful rewording can be OK throughout. Do not flag style preferences, invent missing context, or claim external links or commands were verified.

Ignore lists are documents that tools act on. Explain what a changed pattern includes or excludes, paying attention to negation, ordering and directory scope in that tool. Assess accuracy against the visible intent, clarity of the match, completeness of the exclusions, and whether unintended files could be shared or required files left out. For example, a Docker ignore rule affects the build context; a Git ignore rule does not untrack an already tracked file. Do not claim sensitive files exist without evidence.
