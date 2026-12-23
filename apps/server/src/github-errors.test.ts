import { expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));

import { execFile } from 'node:child_process';
import { requestGitHub } from './github.js';

const mockedExecFile = vi.mocked(execFile);

function rejectNextFailure(error: Error): void {
  mockedExecFile.mockImplementationOnce((...args) => {
    const callback = args.at(-1) as ((failure: Error) => void) | undefined;
    if (!callback) throw new Error('execFile callback was not provided');
    queueMicrotask(() => callback(error));
    return {} as ReturnType<typeof execFile>;
  });
}

function rejectNextRequest(stderr: string): void {
  rejectNextFailure(Object.assign(new Error(stderr), { stderr }));
}

it('recognizes gh bare HTTP rate-limit status and keeps the visible error sanitized', async () => {
  rejectNextRequest('gh: API rate limit exceeded for private user details (HTTP 403)');
  await expect(requestGitHub(['api', 'graphql'])).rejects.toMatchObject({
    code: 'GITHUB_RATE_LIMITED',
    message: 'GitHub request failed; check authentication, network and rate limits.',
  });
});

it('does not classify an ordinary HTTP 403 permission failure as transient', async () => {
  rejectNextRequest('gh: Resource not accessible by integration (HTTP 403)');
  await expect(requestGitHub(['api', 'graphql'])).rejects.toMatchObject({
    code: 'GITHUB_AUTHORIZATION_FAILED',
    message: 'GitHub request failed; check authentication, network and rate limits.',
  });
});

it('classifies HTTP 5xx responses as retryable without exposing response bodies', async () => {
  rejectNextRequest('HTTP/2 502 Server Error\\nSECRET_RESPONSE_BODY');
  await expect(requestGitHub(['api', 'graphql'])).rejects.toMatchObject({
    code: 'GITHUB_SERVER_ERROR',
    message: 'GitHub request failed; check authentication, network and rate limits.',
  });
});

it('classifies recognized connection timeouts as retryable network errors', async () => {
  const error = Object.assign(new Error('request timeout'), { code: 'ETIMEDOUT', stderr: '' });
  mockedExecFile.mockImplementationOnce((...args) => {
    const callback = args.at(-1) as ((failure: Error) => void) | undefined;
    if (!callback) throw new Error('execFile callback was not provided');
    queueMicrotask(() => callback(error));
    return {} as ReturnType<typeof execFile>;
  });
  await expect(requestGitHub(['api', 'graphql'])).rejects.toMatchObject({
    code: 'GITHUB_NETWORK_ERROR',
    message: 'GitHub request failed; check authentication, network and rate limits.',
  });
});

it('recognizes transient gh transport diagnostics when the CLI exits with status one', async () => {
  const diagnostics = [
    'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com',
    'Post "https://api.github.com/graphql": dial tcp 192.0.2.1:443: connect: connection refused',
    'Get "https://api.github.com/user": read tcp 192.0.2.2:443: i/o timeout',
    'Post "https://api.github.com/graphql": net/http: TLS handshake timeout',
  ];
  for (const stderr of diagnostics) {
    rejectNextFailure(Object.assign(new Error('gh failed'), { code: 1, stderr }));
    await expect(requestGitHub(['api', 'graphql'])).rejects.toMatchObject({
      code: 'GITHUB_NETWORK_ERROR',
      message: 'GitHub request failed; check authentication, network and rate limits.',
    });
  }
});

it('does not retry a child-process output-limit failure as a network failure', async () => {
  const error = Object.assign(new Error('stdout maxBuffer exceeded'), {
    code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', signal: 'SIGTERM', killed: true,
    stderr: 'error connecting to api.github.com',
  });
  rejectNextFailure(error);
  await expect(requestGitHub(['api', 'graphql'])).rejects.toMatchObject({
    code: 'GITHUB_REQUEST_FAILED',
    message: 'GitHub request failed; check authentication, network and rate limits.',
  });
});

it.each([
  [{ type: 'INSUFFICIENT_SCOPES', message: "The 'createUserList' field requires one of the following scopes: ['user'], but your token has only been granted the: ['repo'] scopes. private details" }, 'GITHUB_USER_SCOPE_REQUIRED'],
  [{ type: 'INSUFFICIENT_SCOPES', message: "This field requires one of the following scopes: ['repo']. private details" }, 'GITHUB_AUTHORIZATION_FAILED'],
  [{ type: 'FORBIDDEN', message: 'private details' }, 'GITHUB_AUTHORIZATION_FAILED'],
  [{ type: 'RATE_LIMITED', message: 'private details' }, 'GITHUB_RATE_LIMITED'],
  [{ type: 'UNPROCESSABLE', message: 'private details' }, 'GITHUB_GRAPHQL_VALIDATION_FAILED'],
  [{ extensions: { problems: [{ explanation: 'private details' }], value: 'private input' } }, 'GITHUB_GRAPHQL_VALIDATION_FAILED'],
  [{ message: 'private details' }, 'GITHUB_GRAPHQL_ERROR'],
])('classifies structured GraphQL failures from gh stdout without exposing inputs', async (error, code) => {
  rejectNextFailure(Object.assign(new Error('gh failed'), {
    stderr: 'gh: private details', stdout: JSON.stringify({ errors: [error] }),
  }));
  const request = requestGitHub(['api', 'graphql']);
  await expect(request).rejects.toMatchObject({ code });
  await expect(request).rejects.not.toThrow(/private (details|input)/);
});
