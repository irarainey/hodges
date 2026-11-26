Compare what the description and commits say with the evidence of what changed. Follow one important behaviour across the callers, data, configuration or tests the evidence covers. When a diff is supplied, check the file assessment against it and prefer the code if they disagree. Point out any important change the description omits, or any claim the evidence doesn't support.

For scope "group", assess only the supplied group. Preserve paths, changes, risks and gaps so another reviewer can connect them across groups. A groupReview summarises a group of changes; it is not a diff. When it's all you have for a change, use what it reports and don't claim you inspected the underlying diff.

For scope "whole PR", show how the pieces work together. Start with the outcome for a user or caller, then trace the steps that produce it. Describe each part by its job rather than listing filenames. Score each area for the combined change, not by averaging file or group ratings. If an interaction creates or reduces a risk, explain it in the relevant area's reason.

In summary, connect the change to its stated goal when one is given. In rationale, cite the relevant paths and distinguish what the evidence supports from what could not be checked. Never infer that an uninspected change is safe.
