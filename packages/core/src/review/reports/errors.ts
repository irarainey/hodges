import type { RiskArea } from "./risk";

/** Review failures with a safe, actionable message for either host. */
export class ReviewError extends Error {}

export class ReviewModelsUnavailableError extends ReviewError {
  constructor(models: readonly string[]) {
    super(
      `Currently unavailable on GitHub Copilot: ${models.join(", ")}. Choose another model in Preferences → Models or retry when access returns.`,
    );
  }
}

export class ModelRetryDeferredError extends ReviewError {
  constructor() {
    super(
      "The model provider asked Hodges to wait longer than this request allows. Try again later.",
    );
  }
}

export const proseFields = [
  "summary",
  "score-reason",
  "finding-comment",
] as const;
export type ProseField = (typeof proseFields)[number];

export const reviewFormatDescriptions = {
  review:
    "The model returned JSON that doesn’t match the expected review format.",
  "invalid-json": "The model didn’t return valid JSON.",
  "invalid-fields": "The review object has missing or unexpected fields.",
  "description-verdict": "The description verdict is missing or unrecognised.",
  "description-explanation":
    "The description explanation must contain only a text reason.",
  "description-reason-format":
    "The verdict reason did not meet the prose or layout requirements.",
  "description-reason-length":
    "The verdict reason exceeded its word or character limit.",
  "description-note":
    "The context note is invalid for this verdict or exceeds its one-line format.",
  "description-copied-wording":
    "The description assessment copied the supplied wording.",
  "missing-scorecard": "The review is missing its scorecard.",
  "scorecard-shape": "The scorecard must be an object with the expected areas.",
  "scorecard-missing-area": "A required scorecard area is missing.",
  "scorecard-extra-area": "The scorecard contains an unexpected area.",
  "score-entry-shape": "The scorecard entry does not use the expected format.",
  "score-value": "The score must be an integer from 0 to 4, or null.",
  "score-reason-empty": "The score reason must be nonempty text.",
  "score-reason-multiline": "The score reason must be a single line.",
  "score-reason-length": "The score reason exceeds the character limit.",
  "score-document-limit": "Document clarity and completeness score at most 2.",
  "score-finding-mismatch":
    "A serious file score and its changed-line finding must match.",
  "invalid-summary":
    "The review explanation did not meet the prose or length requirements.",
  "summary-layout":
    "The summary did not use the expected paragraph, heading or bullet format.",
  "summary-word-limit": "The summary exceeded its word limit.",
  "summary-character-limit": "The summary exceeded its character limit.",
  "invalid-finding":
    "The review finding or its changed-line reference is invalid.",
  "missing-evidence": "The review does not account for its required evidence.",
  "overview-change-count":
    "The overview count does not match the reviewed change grouping.",
  "code-fence":
    "Describe the effect in prose instead of using a fenced code block.",
  "script-tag": "Describe the script's effect without including a script tag.",
  "diff-marker": "Explain the changed lines without quoting a diff.",
  "shell-marker":
    "Explain the action without quoting a shell prompt or script header.",
  "unbalanced-backticks": "Pair the unmatched backtick or remove it.",
  "invalid-inline-identifier":
    "Use backticks only for a simple name. Write labels as plain text and describe what an expression or command does.",
  "code-declaration": "Describe the declaration instead of writing it as code.",
  "code-statement": "Describe the statement's effect rather than quoting code.",
  "shell-command":
    "Describe what the command does without writing the command.",
} as const;

export class ReviewFormatError extends ReviewError {
  readonly description: string;
  readonly field?: ProseField;
  readonly scoreArea?: RiskArea;

  constructor(
    readonly correction: string,
    readonly kind: keyof typeof reviewFormatDescriptions = "review",
    options?:
      | { retries: number; cause: ReviewFormatError }
      | { field?: ProseField; scoreArea?: RiskArea },
  ) {
    const exhausted = options && "retries" in options ? options : undefined;
    const field =
      options && "field" in options ? options.field : exhausted?.cause.field;
    const scoreArea =
      options && "scoreArea" in options
        ? options.scoreArea
        : exhausted?.cause.scoreArea;
    const detail = field
      ? `In the ${field.replace("-", " ")}: ${reviewFormatDescriptions[kind]}`
      : scoreArea
        ? `In ${scoreArea}: ${reviewFormatDescriptions[kind]}`
        : reviewFormatDescriptions[kind];
    const description = exhausted
      ? `${detail} Hodges used all ${exhausted.retries} automatic retries.`
      : detail;
    super(`${description} Try the review again.`, exhausted);
    this.description = description;
    this.field = field;
    this.scoreArea = scoreArea;
  }
}

export class SummaryLengthError extends ReviewFormatError {
  constructor(
    readonly actualWords: number,
    readonly allowedWords: number,
    chars: number,
    overChars: boolean,
  ) {
    super(
      `Shorten only the summary to at most ${allowedWords} words and ${chars} characters. The current summary is ${actualWords} words including any supplied opening. Keep its distinct outcomes and the other supported fields.`,
      overChars ? "summary-character-limit" : "summary-word-limit",
      { field: "summary" },
    );
  }
}
