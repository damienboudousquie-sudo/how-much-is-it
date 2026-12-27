export type ErrorCode =
  | "not_found"
  | "unavailable"
  | "api_key_missing"
  | "suspicious"
  | "invalid"
  | "rate_limited"
  | "login_off"
  | "login_failed"
  | "forbidden"
  | "signed_out";

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** The map itself cannot be computed (gone, suspicious, no such mods): asking again changes nothing. */
export function isPermanent(error: unknown): boolean {
  return error instanceof AppError && ["not_found", "suspicious", "invalid"].includes(error.code);
}
