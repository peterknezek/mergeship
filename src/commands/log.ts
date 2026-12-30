/** Where a command tells people what it does. Never the place for its result. */
export interface Log {
  /** Shown only with --verbose. */
  debug(text: string): void;
  /** Hidden by --quiet. */
  info(text: string): void;
  /** Always shown. */
  warn(text: string): void;
}
