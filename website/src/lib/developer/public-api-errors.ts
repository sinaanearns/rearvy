export class PublicApiIdempotencyConflictError extends Error {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = "PublicApiIdempotencyConflictError";
  }
}
