export class AppError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode = 500,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class NotFoundError extends AppError {
  constructor(entity: string, id: string) {
    super(`${entity} ${id} not found`, "not_found", 404);
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, "conflict", 409);
  }
}

/** Monthly product budget or per-run cost cap would be exceeded. Pauses the run for a CEO budget decision. */
export class BudgetExceededError extends AppError {
  constructor(
    message: string,
    readonly scope: "product_month" | "run",
    readonly remainingUsd: number,
  ) {
    super(message, "budget_exceeded", 402);
  }
}

/** The model output could not be coerced into the required schema after all repair attempts. */
export class StructuredOutputError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, "structured_output_failed", 502, details);
  }
}

/** The provider declined the request (safety refusal). Not retryable with the same input. */
export class ModelRefusalError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, "model_refusal", 422, details);
  }
}

/** The process executing a run stopped mid-step (restart, deploy, crash): found by RunRecovery.reconcile. */
export class RunInterruptedError extends AppError {
  constructor(runId: string) {
    super(`Run ${runId} was interrupted: the process executing it stopped`, "run_interrupted", 503);
  }
}

export class RunCancelledError extends AppError {
  constructor(runId: string) {
    super(`Run ${runId} was cancelled`, "run_cancelled", 409);
  }
}
