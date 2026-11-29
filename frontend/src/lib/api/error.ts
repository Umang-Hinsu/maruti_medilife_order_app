import axios from 'axios';
import type { ApiErrorResponse } from '@/types/api';

const httpMessages: Record<number, string> = {
  400: 'Check the request fields.',
  401: 'Authentication required.',
  403: 'The server rejected this request.',
  404: 'The requested record was not found.',
  409: 'The request conflicts with current server data.',
  413: 'The request is too large.',
  422: 'The server could not validate the submitted data.',
  429: 'Too many requests. Try again later.',
  500: 'The server encountered an error.',
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status?: number,
    readonly details?: unknown,
    readonly data?: unknown,
    readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function normalizeApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (!axios.isAxiosError<Partial<ApiErrorResponse>>(error)) {
    return new ApiError('Unable to complete the request.', 'REQUEST_FAILED');
  }
  if (axios.isCancel(error)) return new ApiError('Request cancelled.', 'CANCELLED');
  if (!error.response) {
    return error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'
      ? new ApiError('The API request timed out.', 'TIMEOUT')
      : new ApiError('Could not reach the API.', 'NETWORK_ERROR');
  }
  const { status, data, headers } = error.response;
  const payload = data?.error;
  const retryAfter = headers['retry-after'];
  return new ApiError(
    typeof payload?.message === 'string' ? payload.message : httpMessages[status] ?? 'Request failed.',
    typeof payload?.code === 'string' ? payload.code : `HTTP_${status}`,
    status,
    payload?.details,
    data?.data,
    typeof retryAfter === 'string' ? retryAfter : undefined,
  );
}
