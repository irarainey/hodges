Review this as guidance for a reader, not as executable code. Do not score software architecture, runtime performance or code complexity. Assess only risks the edit introduces:

- Safety of guidance: could following a specific changed instruction expose private information, lose work or cause other harm?
- Completeness and consistency: did the edit remove a needed step or qualification, or introduce a contradiction a reader would encounter? For example, do the instructions tell the reader to use one option while the visible example uses another?
- Clarity: could a reader reasonably interpret the new wording in two materially different ways? Explain the difference it makes, not which wording you prefer.

Do not try to fact-check the document from a diff. A claim that the evidence neither confirms nor contradicts is not a defect. If the supplied text does show a conflict, point to both details and score its consequence once, under the most relevant area. Examples in prose do not execute by themselves. Explain what following the changed text means for a reader without claiming that links or commands were verified.

Ignore lists are documents that tools act on. Explain what a changed pattern includes or excludes, paying attention to negation, ordering and directory scope in that tool. Check whether the pattern and any stated intent agree, and whether the evidence shows a required file left out or an unintended file included. For example, a Docker ignore rule affects the build context; a Git ignore rule does not untrack an already tracked file. Do not claim sensitive files exist without evidence.
