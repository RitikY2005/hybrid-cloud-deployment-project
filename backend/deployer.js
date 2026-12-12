const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

/**
 * Returns SSH connection configuration for the chosen cloud destination.
 */
function getTargetConfig(destination) {
  const isPrivate = destination === 'private';
  const prefix = isPrivate ? 'PRIVATE' : 'PUBLIC';

  return {
    label: isPrivate ? 'Private Cloud (VirtualBox Ubuntu VM)' : 'Public Cloud (Azure Ubuntu VM)',
    host: (process.env[`${prefix}_VM_HOST`] || '').trim(),
    port: (process.env[`${prefix}_VM_PORT`] || '22').trim(),
    user: (process.env[`${prefix}_VM_USER`] || '').trim(),
    keyPath: (process.env[`${prefix}_VM_KEY_PATH`] || '').trim(),
    appPort: (process.env[`${prefix}_APP_PORT`] || '80').trim(),
  };
}

/**
 * Builds SSH arguments for Windows OpenSSH.
 */
function buildSshArgs(target, remoteCommand) {
  const args = [
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=10',
    '-p', target.port,
  ];

  if (target.keyPath) {
    args.push('-i', target.keyPath);
  }

  args.push(`${target.user}@${target.host}`, remoteCommand);
  return args;
}

/**
 * Executes a shell command on the target Ubuntu VM over SSH.
 */
async function runSshCommand(target, remoteCommand, timeoutMs = 180000) {
  const args = buildSshArgs(target, remoteCommand);
  const { stdout, stderr } = await execFileAsync('ssh', args, {
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024 * 5,
  });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

/**
 * Triggers an Azure DevOps pipeline run if PAT and Pipeline ID are configured.
 * Returns { triggered: boolean, runUrl: string | null, message: string }.
 */
async function triggerAzurePipeline({ repoUrl, branch, destination }) {
  const org = (process.env.AZURE_DEVOPS_ORG || 'rsagamer092').trim();
  const project = (process.env.AZURE_DEVOPS_PROJECT || 'hybrid-cloud-project').trim();
  const pipelineId = (process.env.AZURE_DEVOPS_PIPELINE_ID || '').trim();
  const pat = (process.env.AZURE_DEVOPS_PAT || '').trim();

  if (!pipelineId || !pat) {
    return {
      triggered: false,
      runUrl: `https://dev.azure.com/${org}/${project}/_build`,
      message: `Azure DevOps (${org}/${project}) configured; PAT/Pipeline ID not set in .env, running direct VM deployment.`,
    };
  }

  const url = `https://dev.azure.com/${org}/${project}/_apis/pipelines/${pipelineId}/runs?api-version=7.1`;
  const auth = Buffer.from(`:${pat}`).toString('base64');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      templateParameters: {
        repoUrl,
        branch,
        destination,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Azure DevOps API error (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const runUrl = data?._links?.web?.href || `https://dev.azure.com/${org}/${project}/_build/results?buildId=${data.id}`;
  return {
    triggered: true,
    runUrl,
    message: `Triggered Azure DevOps pipeline run #${data.id}.`,
  };
}

/**
 * Builds bash commands to enforce basic UFW rules for HTTP (80) and HTTPS (443),
 * while always keeping SSH (22) open.
 */
function buildUfwCommands(allowHttp, allowHttps) {
  return [
    'sudo ufw allow 22/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete allow 80/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete deny 80/tcp >/dev/null 2>&1 || true',
    allowHttp
      ? 'sudo ufw allow 80/tcp >/dev/null 2>&1 || true'
      : 'sudo ufw deny 80/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete allow 443/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete deny 443/tcp >/dev/null 2>&1 || true',
    allowHttps
      ? 'sudo ufw allow 443/tcp >/dev/null 2>&1 || true'
      : 'sudo ufw deny 443/tcp >/dev/null 2>&1 || true',
    'sudo ufw --force enable >/dev/null 2>&1 || true',
  ];
}

/**
 * Escapes single quotes for safe embedding inside single-quoted bash strings.
 */
function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * Deploys a React GitHub repository to the target Ubuntu VM and configures basic UFW rules.
 */
async function deployToVm({ repoUrl, branch, buildCommand, startCommand, destination, securityRules, onLog }) {
  const target = getTargetConfig(destination);

  if (!target.host || !target.user) {
    throw new Error(
      `${target.label} is not configured. Set ${destination.toUpperCase()}_VM_HOST and ${destination.toUpperCase()}_VM_USER in backend/.env.`
    );
  }

  onLog(`CI/CD Provider: Azure DevOps (${process.env.AZURE_DEVOPS_ORG || 'rsagamer092'}/${process.env.AZURE_DEVOPS_PROJECT || 'hybrid-cloud-project'})`);
  const pipelineResult = await triggerAzurePipeline({ repoUrl, branch, destination });
  onLog(pipelineResult.message);

  onLog(`Connecting to ${target.label} at ${target.user}@${target.host}...`);
  await runSshCommand(target, 'echo "SSH_OK" && hostname', 15000);
  onLog('SSH connection verified.');

  const allowHttp = Boolean(securityRules?.allowHttp);
  const allowHttps = Boolean(securityRules?.allowHttps);

  // Build and deploy script executed on the target Ubuntu VM (set -e aborts on any failure)
  const nginxConfig = [
    'server {',
    '    listen 80 default_server;',
    '    listen [::]:80 default_server;',
    '    root /var/www/hybrid-cloud-app;',
    '    index index.html;',
    '    server_name _;',
    '    location / {',
    '        try_files $uri $uri/ /index.html;',
    '    }',
    '}',
  ].join('\n');

  const remoteScript = [
    'set -e',
    'APP_SRC="$HOME/hybrid-app-src"',
    'WEB_ROOT="/var/www/hybrid-cloud-app"',
    'rm -rf "$APP_SRC"',
    `git clone --depth 1 --branch ${shQuote(branch)} ${shQuote(repoUrl)} "$APP_SRC"`,
    'cd "$APP_SRC"',
    buildCommand,
    'BUILD_DIR=""',
    'if [ -d "dist" ]; then BUILD_DIR="dist"; elif [ -d "build" ]; then BUILD_DIR="build"; fi',
    'if [ -z "$BUILD_DIR" ]; then echo "ERROR: Could not find dist/ or build/ folder after build" >&2; exit 1; fi',
    'sudo mkdir -p "$WEB_ROOT"',
    'sudo rm -rf "$WEB_ROOT"/*',
    'sudo cp -r "$BUILD_DIR"/* "$WEB_ROOT"/',
    `printf '%s\\n' ${shQuote(nginxConfig)} | sudo tee /etc/nginx/sites-available/hybrid-cloud-app > /dev/null`,
    'sudo ln -sf /etc/nginx/sites-available/hybrid-cloud-app /etc/nginx/sites-enabled/hybrid-cloud-app',
    'sudo rm -f /etc/nginx/sites-enabled/default',
    'sudo nginx -t',
    'sudo systemctl restart nginx',
    ...buildUfwCommands(allowHttp, allowHttps),
    // Verify Nginx is serving the deployed app (and not the default Nginx welcome page)
    'HTTP_CODE=$(curl -s -o /tmp/verify_app.html -w "%{http_code}" http://127.0.0.1:80)',
    'echo "VERIFY_HTTP_CODE=$HTTP_CODE"',
    'if [ "$HTTP_CODE" != "200" ]; then echo "ERROR: App health check returned HTTP $HTTP_CODE" >&2; exit 1; fi',
    'if grep -q "Welcome to nginx!" /tmp/verify_app.html; then echo "ERROR: Nginx is still serving default welcome page" >&2; exit 1; fi',
  ].join('\n');

  onLog(`Cloning ${repoUrl} (${branch}) and running build command: ${buildCommand}`);
  const { stdout } = await runSshCommand(target, `bash -lc ${shQuote(remoteScript)}`, 300000);
  if (stdout) {
    onLog(stdout.split('\n').slice(-5).join(' | '));
  }

  const portSuffix = target.appPort && target.appPort !== '80' ? `:${target.appPort}` : '';
  const appUrl = `http://${target.host}${portSuffix}`;

  onLog(`Deployment verified! Application is live at ${appUrl}`);

  return {
    appUrl,
    pipelineRunUrl: pipelineResult.runUrl,
    targetLabel: target.label,
    startCommandUsed: startCommand || 'Served via Nginx (static React build)',
  };
}

/**
 * Checks UFW firewall status on the selected VM (or returns config status if VM unreachable).
 */
async function getVmFirewallStatus(destination) {
  const target = getTargetConfig(destination);
  if (!target.host || !target.user) {
    return {
      configured: false,
      message: `${target.label} is not configured yet in backend/.env`,
      httpAllowed: null,
      httpsAllowed: null,
    };
  }

  const { stdout } = await runSshCommand(target, 'sudo ufw status', 10000);
  return {
    configured: true,
    raw: stdout,
    httpAllowed: /\b80(\/tcp)?\s+ALLOW/i.test(stdout),
    httpsAllowed: /\b443(\/tcp)?\s+ALLOW/i.test(stdout),
  };
}

/**
 * Applies HTTP (80) and HTTPS (443) UFW rules live on the selected VM.
 */
async function applyVmFirewallRules(destination, { allowHttp, allowHttps }) {
  const target = getTargetConfig(destination);
  if (!target.host || !target.user) {
    throw new Error(`${target.label} is not configured in backend/.env`);
  }

  const script = [
    ...buildUfwCommands(Boolean(allowHttp), Boolean(allowHttps)),
    'sudo ufw status',
  ].join('\n');

  const { stdout } = await runSshCommand(target, `bash -lc ${shQuote(script)}`, 15000);
  return {
    destination,
    configured: true,
    raw: stdout,
    httpAllowed: /\b80(\/tcp)?\s+ALLOW/i.test(stdout),
    httpsAllowed: /\b443(\/tcp)?\s+ALLOW/i.test(stdout),
  };
}

/**
 * Stops Nginx and cleans up deployed app files on a VM when the backend shuts down.
 */
async function cleanupVm(destination) {
  const target = getTargetConfig(destination);
  if (!target.host || !target.user) return;

  const cleanupScript = [
    'sudo systemctl stop nginx >/dev/null 2>&1 || true',
    'sudo rm -rf /var/www/hybrid-cloud-app /etc/nginx/sites-enabled/hybrid-cloud-app "$HOME/hybrid-app-src"',
  ].join('\n');

  await runSshCommand(target, `bash -lc ${shQuote(cleanupScript)}`, 10000);
}

/**
 * Cleans up all configured VMs on server shutdown.
 */
async function cleanupAllVms() {
  const destinations = ['private', 'public'];
  await Promise.allSettled(
    destinations.map(async (dest) => {
      try {
        await cleanupVm(dest);
        console.log(`[Cleanup] Stopped Nginx and cleaned deployed files on ${dest} VM.`);
      } catch (err) {
        console.log(`[Cleanup] Skipped ${dest} VM (${err.message}).`);
      }
    })
  );
}

module.exports = {
  getTargetConfig,
  deployToVm,
  getVmFirewallStatus,
  applyVmFirewallRules,
  cleanupAllVms,
};
