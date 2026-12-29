import { config, initConfig } from '@/config/loader.js';
import { initDatabase, closeDatabase } from '@/database/index.js';
import { startDashboardServer } from '@/dashboard/server.js';
import { startRetentionPurger } from '@/services/retentionPurger.js';
import { startMaintenanceScheduler } from '@/services/maintenance.js';
import { startBackupScheduler } from '@/services/backup.js';
import { initAuth } from '@/services/auth.js';
import { startBotManager, stopBotManager } from '@/bot/botManager.js';
import { logger } from '@/utils/logger.js';

async function main(): Promise<void> {
  logger.info('=== Discord Logger starting ===');

  initConfig();
  initDatabase();
  initAuth();

  // Dashboard starts BEFORE and independently of Discord login so the archive
  // remains available even when the bot token/login is broken.
  const server = startDashboardServer(config.dashboard.host, config.dashboard.port);
  startRetentionPurger();
  const stopMaintenance = startMaintenanceScheduler();
  const stopBackups = startBackupScheduler();

  // Bot connection runs in the background with automatic reconnects; failures
  // never terminate the process or the dashboard.
  const stopBot = startBotManager();

  logger.info(
    'Startup complete. Dashboard: http://%s:%d (bot connecting in background, mode=%s)',
    config.dashboard.host,
    config.dashboard.port,
    config.bot.mode
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutdown signal received, cleaning up...');

    try {
      stopBot();
      stopBotManager();
      logger.info('Bot manager stopped');
    } catch (err) {
      logger.error({ err }, 'Error stopping bot manager');
    }

    try {
      stopMaintenance();
      stopBackups();
    } catch (err) {
      logger.error({ err }, 'Error stopping schedulers');
    }

    try {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      logger.info('Dashboard server closed');
    } catch (err) {
      logger.error({ err }, 'Error closing dashboard server');
    }

    try {
      closeDatabase();
      logger.info('Database connection closed');
    } catch (err) {
      logger.error({ err }, 'Error closing database');
    }

    logger.info('Goodbye');
    process.exit(0);
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Fatal error during startup');
  process.exit(1);
});
