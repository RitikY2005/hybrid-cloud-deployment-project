require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const {
  deployToVm,
  getTargetConfig,
  getVmFirewallStatus,
  applyVmFirewallRules,
  cleanupAllVms,
} = require('./deployer');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// In-memory store for deployment records (sufficient for college demo)
const deployments = new Map();

app.get('/api/health', (req, res) => {
  const privateCfg = getTargetConfig('private');
  const publicCfg = getTargetConfig('public');

  res.json({
    status: 'ok',
    cicd: {
      provider: 'Azure DevOps Pipelines',
      organization: process.env.AZURE_DEVOPS_ORG || 'rsagamer092',
      project: process.env.AZURE_DEVOPS_PROJECT || 'hybrid-cloud-project',
    },
    targets: {
      private: { configured: Boolean(privateCfg.host && privateCfg.user), host: privateCfg.host || null },
      public: { configured: Boolean(publicCfg.host && publicCfg.user), host: publicCfg.host || null },
    },
  });
});

app.get('/api/firewall/status', async (req, res) => {
  const destination = req.query.destination === 'public' ? 'public' : 'private';
  try {
    const status = await getVmFirewallStatus(destination);
    res.json({ destination, ...status });
  } catch (err) {
    res.status(500).json({
      destination,
      configured: false,
      error: err.message,
    });
  }
});

app.post('/api/firewall/apply', async (req, res) => {
  const destination = req.body?.destination === 'public' ? 'public' : 'private';
  const allowHttp = Boolean(req.body?.allowHttp);
  const allowHttps = Boolean(req.body?.allowHttps);

  try {
    const status = await applyVmFirewallRules(destination, { allowHttp, allowHttps });
    res.json(status);
  } catch (err) {
    res.status(500).json({
      destination,
      configured: false,
      error: err.message,
    });
  }
});

app.get('/api/deployments', (req, res) => {
  const list = Array.from(deployments.values()).sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
  );
  res.json(list);
});

app.get('/api/deployments/:id', (req, res) => {
  const record = deployments.get(req.params.id);
  if (!record) {
    return res.status(404).json({ error: 'Deployment not found' });
  }
  return res.json(record);
});

app.post('/api/deployments', (req, res) => {
  const {
    repoUrl,
    branch = 'main',
    buildCommand = 'npm install && npm run build',
    startCommand = '',
    destination = 'private',
    securityRules = { allowHttp: true, allowHttps: false },
  } = req.body || {};

  if (!repoUrl || !/^https?:\/\/.+/.test(repoUrl.trim())) {
    return res.status(400).json({ error: 'Please provide a valid GitHub repository URL (https://...).' });
  }

  if (!['private', 'public'].includes(destination)) {
    return res.status(400).json({ error: 'Destination must be "private" or "public".' });
  }

  const id = crypto.randomUUID().slice(0, 8);
  const record = {
    id,
    cicdProvider: 'Azure DevOps Pipelines',
    repoUrl: repoUrl.trim(),
    branch: (branch || 'main').trim(),
    buildCommand: (buildCommand || 'npm install && npm run build').trim(),
    startCommand: (startCommand || '').trim(),
    destination,
    securityRules: {
      allowHttp: Boolean(securityRules?.allowHttp),
      allowHttps: Boolean(securityRules?.allowHttps),
    },
    status: 'deployment_in_progress',
    message: 'Starting deployment...',
    logs: [`[${new Date().toLocaleTimeString()}] Deployment ${id} queued.`],
    appUrl: null,
    pipelineRunUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  deployments.set(id, record);

  const appendLog = (msg) => {
    record.logs.push(`[${new Date().toLocaleTimeString()}] ${msg}`);
    record.message = msg;
    record.updatedAt = new Date().toISOString();
  };

  // Run deployment asynchronously so the frontend can poll progress
  deployToVm({
    repoUrl: record.repoUrl,
    branch: record.branch,
    buildCommand: record.buildCommand,
    startCommand: record.startCommand,
    destination: record.destination,
    securityRules: record.securityRules,
    onLog: appendLog,
  })
    .then((result) => {
      record.status = 'deployed';
      record.appUrl = result.appUrl;
      record.pipelineRunUrl = result.pipelineRunUrl;
      record.message = `Successfully deployed to ${result.targetLabel}`;
      record.updatedAt = new Date().toISOString();
    })
    .catch((err) => {
      record.status = 'failed';
      record.message = err.message || 'Deployment failed';
      appendLog(`ERROR: ${record.message}`);
    });

  return res.status(202).json(record);
});

const server = app.listen(PORT, () => {
  console.log(`Hybrid Cloud Backend running on http://localhost:${PORT}`);
});

let shuttingDown = false;
async function handleShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nReceived ${signal}. Cleaning up VMs before stopping...`);
  server.close();
  await cleanupAllVms();
  process.exit(0);
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGBREAK', () => handleShutdown('SIGBREAK'));
