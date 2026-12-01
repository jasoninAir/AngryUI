import * as os from 'node:os';
import { SessionManager } from './acp/sessionManager.js';
import { CredentialKeeper } from './auth/credential.js';
import {
  ConfigStore,
  parseCliArgs,
  resolveRuntimeConfig,
} from './config/configStore.js';
import { detectPortConflict, formatPortConflict } from './config/portGuard.js';
import { rankAccessibleAddresses } from './platform/networkAddresses.js';
import { startServiceLog } from './platform/serviceLog.js';
import { DiffArtifactService } from './diff/diffArtifactService.js';
import { createHttpWsGateway } from './gateway/httpWsGateway.js';
import { SessionEventHub } from './hub/sessionEventHub.js';
import { QuotaService } from './quota/quotaService.js';
import { SkillRegistry } from './skills/skillRegistry.js';
import { WorkspaceRegistry } from './workspace/workspaceRegistry.js';

function collectAccessibleUrls(host: string, port: number): string[] {
  if (host !== '0.0.0.0' && host !== '::') {
    return [`http://${host}:${port}`];
  }

  const urls = new Set<string>([`http://127.0.0.1:${port}`]);
  for (const address of rankAccessibleAddresses(os.networkInterfaces())) {
    urls.add(`http://${address}:${port}`);
  }
  return Array.from(urls);
}

async function main(): Promise<void> {
  const cliArgs = parseCliArgs(process.argv.slice(2));
  // Task Scheduler starts the console without a terminal or a journal, so the
  // supervised service keeps its own log and pid file from inside the process.
  if (cliArgs.logDir) startServiceLog({ logDir: cliArgs.logDir });
  const configStore = new ConfigStore(cliArgs.configPath);
  const fileConfig = await configStore.load();
  const runtimeConfig = resolveRuntimeConfig(cliArgs, process.env, fileConfig);

  const workspaceRegistry = new WorkspaceRegistry(configStore);
  const diffArtifactService = new DiffArtifactService();
  const hub = new SessionEventHub({
    countSteps: runtimeConfig.features?.stepCountWarning === true,
  });
  const sessionManager = new SessionManager(configStore, workspaceRegistry, hub, {
    runtimeConfig,
  });

  const quotaService = new QuotaService({
    enabled: runtimeConfig.quota?.enabled ?? true,
    agyBinPath: runtimeConfig.agy.binPath,
    proxyEnv: async () => {
      const cfg = await configStore.load();
      return {
        ...cfg.agy.proxyEnv,
        ...Object.fromEntries(
          Object.entries(runtimeConfig.agy.proxyEnv).filter(([, v]) => v && v.trim() !== ''),
        ),
      };
    },
    tokenPath: runtimeConfig.quota?.tokenPath,
    keychainService: runtimeConfig.quota?.keychainService,
    keychainAccount: runtimeConfig.quota?.keychainAccount,
    endpoint: runtimeConfig.quota?.endpoint,
    cacheTtlMs: (runtimeConfig.quota?.cacheTtlSeconds ?? 60) * 1000,
    clientVersion: async () => {
      const health = await sessionManager.probeHealth();
      return health.agentInfo?.version ?? null;
    },
  });

  const skillRegistry = new SkillRegistry(workspaceRegistry);
  const gateway = createHttpWsGateway({
    runtimeConfig,
    configStore,
    workspaceRegistry,
    diffArtifactService,
    sessionManager,
    hub,
    quotaService,
    skillRegistry,
  });

  // The Antigravity CLI refreshes its credential into the macOS keychain and
  // removes the legacy token file, which silently unauthenticates headless
  // workers. Mirror the keychain credential back so sessions keep working.
  const credentialKeeper = new CredentialKeeper({
    tokenPath: runtimeConfig.quota?.tokenPath,
    keychainService: runtimeConfig.quota?.keychainService,
    keychainAccount: runtimeConfig.quota?.keychainAccount,
  });
  credentialKeeper.start();

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`\n[agy_acp] Received ${signal}, shutting down cleanly...`);
    credentialKeeper.stop();
    await Promise.allSettled([gateway.close(), sessionManager.shutdownAll()]);
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  // Windows sends SIGBREAK for Ctrl+Break and SIGHUP when the console closes.
  if (process.platform === 'win32') {
    process.once('SIGBREAK', () => void shutdown('SIGBREAK'));
    process.once('SIGHUP', () => void shutdown('SIGHUP'));
  }

  const health = await sessionManager.probeHealth();

  const conflict = await detectPortConflict(
    runtimeConfig.server.port,
    runtimeConfig.server.host === '0.0.0.0' ? '0.0.0.0' : runtimeConfig.server.host,
  );
  if (conflict) {
    console.error(formatPortConflict(conflict));
    process.exit(1);
  }

  const bound = await gateway.listen(runtimeConfig.server.host, runtimeConfig.server.port);
  // Warm up CLI statusLine / local hub quota in the background so UI loads fast.
  void quotaService.getSnapshot().catch(() => undefined);
  const urls = collectAccessibleUrls(runtimeConfig.server.host, bound.port);

  console.log('============================================================');
  console.log('agy_acp server started');
  console.log(`Config: ${configStore.getConfigPath()}`);
  console.log(
    `ACP Agent: ${health.agentInfo ? `${health.agentInfo.name} v${health.agentInfo.version}` : 'unavailable'} (${runtimeConfig.agy.binPath})`,
  );
  if (!health.authHealthy) {
    console.warn(`[WARNING] Agent auth unhealthy: ${health.authErrorMessage ?? 'Run agy acp --login'}`);
  }
  console.log('Listening URLs:');
  for (const url of urls) {
    console.log(`  - ${url}`);
  }
  console.log(
    '[SECURITY] 当前无内置接入认证，请仅在受信任内网 / Tailscale 或已配置外层鉴权的反代 / 隧道后暴露。',
  );
  console.log('============================================================');
}

main().catch((err) => {
  console.error('[agy_acp] Fatal startup error:', err);
  process.exit(1);
});
