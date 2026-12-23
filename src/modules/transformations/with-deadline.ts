import type { ServerResponse } from 'node:http';

import { AppException } from '@/core/errors/app-exception';

/**
 * Runs `work` with a signal that is aborted after `ms` or when the client
 * disconnects. The work must pass the signal on: that is what stops it.
 */
export async function withDeadline<T>(
  ms: number,
  response: ServerResponse,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const { signal } = controller;

  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error), {
      once: true,
    });
  });
  const timer = setTimeout(
    () => controller.abort(new AppException('gateway_timeout', 504)),
    ms,
  );
  // Nobody will read this answer, it only ends the request
  const onClose = () => controller.abort(new AppException('bad_request', 400));
  response.once('close', onClose);

  try {
    return await Promise.race([work(signal), aborted]);
  } catch (err) {
    // Aborted work fails with its own error, report the cause instead
    throw signal.aborted ? signal.reason : err;
  } finally {
    clearTimeout(timer);
    response.off('close', onClose);
  }
}
