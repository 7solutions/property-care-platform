"use client";

import { useActionState, useCallback, useState } from "react";
import { createSubmitGuard } from "./submit-guard";

/**
 * useActionState for a form that must not be sent twice (lib/submit-guard.ts): a submit while
 * the previous one is still running is dropped instead of queued. Same result as
 * useActionState; the button should still be disabled while `pending`.
 */
export function useGuardedActionState<State>(
  action: (state: Awaited<State>, formData: FormData) => State | Promise<State>,
  initialState: Awaited<State>,
) {
  const [guard] = useState(createSubmitGuard);
  const [state, dispatch, pending] = useActionState<State, FormData>(
    guard.wrap(async (previous: Awaited<State>, formData: FormData) => action(previous, formData)),
    initialState,
  );
  const guarded = useCallback(
    (formData: FormData) => {
      if (guard.begin()) dispatch(formData);
    },
    [guard, dispatch],
  );
  return [state, guarded, pending] as const;
}
