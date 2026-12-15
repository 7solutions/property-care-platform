/**
 * One submission of a form at a time. A button disabled while `pending` is not enough: the
 * second click of a quick double click can arrive before React has re-rendered the button, and
 * useActionState queues it and runs it after the first, so a create form saved twice
 * (decided 2026-12-15). begin() is called in the form's onSubmit, end() when the action is done.
 */
export function createSubmitGuard() {
  let busy = false;
  return {
    /** True when this submit may go ahead; false while one is still running. */
    begin(): boolean {
      if (busy) return false;
      busy = true;
      return true;
    },
    end(): void {
      busy = false;
    },
    /** The action with end() after it, also when it fails. */
    wrap<S, R>(action: (state: S, formData: FormData) => Promise<R>) {
      return async (state: S, formData: FormData): Promise<R> => {
        try {
          return await action(state, formData);
        } finally {
          busy = false;
        }
      };
    },
  };
}
