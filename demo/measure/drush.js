/**
 * @file
 * Runs drush in the demo's PHP container, from the repository root.
 */

import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const command = ['compose', '-f', 'demo/docker-compose.yml', 'exec', '-T', 'php', 'drush'];

export const drush = (...args) => execFileSync('docker', [...command, ...args]).toString().trim();

export const drushAsync = (...args) => promisify(execFile)('docker', [...command, ...args]);
