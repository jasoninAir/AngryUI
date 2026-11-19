import * as os from 'node:os';
import { SessionManager } from './acp/sessionManager.js';
import {
  ConfigStore,
  parseCliArgs,
  resolveRuntimeConfig,
} from './config/configStore.js';
import { DiffArtifactService } from './diff/diffArtifactService.js';
import { createHttpWsGateway } from './gateway/httpWsGateway.js';
import { SessionEventHub } from './hub/sessionEventHub.js';
import { WorkspaceRegistry } from './workspace/workspaceRegistry.js';

function collectAccessibleUrls(host: string, port: number): string[] {
  if (host !== '0.0.0.0' && host !== '::') {
    return [`http://${host}:${port}`];
  }

  const urls = new Set<string>([`http://127.0.0.1:${port}`]);
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const iface of entries) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.add(`http://${iface.address}:${port}`);
      }
    }
  }
  return Array.from(urls);
}

async function main(): Promise<void> {
  const cliArgs = parseCliArgs(process.argv.slice(2));
  const configStore = new ConfigStore(cliArgs.configPath);
  const fileConfig = await configStore.load();
  const runtimeConfig = resolveRuntimeConfig(cliArgs, process.env, fileConfig);

  const workspaceRegistry = new WorkspaceRegistry(configStore);
  const diffArtifactService = new DiffArtifactService();
  const hub = new SessionEventHub();
  const sessionManager = new SessionManager(configStore, workspaceRegistry, hub, {
    runtimeConfig,
  });

  const gateway = createHttpWsGateway({
    runtimeConfig,
    workspaceRegistry,
    diffArtifactService,
    sessionManager,
    hub,
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`\n[agy_acp] Received ${signal}, shutting down cleanly...`);
    await Promise.allSettled([gateway.close(), sessionManager.shutdownAll()]);
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  const health = await sessionManager.probeHealth();
  const bound = await gateway.listen(runtimeConfig.server.host, runtimeConfig.server.port);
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
