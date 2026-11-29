Review this as guidance for a reader, not as executable code. Do not score software architecture, runtime performance or code complexity. Assess only risks the edit introduces:

- Safety of guidance: could following a specific changed instruction expose private information, lose work or cause other harm?
- Completeness and consistency: did the edit remove a needed step or qualification, or introduce a contradiction a reader would encounter? For example, do the instructions tell the reader to use one option while the visible example uses another?
- Clarity: could a reader reasonably interpret the new wording in two materially different ways? Explain the difference it makes, not which wording you prefer.

Editorial preferences and rewording with the same meaning are OK. Clarity and completeness score at most 2. Reserve 3 or 4 for safety: show the changed guidance a reader would follow (or the safeguard they would now miss) and the concrete harm that follows. A confusing example is not a safety issue just because it mentions a sensitive operation.

Do not try to fact-check the document from a diff. A claim the evidence neither confirms nor contradicts is not a defect. For a contradiction, both details must still apply after the edit; old and replacement wording are not competing instructions. Examples in prose do not execute by themselves.

A log records events rather than instructing the reader. Review what the edited record communicates or discloses; an error printed in the log is not itself a regression introduced by the edit.
