// Unit tests for Velt's Client-Side Cognitive Swarm engine.
// Run: npm run test:unit
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Resolve extensionless relative imports inside client/src/swarm/ for Node ESM test execution
// without altering tsconfig.json or Vite's bundler resolution.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.includes('/client/src/swarm/') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !specifier.endsWith('.ts')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const swarm = await import('../src/swarm/index.ts');

import type { StorageLike } from '../src/services/lobbyPrefs.ts';
import type { Channel, Member, ServerSummary } from '../src/types/api.ts';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Record<string, string>;
} {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

function throwingStorage(): StorageLike {
  return {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
}

function makeServer(id: string, name: string): ServerSummary {
  return {
    id,
    name,
    ownerId: 'user-1',
    iconUrl: null,
    role: 'owner',
    createdAt: '2026-01-01T00:00:00Z',
  };
}

beforeEach(() => {
  swarm.veltSwarmBus.clear();
});

// ---------------------------------------------------------------------------
// 1. Swarm Event Bus (bus.ts)
// ---------------------------------------------------------------------------

test('bus: pub/sub roteia tópicos específicos e curinga "*", e remove assinantes', () => {
  let clock = 1_000;
  const bus = swarm.createSwarmBus({ now: () => (clock += 10) });
  const profileEvents: string[] = [];
  const allEvents: string[] = [];

  const offProfile = bus.subscribe('profile.settings.saved', (ev) => {
    profileEvents.push(`${ev.agent}:${ev.summary}`);
  });
  const offAll = bus.subscribe('*', (ev) => {
    allEvents.push(ev.topic);
  });

  const ev1 = bus.publish('profile.settings.saved', 'AgentProfileEngine', 'Tags atualizadas', {
    tags: ['Gamer'],
  });
  bus.publish('social.graph.changed', 'AgentSocialGraph', 'DM registrada');

  assert.equal(ev1.seq, 1);
  assert.equal(ev1.timestamp, 1_010);
  assert.deepEqual(ev1.payload, { tags: ['Gamer'] });
  assert.deepEqual(profileEvents, ['AgentProfileEngine:Tags atualizadas']);
  assert.deepEqual(allEvents, ['profile.settings.saved', 'social.graph.changed']);

  offProfile();
  offProfile(); // idempotente
  bus.publish('profile.settings.saved', 'AgentProfileEngine', 'Bio salva');
  assert.equal(profileEvents.length, 1);
  assert.equal(allEvents.length, 3);
  offAll();
});

test('bus: assinante com erro é isolado e audit log respeita limite e clear()', () => {
  const bus = swarm.createSwarmBus({ maxLogSize: 3 });
  let healthyCalls = 0;

  bus.subscribe('user.context.updated', () => {
    throw new Error('Falha no widget');
  });
  bus.subscribe('user.context.updated', () => {
    healthyCalls += 1;
  });

  bus.publish('user.context.updated', 'AgentContextAwareness', 'E1');
  bus.publish('ui.layout.requested', 'AgentUIOrchestrator', 'E2');
  bus.publish('server.health.reported', 'AgentServerHub', 'E3');
  bus.publish('quality.adaptation.triggered', 'AgentQualityAdaptation', 'E4');

  assert.equal(healthyCalls, 1);
  assert.deepEqual(
    bus.getAuditLog().map((e) => e.summary),
    ['E2', 'E3', 'E4'],
  );
  assert.deepEqual(
    bus.getAuditLog(2).map((e) => e.summary),
    ['E3', 'E4'],
  );
  assert.deepEqual(bus.getAuditLog(0), []);

  let auditNotifications = 0;
  const offAudit = bus.subscribeAudit(() => {
    auditNotifications += 1;
  });
  bus.clear();
  assert.deepEqual(bus.getAuditLog(), []);
  assert.equal(auditNotifications, 1);
  offAudit();
});

// ---------------------------------------------------------------------------
// 2. Profile Engine (profileEngine.ts)
// ---------------------------------------------------------------------------

test('profileEngine: padrões seguros, persistência em velt.profile.v1 e sanitização', () => {
  assert.deepEqual(swarm.loadProfilePrefs(null), swarm.DEFAULT_PROFILE_PREFS);
  assert.deepEqual(swarm.loadProfilePrefs(throwingStorage()), swarm.DEFAULT_PROFILE_PREFS);
  assert.deepEqual(swarm.PROFILE_TAG_PRESETS, ['Gamer', 'Dev', 'Músico', 'Streamer', 'Estudos']);

  const storage = memoryStorage();
  const custom = swarm.mergeProfilePrefs(swarm.DEFAULT_PROFILE_PREFS, {
    bio: 'Jogando FPS e programando em Rust',
    customStatus: 'Em live 1080p60',
    tags: ['Gamer', 'Dev', 'Gamer', ''],
    adaptiveQuality: '720p',
    qualityPriority: 'stability',
    dataSaver: true,
    noiseSuppression: false,
    privacy: {
      allowFriendRequests: 'friends_of_friends',
      blockStrangerDms: true,
    },
    notifications: {
      mutedServerIds: ['srv-1', 'srv-1', 'srv-2'],
      quietHoursEnabled: true,
      quietStart: '22:30',
      quietEnd: '06:45',
    },
    integrations: { github: true, twitch: true },
  });

  swarm.saveProfilePrefs(storage, custom);
  assert.ok(swarm.PROFILE_PREFS_KEY in storage.data);
  const reloaded = swarm.loadProfilePrefs(storage);
  assert.deepEqual(reloaded, custom);
  assert.deepEqual(reloaded.tags, ['Gamer', 'Dev']);
  assert.deepEqual(reloaded.notifications.mutedServerIds, ['srv-1', 'srv-2']);
  assert.equal(reloaded.privacy.shareLiveMap, true);
  assert.equal(reloaded.integrations.spotify, false);

  // Dados corrompidos caem no padrão campo a campo
  const corrupt = memoryStorage({
    [swarm.PROFILE_PREFS_KEY]: JSON.stringify({
      adaptiveQuality: '4k',
      qualityPriority: 'unknown',
      dataSaver: 'sim',
      privacy: { allowFriendRequests: 'anyone', blockStrangerDms: 'no' },
      notifications: { quietStart: '99:99', quietEnd: 123, quietHoursEnabled: true },
      integrations: { spotify: 1, github: true },
    }),
  });
  const sanitized = swarm.loadProfilePrefs(corrupt);
  assert.equal(sanitized.adaptiveQuality, 'auto');
  assert.equal(sanitized.qualityPriority, 'quality');
  assert.equal(sanitized.dataSaver, false);
  assert.equal(sanitized.privacy.allowFriendRequests, 'everyone');
  assert.equal(sanitized.notifications.quietStart, '23:00');
  assert.equal(sanitized.notifications.quietEnd, '07:00');
  assert.equal(sanitized.integrations.spotify, false);
  assert.equal(sanitized.integrations.github, true);
  assert.doesNotThrow(() => swarm.saveProfilePrefs(throwingStorage(), custom));
});

test('profileEngine: horário silencioso (quiet hours) funciona antes e depois da meia-noite', () => {
  const overnight = { quietHoursEnabled: true, quietStart: '23:00', quietEnd: '07:00' };
  assert.equal(swarm.isQuietHoursActive(overnight, new Date(2026, 0, 1, 23, 30)), true);
  assert.equal(swarm.isQuietHoursActive(overnight, new Date(2026, 0, 2, 3, 15)), true);
  assert.equal(swarm.isQuietHoursActive(overnight, new Date(2026, 0, 2, 14, 0)), false);
  assert.equal(
    swarm.isQuietHoursActive({ ...overnight, quietHoursEnabled: false }, new Date(2026, 0, 2, 3, 0)),
    false,
  );
});

// ---------------------------------------------------------------------------
// 3. Quality Adaptation & Context Awareness & Innovation (contextAndInnovation.ts)
// ---------------------------------------------------------------------------

test('qualityAdaptation: adapta bitrate pela malha P2P, economia de dados, prioridade e RTT', () => {
  const solo = swarm.computeQualityRecommendation({
    adaptiveQuality: 'auto',
    qualityPriority: 'quality',
    dataSaver: false,
    peerCount: 1,
    rttMs: 18,
  });
  assert.equal(solo.resolutionLabel, '1080p60');
  assert.equal(solo.maxBitrateMbps, 8);

  const midMesh = swarm.computeQualityRecommendation({
    adaptiveQuality: 'auto',
    qualityPriority: 'quality',
    dataSaver: false,
    peerCount: 3,
    rttMs: 25,
  });
  assert.equal(midMesh.maxBitrateMbps, 4.5);

  const largeMesh = swarm.computeQualityRecommendation({
    adaptiveQuality: 'auto',
    qualityPriority: 'quality',
    dataSaver: false,
    peerCount: 5,
    rttMs: 30,
  });
  assert.equal(largeMesh.maxBitrateMbps, 2.5);
  assert.equal(largeMesh.resolutionLabel, '720p60');

  const highRtt = swarm.computeQualityRecommendation({
    adaptiveQuality: 'auto',
    qualityPriority: 'stability',
    dataSaver: false,
    peerCount: 1,
    rttMs: 185,
  });
  assert.equal(highRtt.resolutionLabel, '480p30');
  assert.equal(highRtt.maxBitrateMbps, 1.5);
  assert.equal(highRtt.modeBadge, 'Estabilidade');

  const saver = swarm.computeQualityRecommendation({
    adaptiveQuality: '1080p',
    qualityPriority: 'quality',
    dataSaver: true,
    peerCount: 1,
    rttMs: 10,
  });
  assert.equal(saver.resolutionLabel, '480p30');
  assert.equal(saver.maxBitrateMbps, 1.5);
  assert.equal(saver.modeBadge, 'Economia de Dados');
});

test('contextAwareness: gera período, saudação, modo e insights diários com virada de dia', () => {
  const lateCall = swarm.getContextSnapshot({
    inCall: true,
    serverCount: 2,
    onlineCount: 4,
    hour: 23,
    isDesktop: true,
  });
  assert.equal(lateCall.timePeriod, 'noite');
  assert.equal(lateCall.greeting, 'Boa noite');
  assert.equal(lateCall.modeLabel, 'Modo Noturno • Baixa Latência');

  const desktopGame = swarm.getContextSnapshot({
    inCall: true,
    serverCount: 2,
    onlineCount: 2,
    hour: 16,
    isDesktop: true,
  });
  assert.equal(desktopGame.timePeriod, 'tarde');
  assert.equal(desktopGame.modeLabel, 'Sessão Gamer');

  const focus = swarm.getContextSnapshot({
    inCall: false,
    serverCount: 1,
    onlineCount: 0,
    hour: 9,
    isDesktop: false,
  });
  assert.equal(focus.timePeriod, 'manhã');
  assert.equal(focus.greeting, 'Bom dia');
  assert.equal(focus.modeLabel, 'Modo Foco');

  // Usage insights em velt.insights.v1
  const storage = memoryStorage();
  const day1Morning = new Date(2026, 4, 10, 10, 0);
  const day1Night = new Date(2026, 4, 10, 21, 30);
  let insights = swarm.loadUsageInsights(storage, day1Morning);
  insights = swarm.recordCallSessionStart(insights, day1Morning);
  insights = swarm.recordCallMinute(insights, day1Morning, 5);
  insights = swarm.recordCallMinute(insights, day1Night, 15);
  swarm.saveUsageInsights(storage, insights);

  const reloadedSameDay = swarm.loadUsageInsights(storage, day1Night);
  assert.equal(reloadedSameDay.todayCallMinutes, 20);
  assert.equal(reloadedSameDay.totalCallMinutes, 20);
  assert.equal(reloadedSameDay.sessionsToday, 1);
  assert.equal(reloadedSameDay.peakHour, 21);

  const day2 = new Date(2026, 4, 11, 8, 0);
  const rolled = swarm.loadUsageInsights(storage, day2);
  assert.equal(rolled.todayCallMinutes, 0);
  assert.equal(rolled.sessionsToday, 0);
  assert.equal(rolled.totalCallMinutes, 20);
  assert.equal(rolled.peakHour, null);
});

test('innovationLayer: gera sugestões contextuais, persiste votos/dismiss e publica no bus', () => {
  const storage = memoryStorage();
  const bus = swarm.createSwarmBus();

  const ideas = swarm.generateInnovationIdeas({
    hasAudioTested: false,
    serverCount: 0,
    textChannelCount: 0,
    isDesktop: true,
    pttMode: 'normal',
  });
  const ids = ideas.map((i) => i.id);
  assert.ok(ids.includes('audio-calibration'));
  assert.ok(ids.includes('create-first-hub'));
  assert.ok(ids.includes('desktop-push-to-talk'));

  let votes = swarm.loadInnovationVotes(storage);
  votes = swarm.applyInnovationVote(votes, 'audio-calibration', 'up', { storage, bus });
  votes = swarm.applyInnovationVote(votes, 'create-first-hub', 'dismissed', { storage, bus });

  const persisted = swarm.loadInnovationVotes(storage);
  assert.deepEqual(persisted, {
    'audio-calibration': 'up',
    'create-first-hub': 'dismissed',
  });

  const refreshed = swarm.generateInnovationIdeas(
    {
      hasAudioTested: false,
      serverCount: 0,
      textChannelCount: 0,
      isDesktop: true,
      pttMode: 'normal',
    },
    persisted,
  );
  assert.equal(refreshed.find((i) => i.id === 'audio-calibration')?.vote, 'up');
  assert.equal(refreshed.find((i) => i.id === 'create-first-hub')?.vote, 'dismissed');
  const lastLog = bus.getAuditLog();
  assert.equal(lastLog.length, 2);
  assert.equal(lastLog[0].topic, 'innovation.idea.generated');
  assert.deepEqual(lastLog[1].payload, {
    ideaId: 'create-first-hub',
    vote: 'dismissed',
    votes: {
      'audio-calibration': 'up',
      'create-first-hub': 'dismissed',
    },
  });
});

// ---------------------------------------------------------------------------
// 4. Social Graph & Server Hub Agents (socialAndServerAgents.ts)
// ---------------------------------------------------------------------------

test('socialGraph: Friend Pulse (7 dias), clustering nos 5 grupos e status dinâmico', () => {
  const storage = memoryStorage();
  const bus = swarm.createSwarmBus();
  const now = 1_780_000_000_000;
  const eightDaysAgo = now - 8 * 24 * 60 * 60 * 1000;

  // Semear evento antigo (>7d) que deve ser descartado ao carregar/gravar
  swarm.savePulseStore(storage, {
    'u-bia': [{ at: eightDaysAgo, kind: 'dm' }],
  });

  swarm.recordInteraction('u-bia', 'dm', { storage, bus, now });
  swarm.recordInteraction('u-bia', 'call', { storage, bus, now: now + 1000 });
  const res = swarm.recordInteraction('u-bia', 'invite', { storage, bus, now: now + 2000 });

  assert.equal(res.pulseCount, 3);
  const socialEvent = bus.getAuditLog().at(-1);
  assert.equal(socialEvent?.topic, 'social.graph.changed');
  assert.ok(socialEvent?.payload && 'pulse' in socialEvent.payload);

  const memberSample: Member = {
    userId: 'u-bia',
    username: 'Bia',
    avatarUrl: null,
    role: 'member',
    status: 'online',
  };
  const biaFriend = swarm.friendFromMember(memberSample);

  const friends = [
    biaFriend,
    { id: 'u-caio', username: 'Caio', status: 'online' as const, inCall: true },
    { id: 'u-duda', username: 'Duda', status: 'online' as const, activity: 'Jogando Valorant' },
    { id: 'u-eva', username: 'Eva', status: 'offline' as const },
    { id: 'u-fabi', username: 'Fabi', status: 'pending' as const },
    { id: 'u-ana', username: 'Ana', status: 'online' as const },
  ];

  assert.equal(swarm.classifyFriendGroup(friends[1]), 'Em Call');
  assert.equal(swarm.classifyFriendGroup(friends[2]), 'Gamers');
  assert.equal(swarm.classifyFriendGroup(friends[0]), 'Disponíveis');
  assert.equal(swarm.classifyFriendGroup(friends[3]), 'Offline');
  assert.equal(swarm.classifyFriendGroup(friends[4]), 'Pendentes');

  const clusters = swarm.clusterFriends(friends, res.store, now + 3000);
  assert.deepEqual(
    clusters.map((c) => c.group),
    ['Em Call', 'Gamers', 'Disponíveis', 'Offline', 'Pendentes'],
  );

  // Dentro de 'Disponíveis', Bia (3 interações em 7d) vem antes de Ana (0 interações)
  const available = clusters.find((c) => c.group === 'Disponíveis')!;
  assert.deepEqual(
    available.friends.map((f) => f.username),
    ['Bia', 'Ana'],
  );
  assert.match(available.friends[0].formattedStatus, /3 interações/);
});

test('serverHubAgent: pin, reordenação customizada em velt.servers.order.v1 e healthScore', () => {
  const storage = memoryStorage();
  const servers = [makeServer('s1', 'Alpha'), makeServer('s2', 'Beta'), makeServer('s3', 'Gamma')];

  const reordered = swarm.reorderServerIds(['s1', 's2', 's3'], 's3', 's1');
  assert.deepEqual(reordered, ['s3', 's1', 's2']);

  const pinned = swarm.togglePinnedServerId([], 's2');
  assert.deepEqual(pinned, ['s2']);

  swarm.saveServerOrderPrefs(storage, { pinnedIds: pinned, orderIds: reordered });
  const loaded = swarm.loadServerOrderPrefs(storage);
  assert.deepEqual(loaded, { pinnedIds: ['s2'], orderIds: ['s3', 's1', 's2'] });

  const sorted = swarm.sortServersWithPrefs(servers, loaded);
  assert.deepEqual(
    sorted.map((s) => s.id),
    ['s2', 's3', 's1'],
  );

  const healthy = swarm.computeServerHealth({
    presenceConnected: true,
    callServerId: 's1',
    serverCount: 3,
    rttMs: 22,
  });
  assert.equal(healthy.health, 'healthy');
  assert.equal(healthy.healthScore, 100);

  const degraded = swarm.computeServerHealth({
    presenceConnected: false,
    callServerId: 's1',
    serverCount: 3,
  });
  assert.equal(degraded.health, 'degraded');
  assert.ok(degraded.healthScore > 0 && degraded.healthScore < 80);

  const offline = swarm.computeServerHealth({
    presenceConnected: false,
    callServerId: null,
    serverCount: 3,
  });
  assert.equal(offline.health, 'offline');
  assert.equal(offline.healthScore, 0);
});

// ---------------------------------------------------------------------------
// 5. Registry & React Hooks Smoke Check (index.ts)
// ---------------------------------------------------------------------------

test('index: SWARM_AGENTS_REGISTRY lista os 7 agentes e hooks renderizam no SSR sem erro', () => {
  assert.equal(swarm.SWARM_AGENTS_REGISTRY.length, 7);
  assert.deepEqual(
    swarm.SWARM_AGENTS_REGISTRY.map((a) => a.id),
    [
      'AgentUIOrchestrator',
      'AgentSocialGraph',
      'AgentServerHub',
      'AgentProfileEngine',
      'AgentQualityAdaptation',
      'AgentContextAwareness',
      'AgentInnovationLayer',
    ],
  );

  const bus = swarm.createSwarmBus();
  bus.publish('ui.layout.requested', 'AgentUIOrchestrator', 'Boot');
  const storage = memoryStorage();
  const sampleServers = [makeServer('s1', 'Velt HQ')];

  function SwarmSmokeHarness() {
    const audit = swarm.useSwarmAuditLog(10, bus);
    const profile = swarm.useProfileEngine({ storage, bus });
    const ctx = swarm.useContextAwareness(
      { inCall: false, serverCount: 1, onlineCount: 2, hour: 21, isDesktop: true },
      bus,
    );
    const quality = swarm.useQualityAdaptation(
      {
        adaptiveQuality: profile.profile.adaptiveQuality,
        qualityPriority: profile.profile.qualityPriority,
        dataSaver: profile.profile.dataSaver,
        peerCount: 2,
      },
      bus,
    );
    const insights = swarm.useUsageInsights(false, { storage, bus });
    const feed = swarm.useInnovationFeed(
      { hasAudioTested: false, serverCount: 1, textChannelCount: 1, isDesktop: true, pttMode: 'normal' },
      { storage, bus },
    );
    const social = swarm.useSocialGraph([], { storage, bus });
    const hub = swarm.useServerHubAgent(sampleServers, null, true, { storage, bus });

    return createElement(
      'div',
      null,
      `${audit.length}|${ctx.modeLabel}|${quality.resolutionLabel}|${insights.peakHourLabel}|${feed.ideas.length}|${social.clusters.length}|${hub.health}`,
    );
  }

  const html = renderToStaticMarkup(createElement(SwarmSmokeHarness));
  assert.match(html, /<div>1\|Pronto para Squad\|1080p30\|Sem registro\|\d+\|0\|healthy<\/div>/);
});

test('sync: hooks com storage externo permanecem compatíveis com publicação cruzada no bus', () => {
  const storage = memoryStorage();
  const bus = swarm.createSwarmBus();

  // Simula SettingsModal salvando perfil enquanto HomeOverview está montado com o mesmo storage/bus
  const nextProfile = swarm.mergeProfilePrefs(swarm.DEFAULT_PROFILE_PREFS, {
    adaptiveQuality: '480p',
    dataSaver: true,
    privacy: { shareLiveMap: false },
  });
  swarm.saveProfilePrefs(storage, nextProfile);
  bus.publish('profile.settings.saved', 'AgentProfileEngine', 'Perfil atualizado', {
    profile: nextProfile,
  });

  // Simula ServerSidebar fixando e reordenando servidor
  const nextOrder = { pinnedIds: ['s2'], orderIds: ['s2', 's1'] };
  swarm.saveServerOrderPrefs(storage, nextOrder);
  bus.publish('ui.layout.requested', 'AgentServerHub', 'Servidor fixado no topo', {
    orderPrefs: nextOrder,
  });

  // Simula FriendsView registrando interação DM
  swarm.recordInteraction('u-1', 'dm', { storage, bus, now: Date.now() });

  function SyncedConsumerHarness() {
    const profile = swarm.useProfileEngine({ storage, bus });
    const hub = swarm.useServerHubAgent(
      [makeServer('s1', 'One'), makeServer('s2', 'Two')],
      null,
      true,
      { storage, bus },
    );
    const social = swarm.useSocialGraph(
      [{ id: 'u-1', username: 'Alex', status: 'online' }],
      { storage, bus },
    );
    return createElement(
      'div',
      null,
      `${profile.profile.adaptiveQuality}|${profile.profile.dataSaver}|${profile.profile.privacy.shareLiveMap}|${hub.orderedServers.map((s) => s.id).join(',')}|${social.getPulse('u-1')}`,
    );
  }

  const html = renderToStaticMarkup(createElement(SyncedConsumerHarness));
  assert.equal(html, '<div>480p|true|false|s2,s1|1</div>');
});

// ---------------------------------------------------------------------------
// 6. Ghost Mode & Content Shield (profileEngine.ts - Feature 5)
// ---------------------------------------------------------------------------

test('profileEngine: Ghost Mode, visibilidade seletiva e Content Shield com sanitização segura', () => {
  assert.equal(swarm.DEFAULT_PROFILE_PREFS.presenceMode, 'online');
  assert.deepEqual(swarm.DEFAULT_PROFILE_PREFS.ghostVisibleFriendIds, []);
  assert.equal(swarm.DEFAULT_PROFILE_PREFS.contentShield.enabled, true);
  assert.equal(swarm.DEFAULT_PROFILE_PREFS.contentShield.hideSpoilers, true);
  assert.equal(swarm.DEFAULT_PROFILE_PREFS.contentShield.blurUnknownTechnicalTerms, false);

  const onlineMeta = swarm.getPresenceStatusMeta('online');
  assert.equal(onlineMeta.label, 'Online');
  assert.equal(onlineMeta.silenceNonCritical, false);

  const focusedMeta = swarm.getPresenceStatusMeta('focused');
  assert.equal(focusedMeta.label, 'Focado');
  assert.equal(focusedMeta.silenceNonCritical, true);

  const ghostMeta = swarm.getPresenceStatusMeta('ghost_selective');
  assert.equal(ghostMeta.label, 'Fantasma Seletivo');
  assert.equal(ghostMeta.silenceNonCritical, true);

  const invisibleMeta = swarm.getPresenceStatusMeta('invisible');
  assert.equal(invisibleMeta.label, 'Invisível');
  assert.equal(invisibleMeta.silenceNonCritical, true);

  const selectivePrefs = swarm.mergeProfilePrefs(swarm.DEFAULT_PROFILE_PREFS, {
    presenceMode: 'ghost_selective',
    ghostVisibleFriendIds: ['u-vip', ' u-vip ', ''],
  });
  assert.equal(swarm.isVisibleToPeer(selectivePrefs, 'u-vip'), true);
  assert.equal(swarm.isVisibleToPeer(selectivePrefs, 'u-outro'), false);
  assert.equal(swarm.isVisibleToPeer(selectivePrefs, ''), false);

  const focusedPrefs = swarm.mergeProfilePrefs(selectivePrefs, { presenceMode: 'focused' });
  assert.equal(swarm.isVisibleToPeer(focusedPrefs, 'u-outro'), true);

  const invisiblePrefs = swarm.mergeProfilePrefs(selectivePrefs, { presenceMode: 'invisible' });
  assert.equal(swarm.isVisibleToPeer(invisiblePrefs, 'u-vip'), false);

  // Content Shield: ||spoiler||, spoiler:, mutedKeywords, termos técnicos e enabled=false
  const spoilerPipe = swarm.evaluateContentShield(
    'No final ||o chefe secreto era o aliado||',
    swarm.DEFAULT_PROFILE_PREFS.contentShield,
  );
  assert.equal(spoilerPipe.shielded, true);
  assert.ok(spoilerPipe.reason);
  assert.ok(spoilerPipe.matchedTerms.includes('spoiler'));

  const spoilerPrefix = swarm.evaluateContentShield(
    'Spoiler: episódio 10 tem reviravolta',
    swarm.DEFAULT_PROFILE_PREFS.contentShield,
  );
  assert.equal(spoilerPrefix.shielded, true);

  const keywordShield = swarm.evaluateContentShield('Hoje tem final de Valorant no server', {
    enabled: true,
    hideSpoilers: false,
    mutedKeywords: ['valorant', 'ranking'],
    blurUnknownTechnicalTerms: false,
  });
  assert.equal(keywordShield.shielded, true);
  assert.deepEqual(keywordShield.matchedTerms, ['valorant']);

  const techHidden = swarm.evaluateContentShield(
    'O borrow checker reclamou do lifetime elision no mutex',
    {
      enabled: true,
      hideSpoilers: false,
      mutedKeywords: [],
      blurUnknownTechnicalTerms: true,
    },
  );
  assert.equal(techHidden.shielded, true);
  assert.ok(techHidden.matchedTerms.length >= 2);

  const cleanCasual = swarm.evaluateContentShield('Vamos abrir uma call rápida de 10 minutos?', {
    enabled: true,
    hideSpoilers: true,
    mutedKeywords: ['valorant'],
    blurUnknownTechnicalTerms: true,
  });
  assert.equal(cleanCasual.shielded, false);
  assert.equal(cleanCasual.reason, null);
  assert.deepEqual(cleanCasual.matchedTerms, []);

  const disabledShield = swarm.evaluateContentShield('Spoiler: ||tudo visível|| valorant', {
    enabled: false,
    hideSpoilers: true,
    mutedKeywords: ['valorant'],
    blurUnknownTechnicalTerms: true,
  });
  assert.equal(disabledShield.shielded, false);

  // Sanitização de payload corrompido
  const corrupt = swarm.sanitizeProfilePrefs({
    presenceMode: 'ninja_mode',
    ghostVisibleFriendIds: [42, ' f1 ', 'f1'],
    contentShield: { enabled: 'sim', hideSpoilers: 123, mutedKeywords: ['  spoiler ', 99] },
  });
  assert.equal(corrupt.presenceMode, 'online');
  assert.deepEqual(corrupt.ghostVisibleFriendIds, ['f1']);
  assert.equal(corrupt.contentShield.enabled, true);
  assert.equal(corrupt.contentShield.hideSpoilers, true);
  assert.deepEqual(corrupt.contentShield.mutedKeywords, ['spoiler']);
});

// ---------------------------------------------------------------------------
// 7. Dynamic Context Rooms (contextRooms.ts - Feature 1)
// ---------------------------------------------------------------------------

test('contextRooms: detecta tópicos, extrai URLs/código, faz morph e arquiva após 10 min TTL', () => {
  const reactTopic = swarm.detectTopicFromMessages([
    {
      authorName: 'Ana',
      content: 'Alguém revisa esse `useEffect(() => sync())` no Vite? https://react.dev/reference/react/useEffect.',
    },
    {
      authorName: 'Bia',
      content: 'Tenta memoizar com React hooks e zustand',
    },
  ]);
  assert.equal(reactTopic.topic, 'React Hooks');
  assert.equal(reactTopic.iconKey, 'code');
  assert.ok(reactTopic.pinnedNotes.includes('https://react.dev/reference/react/useEffect'));
  assert.ok(reactTopic.pinnedNotes.includes('useEffect(() => sync())'));

  const rustTopic = swarm.detectTopicFromMessages([
    { content: 'O cargo build no Tauri com tokio e borrow checker ficou instantâneo' },
  ]);
  assert.equal(rustTopic.topic, 'Rust & Systems');
  assert.equal(rustTopic.iconKey, 'code');

  const dinnerTopic = swarm.detectTopicFromMessages([
    { content: 'Bora pedir pizza ou sushi para o jantar hoje?' },
  ]);
  assert.equal(dinnerTopic.topic, 'Planejamento Jantar');
  assert.equal(dinnerTopic.iconKey, 'utensils');

  const gameTopic = swarm.detectTopicFromMessages([
    { content: 'Fechando squad ranked no Valorant, falta 1 pro lobby' },
  ]);
  assert.equal(gameTopic.topic, 'Jogatina / Squad');
  assert.equal(gameTopic.iconKey, 'gamepad');

  const musicTopic = swarm.detectTopicFromMessages([
    { content: 'Montei uma playlist lofi no Spotify pra tocar violão e chill' },
  ]);
  assert.equal(musicTopic.topic, 'Música & Chill');
  assert.equal(musicTopic.iconKey, 'music');

  const designTopic = swarm.detectTopicFromMessages([
    { content: 'Ajustei o wireframe no Figma com nova paleta Cyber Ciano e tipografia' },
  ]);
  assert.equal(designTopic.topic, 'Design & UI');
  assert.equal(designTopic.iconKey, 'sparkles');

  const customTopic = swarm.detectTopicFromMessages([
    { content: 'Roteiro de viagem para Floripa com trilha na ilha' },
    { content: 'Confirmar pousada em Floripa e horário da trilha' },
  ]);
  assert.ok(customTopic.topic.length > 0);
  assert.ok(customTopic.keywords.includes('floripa'));

  // Ciclo de vida: spawn -> persistência -> morph -> expiração 10 min TTL
  const storage = memoryStorage();
  const t0 = 1_780_000_000_000;
  const members: Member[] = [
    { userId: 'u-1', username: 'Ana', avatarUrl: null, role: 'owner', status: 'online' },
    { userId: 'u-2', username: 'Caio', avatarUrl: null, role: 'member', status: 'online' },
  ];
  const room = swarm.createContextRoom(
    {
      serverId: 'srv-1',
      creatorUserId: 'u-1',
      messages: [{ content: 'Debatendo React hooks e useMemo https://vitejs.dev' }],
      now: t0,
    },
    members,
    ['Dev'],
  );
  assert.equal(room.status, 'active');
  assert.equal(room.expiresAt, t0 + swarm.CONTEXT_ROOM_TTL_MS);
  assert.equal(room.iconKey, 'code');
  assert.deepEqual(room.activeParticipantIds, ['u-1']);
  assert.ok(room.interestedUserIds.includes('u-2'));

  const morphed = swarm.morphContextRoomTopic(
    room,
    [{ content: 'Pausa nos códigos! Partiu squad de Valorant e CS2' }],
    t0 + 60_000,
  );
  assert.equal(morphed.topic, 'Jogatina / Squad');
  assert.equal(morphed.iconKey, 'gamepad');
  assert.equal(morphed.expiresAt, t0 + 60_000 + swarm.CONTEXT_ROOM_TTL_MS);
  assert.ok(morphed.pinnedNotes.includes('https://vitejs.dev'));

  swarm.saveContextRooms(storage, [morphed]);
  const activeBeforeTtl = swarm.loadContextRooms(storage, t0 + 5 * 60_000);
  assert.equal(activeBeforeTtl[0].status, 'active');

  const archivedAtTtl = swarm.loadContextRooms(
    storage,
    t0 + 60_000 + swarm.CONTEXT_ROOM_TTL_MS,
  );
  assert.equal(archivedAtTtl[0].status, 'archived');
});

// ---------------------------------------------------------------------------
// 8. Community Co-Pilot (communityCopilot.ts - Feature 2)
// ---------------------------------------------------------------------------

test('communityCopilot: mediação de atrito, Thread TL;DR e Smart Onboarding sem inventar canais', () => {
  const calmChat = swarm.detectConversationFriction([
    { id: '1', authorName: 'Ana', content: 'CONSEGUIMOS SUBIR A BUILD!!' },
    { id: '2', authorName: 'Bia', content: 'Show demais, ficou muito rápido!' },
  ]);
  assert.equal(calmChat.detected, false);

  const heatedChat = swarm.detectConversationFriction([
    { id: '1', authorName: 'Leo', content: 'VOCÊ NÃO ENTENDE NADA, ISSO TÁ UM LIXO!!' },
    { id: '2', authorName: 'Gui', content: 'CALA A BOCA QUE A CULPA É SUA!!' },
  ]);
  assert.equal(heatedChat.detected, true);
  assert.equal(heatedChat.severity, 'medium');
  assert.deepEqual(heatedChat.authors, ['Leo', 'Gui']);
  assert.ok(heatedChat.suggestion.length > 10);

  const singleHostile = swarm.detectConversationFriction([
    { id: '1', authorName: 'Leo', content: 'Esse comentário foi idiota' },
    { id: '2', authorName: 'Ana', content: 'Vamos manter a conversa técnica por favor.' },
  ]);
  assert.equal(singleHostile.detected, true);
  assert.equal(singleHostile.severity, 'low');

  // TL;DR exige >= 3 mensagens
  assert.equal(
    swarm.generateThreadTldr(
      [
        { id: '1', authorName: 'Ana', content: 'Oi' },
        { id: '2', authorName: 'Bia', content: 'Tudo bem?' },
      ],
      'geral',
    ),
    null,
  );

  const tldr = swarm.generateThreadTldr(
    [
      { id: '1', authorName: 'Ana', content: 'Alguém testou Rust com Tauri no Windows?' },
      { id: '2', authorName: 'Bia', content: 'Sim! Veja https://tauri.app e cargo check' },
      { id: '3', authorName: 'Caio', content: 'Rodou liso aqui, qual versão do Rust?' },
    ],
    'dev-core',
    1_780_000_123_000,
  );
  assert.ok(tldr);
  assert.equal(tldr.channelName, 'dev-core');
  assert.equal(tldr.linksCount, 1);
  assert.equal(tldr.questionCount, 2);
  assert.deepEqual(tldr.participants, ['Ana', 'Bia', 'Caio']);
  assert.ok(tldr.keyTopics.includes('Rust & Systems'));
  assert.match(tldr.summaryLine, /#dev-core/);

  // Smart Onboarding escolhe canais/salas reais aderentes às tags
  const textChannels: Channel[] = [
    { id: 'tc-1', serverId: 's1', name: 'geral', type: 'text', position: 0 },
    { id: 'tc-2', serverId: 's1', name: 'dev-rust', type: 'text', position: 1 },
    { id: 'tc-3', serverId: 's1', name: 'jogos-squad', type: 'text', position: 2 },
  ];
  const voiceChannels: Channel[] = [
    { id: 'vc-1', serverId: 's1', name: 'Lobby Geral', type: 'voice', position: 0 },
    { id: 'vc-2', serverId: 's1', name: 'Arena Squad', type: 'voice', position: 1 },
  ];
  const devRoom = swarm.createContextRoom({
    serverId: 's1',
    topic: 'Rust & Systems',
    iconKey: 'code',
    now: 1_780_000_000_000,
  });

  const devOnboarding = swarm.generateSmartOnboarding({
    username: 'Edu',
    tags: ['Dev'],
    textChannels,
    voiceChannels,
    activeContextRooms: [devRoom],
  });
  assert.equal(devOnboarding.recommendedTextChannel?.id, 'tc-2');
  assert.equal(devOnboarding.recommendedContextRoom?.id, devRoom.id);

  const gamerOnboarding = swarm.generateSmartOnboarding({
    username: 'Edu',
    tags: ['Gamer'],
    textChannels,
    voiceChannels,
    activeContextRooms: [],
  });
  assert.equal(gamerOnboarding.recommendedTextChannel?.id, 'tc-3');
  assert.equal(gamerOnboarding.recommendedVoiceChannel?.id, 'vc-2');

  const emptyOnboarding = swarm.generateSmartOnboarding({
    username: 'Edu',
    tags: ['Dev'],
    textChannels: [],
    voiceChannels: [],
    activeContextRooms: [],
  });
  assert.equal(emptyOnboarding.recommendedTextChannel, null);
  assert.equal(emptyOnboarding.recommendedVoiceChannel, null);
  assert.equal(emptyOnboarding.recommendedContextRoom, null);
  assert.equal(emptyOnboarding.recommendations.length, 0);
});

// ---------------------------------------------------------------------------
// 9. Serendipity Engine (serendipityEngine.ts - Feature 4)
// ---------------------------------------------------------------------------

test('serendipityEngine: pareamentos complementares, Random Coffee e persistência em velt.serendipity.v1', () => {
  const currentUser = { id: 'u-self', username: 'Eduardo' };
  const profilePrefs = swarm.mergeProfilePrefs(swarm.DEFAULT_PROFILE_PREFS, {
    tags: ['Dev', 'Músico'],
  });
  const friends = [
    { id: 'u-self', username: 'Eduardo', status: 'online' as const, tags: ['Dev'] },
    { id: 'f-1', username: 'Luna', status: 'online' as const, tags: ['Design'] },
    { id: 'f-2', username: 'Rafa', status: 'online' as const, tags: ['Gamer'] },
    { id: 'f-3', username: 'Nina', status: 'pending' as const, tags: ['Streamer'] },
    { id: 'f-4', username: 'Theo', status: 'offline' as const, tags: ['Streamer'] },
  ];

  const matches = swarm.generateComplementaryMatches(currentUser, profilePrefs, friends);
  assert.equal(matches.some((m) => m.friendId === 'u-self'), false);
  assert.equal(matches.some((m) => m.friendId === 'f-3'), false);
  assert.equal(matches.length, 3);

  const lunaMatch = matches.find((m) => m.friendId === 'f-1');
  assert.ok(lunaMatch);
  assert.equal(lunaMatch.userTag, 'Dev');
  assert.equal(lunaMatch.friendTag, 'Design');
  assert.equal(lunaMatch.suggestedGroupName, 'Product & Craft Lab');

  const rafaMatch = matches.find((m) => m.friendId === 'f-2');
  assert.ok(rafaMatch);
  assert.equal(rafaMatch.userTag, 'Músico');
  assert.equal(rafaMatch.friendTag, 'Gamer');

  const filteredMatches = swarm.generateComplementaryMatches(currentUser, profilePrefs, friends, {
    dismissedIds: [lunaMatch.id],
  });
  assert.equal(filteredMatches.some((m) => m.id === lunaMatch.id), false);

  // Random Coffee + persistência
  const storage = memoryStorage();
  const coffee1 = swarm.generateRandomCoffeeEvent(currentUser, profilePrefs, friends, 0, 1000);
  const coffee2 = swarm.generateRandomCoffeeEvent(currentUser, profilePrefs, friends, 1, 2000);
  assert.equal(coffee1.title, 'Café Aleatório do Swarm');
  assert.equal(coffee1.participants.length, 3);
  assert.equal(coffee1.participants[0].id, 'u-self');
  assert.notEqual(coffee1.topic, coffee2.topic);

  swarm.saveSerendipityState(storage, {
    dismissedMatchIds: [lunaMatch.id],
    activeCoffee: coffee2,
    shuffleNonce: 1,
    lastShuffledAt: 2000,
  });
  const loaded = swarm.loadSerendipityState(storage);
  assert.deepEqual(loaded.dismissedMatchIds, [lunaMatch.id]);
  assert.equal(loaded.activeCoffee?.id, coffee2.id);
  assert.equal(loaded.shuffleNonce, 1);
});

// ---------------------------------------------------------------------------
// 10. SSR Smoke & Cross-Sync para novos hooks (contextRooms, copilot, serendipity)
// ---------------------------------------------------------------------------

test('sync-v2: novos hooks renderizam no SSR e sincronizam storage + bus sem erro', () => {
  const storage = memoryStorage();
  const bus = swarm.createSwarmBus();
  const now = Date.now();

  const seededRoom = swarm.createContextRoom({
    serverId: 'srv-1',
    topic: 'React Hooks',
    iconKey: 'code',
    creatorUserId: 'u-self',
    now,
  });
  swarm.saveContextRooms(storage, [seededRoom]);

  const seededSerendipity = {
    dismissedMatchIds: [],
    activeCoffee: swarm.generateRandomCoffeeEvent(
      { id: 'u-self', username: 'Eduardo' },
      swarm.DEFAULT_PROFILE_PREFS,
      [{ id: 'f-1', username: 'Luna', status: 'online', tags: ['Design'] }],
      0,
      now,
    ),
    shuffleNonce: 0,
    lastShuffledAt: now,
  };
  swarm.saveSerendipityState(storage, seededSerendipity);

  const ghostProfile = swarm.mergeProfilePrefs(swarm.DEFAULT_PROFILE_PREFS, {
    presenceMode: 'ghost_selective',
    ghostVisibleFriendIds: ['f-1'],
    tags: ['Dev'],
  });
  swarm.saveProfilePrefs(storage, ghostProfile);

  function NextLevelSwarmHarness() {
    const profile = swarm.useProfileEngine({ storage, bus });
    const members: Member[] = [
      { userId: 'f-1', username: 'Luna', avatarUrl: null, role: 'member', status: 'online' },
    ];
    const ctxRooms = swarm.useContextRooms('srv-1', members, profile.profile.tags, {
      storage,
      bus,
    });
    const copilot = swarm.useCommunityCopilot(
      {
        messages: [
          { id: '1', authorName: 'Eduardo', content: 'Testando hooks no React' },
          { id: '2', authorName: 'Luna', content: 'Figma pronto https://figma.com' },
          { id: '3', authorName: 'Eduardo', content: 'Bora validar tudo?' },
        ],
        channelName: 'dev',
        username: 'Eduardo',
        tags: profile.profile.tags,
        textChannels: [{ id: 'tc-1', serverId: 'srv-1', name: 'dev', type: 'text', position: 0 }],
        voiceChannels: [],
        activeContextRooms: ctxRooms.activeRooms,
      },
      bus,
    );
    const serendipity = swarm.useSerendipityEngine(
      { id: 'u-self', username: 'Eduardo' },
      profile.profile,
      [{ id: 'f-1', username: 'Luna', status: 'online', tags: ['Design'] }],
      { storage, bus },
    );

    return createElement(
      'div',
      null,
      `${profile.profile.presenceMode}|${ctxRooms.activeRooms.length}|${copilot.tldr?.linksCount ?? 0}|${serendipity.matches.length}|${serendipity.randomCoffee.title}`,
    );
  }

  const html = renderToStaticMarkup(createElement(NextLevelSwarmHarness));
  assert.equal(html, '<div>ghost_selective|1|1|1|Café Aleatório do Swarm</div>');
});

// ---------------------------------------------------------------------------
// 11. Upload e Gestão de Avatar no AgentProfileEngine
// ---------------------------------------------------------------------------

test('profileEngine: valida formato (PNG/JPEG/WebP), limite de 5MB, sanitização e DataURI do avatar', async () => {
  assert.equal(swarm.MAX_AVATAR_BYTES, 5 * 1024 * 1024);

  for (const mime of ['image/png', 'image/jpeg', 'image/webp']) {
    const ok = swarm.validateAvatarFile({ type: mime, size: 1024 });
    assert.equal(ok.valid, true);
  }

  const badMime = swarm.validateAvatarFile({ type: 'image/svg+xml', size: 512 });
  assert.equal(badMime.valid, false);
  assert.ok(badMime.error?.includes('PNG, JPEG ou WebP'));

  const empty = swarm.validateAvatarFile({ type: 'image/png', size: 0 });
  assert.equal(empty.valid, false);

  const tooBig = swarm.validateAvatarFile({ type: 'image/webp', size: swarm.MAX_AVATAR_BYTES + 1 });
  assert.equal(tooBig.valid, false);
  assert.ok(tooBig.error?.includes('5 MB'));

  const sampleBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const sampleBlob = new Blob([sampleBytes], { type: 'image/png' });
  const dataUri = await swarm.readFileAsDataUri(sampleBlob);
  assert.ok(dataUri.startsWith('data:image/png;base64,'));
  assert.equal(swarm.sanitizeAvatarUrl(dataUri), dataUri);

  // Sanitização rejeita SVG/JavaScript e aceita HTTPS
  assert.equal(swarm.sanitizeAvatarUrl('javascript:alert(1)'), null);
  assert.equal(swarm.sanitizeAvatarUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(swarm.sanitizeAvatarUrl('https://cdn.velt.app/avatar.webp'), 'https://cdn.velt.app/avatar.webp');

  const storage = memoryStorage();
  const updated = swarm.mergeProfilePrefs(swarm.DEFAULT_PROFILE_PREFS, { avatarUrl: dataUri });
  swarm.saveProfilePrefs(storage, updated);
  assert.equal(swarm.loadProfilePrefs(storage).avatarUrl, dataUri);

  const cleared = swarm.mergeProfilePrefs(updated, { avatarUrl: null });
  swarm.saveProfilePrefs(storage, cleared);
  assert.equal(swarm.loadProfilePrefs(storage).avatarUrl, null);
});
