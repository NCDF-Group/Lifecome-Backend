import { HttpStatus } from '@nestjs/common';

import { AppException } from './app-exception';

/** Where each status may move next. A status missing from the map, or mapped to `[]`, is final. */
export type TransitionMap = Record<string, readonly string[]>;

/** Throws a 409 with `code` unless `from` may move to `to`. Staying on the same status is always allowed. */
export function assertTransition(map: TransitionMap, from: string, to: string, code: string): void {
  if (from === to) return;
  if (!(map[from] ?? []).includes(to)) {
    throw new AppException(code, `This cannot move from ${from} to ${to}.`, HttpStatus.CONFLICT);
  }
}
