import {
  AndroidClientUpdateResponseSchema,
  CharacterWishDetailDataSchema,
  CharacterWishListDataSchema,
  ClientPolicySchema,
  GetModelCatalogDataSchema,
  PlazaWorkSchema,
  PublicReplyStyleOptionSchema,
  SelectModelDataSchema,
  UserSettingsSchema,
  VipStatusSchema,
  getNextDailyCheckinAt,
  type GetConversationData,
} from '@miniapp/shared';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { after, before, test } from 'node:test';
import { IDS, SURPLUS_PREVIEW_MODEL, WISH_IDS, makeData } from './data.js';
import { createPreviewServer } from './server.js';

test('Surplus Intelligence catalogue and model selection preserve public provider contracts', async () => {
  await post('/__preview/reset', { scenario: 'chat-surplus' });
  const initial = GetModelCatalogDataSchema.parse(
    (await (await fetch(api + '/api/v1/models/config')).json()).data
  );
  assert.equal(initial.selected_provider, 'surplus');
  assert.equal(initial.selected_provider_model_id, SURPLUS_PREVIEW_MODEL.provider_model_id);
  for (const modelId of ['preview-light', SURPLUS_PREVIEW_MODEL.id]) {
    const selected = SelectModelDataSchema.parse(
      (await (await post('/api/v1/models/select', { model_id: modelId })).json()).data
    );
    assert.equal(selected.model_id, modelId);
    assert.equal(
      selected.provider,
      modelId === SURPLUS_PREVIEW_MODEL.id ? 'surplus' : 'openrouter'
    );
    const generation = (await (await fetch(api + '/api/v1/generation-config')).json()).data;
    assert.equal(generation.config.selected_model_id, modelId);
  }
  assert.equal(
    (await post('/api/v1/models/select', { model_id: 'unconfigured-surplus' })).status,
    400
  );
});

test('check-in fixture returns a stable next Beijing midnight and rejects duplicate claims', async () => {
  await post('/__preview/reset', { scenario: 'standard' });
  const claim = (await (await post('/api/wallet/checkin', {})).json()).data.checkin;
  assert.equal(claim.next_claim_at, getNextDailyCheckinAt(claim.claimed_at));
  const state = (await (await fetch(api + '/api/wallet/checkin')).json()).data.checkin;
  assert.equal(state.last_claimed_at, claim.claimed_at);
  assert.equal(state.next_claim_at, claim.next_claim_at);
  assert.equal(state.can_claim, false);
  assert.equal((await post('/api/wallet/checkin', {})).status, 409);
});

let api: string;
test('startup invite binding returns a public terminal result and rejects invalid codes', async () => {
  await post('/__preview/reset', { scenario: 'standard' });
  assert.deepEqual(
    (await (await post('/api/invite/bind', { invite_code: 'Abcd1234' })).json()).data,
    { status: 'not_new_user' }
  );
  assert.deepEqual(
    (await (await post('/api/invite/bind', { invite_code: 'invalid' })).json()).data,
    { status: 'invalid_code' }
  );
});
let server: ReturnType<typeof createPreviewServer>['server'];
before(async () => {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const address = probe.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;
  await new Promise<void>((done) => probe.close(() => done()));
  ({ server } = createPreviewServer(port, port + 1));
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  api = `http://127.0.0.1:${port}`;
});

test('reply likes aggregate into character totals and remain idempotent and independent in branches', async () => {
  await post('/__preview/reset', { scenario: 'standard' });
  const beforeSocial = await (await fetch(api + `/api/characters/${IDS.character}/social`)).json();
  const messageId = '50000000-0000-4000-8000-000000000003';
  const path = `/api/v1/conversations/${IDS.session}/messages/${messageId}/like`;
  const setLike = (liked: boolean) =>
    fetch(api + path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ liked }),
    });
  assert.equal((await setLike(true)).status, 200);
  assert.equal((await setLike(true)).status, 200);
  const likedSocial = await (await fetch(api + `/api/characters/${IDS.character}/social`)).json();
  assert.equal(likedSocial.data.social.like_count, beforeSocial.data.social.like_count + 1);
  assert.equal(likedSocial.data.social.liked, false);
  const detail = (await (await fetch(api + `/api/v1/conversations/${IDS.session}`)).json())
    .data as GetConversationData;
  assert.equal(detail.messages.find((m) => m.id === messageId)?.liked, true);
  const branch = (
    await (
      await post(`/api/v1/conversations/${IDS.session}/branch`, {
        message_id: messageId,
        request_id: '53000000-0000-4000-8000-000000000003',
      })
    ).json()
  ).data as GetConversationData;
  assert.equal(branch.messages.find((m) => m.id === messageId)?.liked, false);
  assert.equal((await setLike(false)).status, 200);
  const final = (await (await fetch(api + `/api/v1/conversations/${IDS.session}`)).json())
    .data as GetConversationData;
  assert.equal(final.messages.find((m) => m.id === messageId)?.liked, false);
  const invalid = await fetch(api + path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ liked: true, user_id: 'forbidden' }),
  });
  assert.equal(invalid.status, 400);
  const state = await (await fetch(api + '/__preview/state')).json();
  assert.equal(state.wallet.credits, 3600);
  assert.deepEqual(
    await (await fetch(api + `/api/characters/${IDS.character}/social`)).json(),
    beforeSocial
  );
  await post('/__preview/reset', { scenario: 'chat-branch' });
  for (const turn of [199, 200]) {
    const result = await fetch(
      api +
        `/api/v1/conversations/${IDS.session}/messages/52000000-0000-4000-8000-${String(turn).padStart(12, '0')}/like`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ liked: true }),
      }
    );
    assert.equal(result.status, 200);
  }
  const multiple = await (await fetch(api + `/api/characters/${IDS.character}/social`)).json();
  assert.equal(multiple.data.social.like_count, beforeSocial.data.social.like_count + 2);
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
});
const post = (path: string, body: unknown) =>
  fetch(api + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });

test('fixture uses public shared contracts', () => {
  const data = makeData('http://127.0.0.1:3121');
  VipStatusSchema.parse(data.vip);
  UserSettingsSchema.parse(data.settings);
  for (const work of data.works) PlazaWorkSchema.parse(work);
  for (const style of data.generation.reply_style_options)
    PublicReplyStyleOptionSchema.parse(style);
});

test('unknown endpoints fail visibly and are recorded; external origins cannot reset', async () => {
  assert.equal((await fetch(api + '/api/not-implemented')).status, 501);
  const external = await fetch(api + '/__preview/reset', {
    method: 'POST',
    headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario: 'vip' }),
  });
  assert.equal(external.status, 403);
  assert.equal((await post('/__preview/reset', { scenario: 'undefined' })).status, 400);
});

test('scenario reset and check-in are repeatable; a second claim cannot add balance', async () => {
  await post('/__preview/reset', { scenario: 'vip' });
  const first = await post('/api/wallet/checkin', {});
  assert.equal((await first.json()).data.wallet.credits, 3750);
  assert.equal((await post('/api/wallet/checkin', {})).status, 409);
  await post('/__preview/reset', { scenario: 'standard' });
  const state = await (await fetch(api + '/__preview/state')).json();
  assert.equal(state.wallet.credits, 3600);
  assert.deepEqual(state.unhandled, []);
});

test('SSE reasoning respects the switch and preserves shared event framing', async () => {
  for (const enabled of [true, false]) {
    await post('/__preview/reset', { scenario: 'standard' });
    const res = await post(`/api/v1/conversations/${IDS.session}/messages`, {
      content: '继续走吧',
      thinking_enabled: enabled,
    });
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const frames = (await res.text())
      .trim()
      .split('\n\n')
      .map((frame) => JSON.parse(frame.slice(6)));
    assert.equal(frames[0].type, 'start');
    assert.equal(
      frames.some((frame) => frame.type === 'reasoning'),
      enabled
    );
    assert.equal(frames.at(-1).type, 'done');
    assert.ok(frames.some((frame) => frame.type === 'delta'));
  }
});

test('branch fixture retains at most 50 earlier turns and replays an uncertain creation', async () => {
  await post('/__preview/reset', { scenario: 'chat-branch' });
  const branch = await post(`/api/v1/conversations/${IDS.session}/branch`, {
    message_id: '52000000-0000-4000-8000-000000000060',
    request_id: '53000000-0000-4000-8000-000000000001',
  });
  assert.equal(branch.status, 200);
  const result = (await branch.json()).data;
  assert.equal(result.session.branch.inherited_turns, 50);
  assert.equal(result.session.branch.source_turn_index, 60);
  assert.equal(result.has_more, true);
  const firstPage = (
    await (
      await fetch(api + `/api/v1/conversations/${result.session.id}?before_turn_index=26`)
    ).json()
  ).data;
  assert.equal(firstPage.has_more, false);
  assert.match(
    firstPage.messages.find(
      (message: { role: string; turn_index: number }) =>
        message.role === 'assistant' && message.turn_index === 1
    ).content,
    /第 11 轮/
  );
  assert.ok(result.messages.every((message: { inherited: boolean }) => message.inherited));
  assert.equal((await (await fetch(api + '/api/v1/conversations')).json()).data.sessions.length, 2);

  await post('/__preview/reset', { scenario: 'chat-branch-error' });
  const input = {
    message_id: '52000000-0000-4000-8000-000000000020',
    request_id: '53000000-0000-4000-8000-000000000002',
  };
  assert.equal((await post(`/api/v1/conversations/${IDS.session}/branch`, input)).status, 503);
  const recovered = (
    await (await post(`/api/v1/conversations/${IDS.session}/branch`, input)).json()
  ).data;
  assert.equal(recovered.session.branch.inherited_turns, 20);
  assert.equal(recovered.has_more, false);
  const sessions = (await (await fetch(api + '/api/v1/conversations')).json()).data.sessions;
  assert.equal(sessions.length, 2);
  assert.equal(
    sessions.find((session: { id: string }) => session.id === IDS.session).message_count,
    40
  );
  assert.equal(
    (
      await post(`/api/v1/conversations/${IDS.session}/branch`, {
        ...input,
        message_id: '52000000-0000-4000-8000-000000000019',
      })
    ).status,
    409
  );
});

test('lobby fixture preserves 24h batches, lost-response idempotency and exposure ownership', async () => {
  await post('/__preview/reset', { scenario: 'lobby-rotation-lost-response' });
  const firstId = '74000000-0000-4000-8000-000000000001';
  const nextId = '74000000-0000-4000-8000-000000000002';
  const endpoint = '/api/characters/recommendation';
  const first = (await (await post(endpoint, { action: 'open', request_id: firstId })).json()).data;
  assert.equal(first.character_ids.length, 36);
  assert.equal(first.head_cards, undefined);
  const compact = (
    await (
      await post(endpoint, { action: 'open', request_id: firstId, include_head_cards: true })
    ).json()
  ).data;
  assert.deepEqual(
    compact.head_cards.map((card: { id: string }) => card.id),
    first.head_ids
  );
  const publicHead = (await (await fetch(api + '/api/characters?sort=recommended&limit=12')).json())
    .data.characters;
  assert.equal(publicHead.length, 12);
  assert.equal('greeting' in publicHead[0], false);
  const checkIds = `${publicHead[3].id},${publicHead[0].id}`;
  const checked = await fetch(api + '/api/characters?sort=recommended&limit=12&ids=' + checkIds);
  assert.deepEqual(
    (await checked.json()).data.characters.map((c: { id: string }) => c.id),
    checkIds.split(',')
  );
  assert.equal(
    (await fetch(api + '/api/characters?sort=recommended&limit=12&ids=invalid')).status,
    400
  );

  assert.equal(Date.parse(first.expires_at) - Date.parse(first.generated_at), 86400_000);
  const refresh = { action: 'refresh', request_id: nextId, expected_batch_id: firstId };
  assert.equal((await post(endpoint, refresh)).status, 503);
  const retry = (await (await post(endpoint, refresh)).json()).data;
  assert.equal(retry.batch_id, nextId);
  assert.equal(new Set(retry.character_ids).size, 36);
  assert.equal(retry.head_ids.filter((id: string) => first.head_ids.includes(id)).length, 0);
  assert.equal((await (await fetch(api + '/__preview/state')).json()).lobby.batches_created, 2);
  const exposure = { batch_id: nextId, character_ids: [retry.character_ids[0]] };
  assert.equal((await (await post(endpoint + '/exposures', exposure)).json()).data.accepted, 1);
  assert.equal((await (await post(endpoint + '/exposures', exposure)).json()).data.accepted, 0);
  assert.equal(
    (
      await (
        await post(endpoint + '/exposures', {
          ...exposure,
          batch_id: '74000000-0000-4000-8000-000000000099',
        })
      ).json()
    ).data.accepted,
    0
  );
  await post('/__preview/lobby', { advance_hours: 25 });
  const resumed = (
    await (
      await post(endpoint, {
        action: 'resume',
        request_id: '74000000-0000-4000-8000-000000000003',
        expected_batch_id: firstId,
      })
    ).json()
  ).data;
  assert.equal(resumed.batch_id, firstId);
  const renewed = (
    await (
      await post(endpoint, { action: 'open', request_id: '74000000-0000-4000-8000-000000000004' })
    ).json()
  ).data;
  assert.notEqual(renewed.batch_id, nextId);
});

test('wish fixtures expose anonymous public wishes, scope mine by author and keep support/response retries idempotent', async () => {
  await post('/__preview/reset', { scenario: 'wishes' });
  const wall = CharacterWishListDataSchema.parse(
    (await (await fetch(api + '/api/character-wishes')).json()).data
  );
  assert.equal(wall.items.length, 4);
  assert.ok(wall.items.every((wish) => wish.visibility === 'public'));
  assert.ok(wall.items.every((wish) => !('user_id' in wish)));
  const mine = CharacterWishListDataSchema.parse(
    (await (await fetch(api + '/api/character-wishes?scope=mine')).json()).data
  );
  assert.equal(mine.items.length, 2);
  assert.ok(mine.items.every((wish) => wish.is_mine));
  assert.ok(mine.items.some((wish) => wish.id === WISH_IDS.mineGarden));
  const support = () =>
    fetch(api + `/api/character-wishes/${WISH_IDS.adventure}/support`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ supported: true }),
    });
  assert.equal((await support()).status, 200);
  assert.equal((await support()).status, 200);
  const detail = CharacterWishDetailDataSchema.parse(
    (await (await fetch(api + `/api/character-wishes/${WISH_IDS.adventure}`)).json()).data
  );
  assert.equal(detail.wish.wanted_count, 19);
  assert.equal(detail.wish.supported, true);
  const respond = () =>
    post(`/api/character-wishes/${WISH_IDS.adventure}/responses`, {
      character_id: WISH_IDS.ownCard,
    });
  assert.equal((await respond()).status, 200);
  assert.equal((await respond()).status, 200);
  const responded = CharacterWishDetailDataSchema.parse(
    (await (await fetch(api + `/api/character-wishes/${WISH_IDS.adventure}`)).json()).data
  );
  assert.equal(responded.cards.length, 1);
  assert.equal(responded.wish.response_count, 1);
  await fetch(api + `/api/creator/characters/${WISH_IDS.ownCard}/visibility`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_revision: 1, visibility: 'private' }),
  });
  const hidden = CharacterWishDetailDataSchema.parse(
    (await (await fetch(api + `/api/character-wishes/${WISH_IDS.adventure}`)).json()).data
  );
  assert.equal(hidden.cards.length, 0);
  const notifications = (await (await fetch(api + '/api/notifications?scope=personal')).json()).data
    .notifications;
  assert.equal(notifications.length, 1, 'own responses do not notify the creator');
  assert.equal(notifications[0].action_path, `/wishes/${WISH_IDS.minePublic}`);
});

test('wish creation fixture rejects private requests, recovers without duplicates and validates the 500 character limit', async () => {
  await post('/__preview/reset', { scenario: 'wishes-error' });
  const input = {
    id: 'a1000000-0000-4000-8000-000000000006',
    body: '想和探险家一起找出海图的秘密。',
    visibility: 'public',
  };
  assert.equal(
    (await post('/api/character-wishes', { ...input, visibility: 'private' })).status,
    400
  );
  assert.equal((await post('/api/character-wishes', input)).status, 503);
  assert.equal((await post('/api/character-wishes', input)).status, 200);
  assert.equal((await post('/api/character-wishes', input)).status, 200);
  const mine = CharacterWishListDataSchema.parse(
    (await (await fetch(api + '/api/character-wishes?scope=mine')).json()).data
  );
  assert.equal(mine.items.filter((wish) => wish.id === input.id).length, 1);
  assert.equal(
    (await post('/api/character-wishes', { ...input, body: '想'.repeat(501) })).status,
    400
  );
  await fetch(api + `/api/character-wishes/${input.id}`, { method: 'DELETE' });
  assert.equal((await fetch(api + `/api/character-wishes/${input.id}`)).status, 404);
});

test('client-policy fixture matches shared ClientPolicySchema across standard and custom policy scenarios', async () => {
  await post('/__preview/reset', { scenario: 'standard' });
  const webPolicy = ClientPolicySchema.parse(
    (await (await fetch(api + '/api/client-policy?surface=web')).json()).data
  );
  assert.equal(webPolicy.navigation.tabs.length, 5);
  assert.equal(webPolicy.features['profile.account_switch'].state, 'enabled');

  const tgPolicy = ClientPolicySchema.parse(
    (await (await fetch(api + '/api/client-policy?surface=telegram')).json()).data
  );
  assert.equal(tgPolicy.features['profile.account_switch'].state, 'hidden');

  await post('/__preview/reset', { scenario: 'web-policy-custom' });
  const customPolicy = ClientPolicySchema.parse(
    (await (await fetch(api + '/api/client-policy?surface=web')).json()).data
  );
  assert.deepEqual(customPolicy.navigation.tabs, ['chats', 'characters', 'profile']);
  assert.equal(customPolicy.routes.dramas?.access, 'redirect');
  assert.equal(customPolicy.routes.creation?.access, 'placeholder');

  const androidPolicy = ClientPolicySchema.parse(
    (await (await fetch(api + '/api/client-policy?surface=android&schema_version=2')).json()).data
  );
  assert.equal(androidPolicy.surface, 'android');
  assert.equal(androidPolicy.features['auth.email'].state, 'enabled');
  assert.equal(androidPolicy.features['auth.telegram'].state, 'hidden');
  assert.equal(androidPolicy.features['payment.checkout'].state, 'enabled');
});

test('android client-update fixture matches AndroidClientUpdateResponseSchema across update scenarios', async () => {
  await post('/__preview/reset', { scenario: 'android-shell-required' });
  const required = AndroidClientUpdateResponseSchema.parse(
    (await (await fetch(api + '/api/client-update/android')).json()).data
  );
  assert.equal(required.enabled, true);
  assert.equal(required.shell?.min_supported_version, '2.0.0');

  await post('/__preview/reset', { scenario: 'android-shell-optional' });
  const optional = AndroidClientUpdateResponseSchema.parse(
    (await (await fetch(api + '/api/client-update/android')).json()).data
  );
  assert.equal(optional.shell?.latest_version, '1.2.0');

  await post('/__preview/reset', { scenario: 'android-update-error' });
  assert.equal((await fetch(api + '/api/client-update/android')).status, 500);
});

test('telegram miniapp-session fixture issues, reuses, overwrites on account switch, and rejects invalid initData', async () => {
  await post('/__preview/reset', { scenario: 'standard' });
  const init10001 = `user=${encodeURIComponent(JSON.stringify({ id: 10001, first_name: 'Alice' }))}&hash=fixture`;
  const init20002 = `user=${encodeURIComponent(JSON.stringify({ id: 20002, first_name: 'Bob' }))}&hash=fixture`;

  const bad = await fetch(api + '/api/auth/telegram/miniapp-session', {
    method: 'POST',
    headers: { 'X-Init-Data': 'invalid' },
  });
  assert.equal(bad.status, 401);

  const issued = await fetch(api + '/api/auth/telegram/miniapp-session', {
    method: 'POST',
    headers: { 'X-Init-Data': init10001 },
  });
  assert.equal(issued.status, 200);
  const setCookie = issued.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /preview_tg_session=10001/);
  const issuedData = (await issued.json()).data;
  assert.equal(issuedData.method, 'telegram');
  assert.equal(issuedData.telegramUserId, '10001');

  const reused = await fetch(api + '/api/auth/telegram/miniapp-session', {
    method: 'POST',
    headers: { 'X-Init-Data': init10001, Cookie: 'preview_tg_session=10001' },
  });
  assert.equal(reused.status, 200);
  assert.equal(reused.headers.get('set-cookie'), null);

  const switched = await fetch(api + '/api/auth/telegram/miniapp-session', {
    method: 'POST',
    headers: { 'X-Init-Data': init20002, Cookie: 'preview_tg_session=10001' },
  });
  assert.equal(switched.status, 200);
  assert.match(switched.headers.get('set-cookie') ?? '', /preview_tg_session=20002/);
  assert.equal((await switched.json()).data.telegramUserId, '20002');

  const session = await fetch(api + '/api/auth/session', {
    headers: { Cookie: 'preview_tg_session=20002' },
  });
  assert.equal(session.status, 200);
  assert.equal((await session.json()).data.telegramUserId, '20002');
});

test('recharge-checkout fixture supports order creation, poll settlement, expired order, and payment telemetry validation', async () => {
  await post('/__preview/reset', { scenario: 'recharge-checkout' });
  const createdRes = await post('/api/payment/orders', {
    plan_id: 'preview-credits-30',
    payment_type: 'alipay',
  });
  assert.equal(createdRes.status, 200);
  const created = (await createdRes.json()).data;
  assert.equal(created.order.status, 'pending');
  assert.match(
    created.pay_url,
    /^https:\/\/preview-pay\.local\/api\/payment\/bridge\?t=t1_preview_/
  );

  const firstPoll = await (await fetch(api + `/api/payment/orders/${created.order.id}`)).json();
  assert.equal(firstPoll.data.order.status, 'pending');
  const secondPoll = await (await fetch(api + `/api/payment/orders/${created.order.id}`)).json();
  assert.equal(secondPoll.data.order.status, 'completed');
  assert.equal(secondPoll.data.order.settled_by, 'query');

  const expiredRes = await (await fetch(api + `/api/payment/orders/EP${'e'.repeat(30)}`)).json();
  assert.equal(expiredRes.data.order.status, 'expired');

  const okTelemetry = await fetch(api + '/api/payment/telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify({
      t: 't1_' + 'a'.repeat(30),
      stage: 'bridge_to_cashier',
      duration_ms: 350,
      outcome: 'succeeded',
      launch_mode: 'wap',
    }),
  });
  assert.equal(okTelemetry.status, 204);

  const badTelemetry = await post('/api/payment/telemetry', {
    t: 't1_' + 'a'.repeat(30),
    stage: 'invalid_stage',
    duration_ms: -1,
    outcome: 'succeeded',
  });
  assert.equal(badTelemetry.status, 400);
});
