import { RelayUsageSnapshotSchema } from '@miniapp/shared';
import { isRelayRecord } from '../../../infrastructure/relay-provider-client.js';

export const relayTokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
export const relayIdentity = (value: unknown): string | null =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 512 &&
  !/[\u0000-\u001f]/.test(value)
    ? value
    : null;

/**
 * Platform request id used to match the provider's own bill. apipaths (new-api) returns it in
 * `x-oneapi-request-id`; its generic `x-request-id` is a different trace id on non-stream responses,
 * so it must not be read first. The body `id` is `chatcmpl-<same id>` and is only a fallback.
 */
export function relayRequestId(
  provider: string,
  headers: Headers,
  bodyId?: unknown
): string | null {
  if (provider === 'apipaths') {
    const fromHeader = relayIdentity(headers.get('x-oneapi-request-id'));
    if (fromHeader) return fromHeader;
    const id = relayIdentity(bodyId);
    return id?.startsWith('chatcmpl-') ? relayIdentity(id.slice('chatcmpl-'.length)) : null;
  }
  return relayIdentity(headers.get('x-request-id') ?? headers.get('request-id'));
}

/** Cache/reasoning counters are subsets; they are never added to prompt/completion totals. */
export function relayUsageSnapshot(value: unknown) {
  const usage = isRelayRecord(value) ? value : {};
  const prompt = isRelayRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  const completion = isRelayRecord(usage.completion_tokens_details)
    ? usage.completion_tokens_details
    : {};
  return RelayUsageSnapshotSchema.parse({
    schema_version: 1,
    usage: {
      prompt_tokens: relayTokenCount(usage.prompt_tokens),
      completion_tokens: relayTokenCount(usage.completion_tokens),
      cached_tokens: relayTokenCount(prompt.cached_tokens),
      reasoning_tokens: relayTokenCount(completion.reasoning_tokens),
    },
    billing_detail: { match: 'pending', quota: null, conversion_version: null },
  });
}
