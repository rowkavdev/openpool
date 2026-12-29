export interface Option {
  readonly id: string;
  readonly scope: "docs" | "tests" | "code" | "maintenance" | "design";
  readonly effort: "small" | "medium" | "large";
}

export interface Review extends Option {
  readonly cost: number;
  readonly optIn: boolean;
}

export interface Context {
  readonly revision: number;
  readonly checkedAt: number;
  readonly expiresAt: number;
  readonly allowed: boolean;
  readonly budget: number;
  readonly used: number;
  readonly reserve: number;
  readonly reviews: readonly Review[];
}

export interface Packet {
  readonly v: 1;
  readonly offer: string;
  readonly instruction: string;
  readonly options: readonly Option[];
}

export type Result =
  | {readonly status: "held"; readonly authorized: false}
  | {readonly status: "suggested"; readonly authorized: false; readonly id: string};

export interface Picker {
  offer(): Packet | null;
  review(raw: string): Result;
  cancel(): void;
}

/** Supply synchronous, trusted local state. All times are integer milliseconds. */
export function createPicker(current: () => Context | null, now?: () => number): Picker;
