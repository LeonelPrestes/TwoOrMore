import { spawnSync } from 'node:child_process'

// Credentials stay in process memory and are sent only to api.github.com.
const credential = spawnSync('git', ['credential', 'fill'], {
  input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8',
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
  stdio: ['pipe', 'pipe', 'pipe'],
})
const token = credential.status === 0 ? credential.stdout.match(/^password=(.+)$/m)?.[1]?.trim() : undefined
if (!token) throw new Error('Credencial GitHub não disponível no gerenciador configurado. Nenhuma credencial foi exibida.')
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'TwoOrMore-S4' }
async function api(path, method = 'GET', body) {
  const response = await fetch(`https://api.github.com${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })
  if (!response.ok) throw new Error(`GitHub HTTP ${response.status}: ${method} ${path}`)
  return response.status === 204 ? null : response.json()
}
const action = process.argv[2] || 'status'
if (!['status', 'configure', 'runs', 'failures'].includes(action)) throw new Error('Use github-admin.mjs status|configure|runs|failures')
for (const name of ['TwoOrMore', 'TwoOrMore-front']) {
  const base = `/repos/LeonelPrestes/${name}`
  if (action === 'configure') {
    for (const environment of ['staging', 'production']) {
      await api(`${base}/environments/${environment}`, 'PUT', {
        deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      })
      const policies = await api(`${base}/environments/${environment}/deployment-branch-policies`)
      if (!policies.branch_policies.some(policy => policy.name === 'main' && policy.type === 'branch')) {
        await api(`${base}/environments/${environment}/deployment-branch-policies`, 'POST', { name: 'main', type: 'branch' })
      }
    }
    const vars = await api(`${base}/actions/variables`)
    const enabled = vars.variables.find(item => item.name === 'STAGING_DEPLOY_ENABLED')
    if (!enabled) await api(`${base}/actions/variables`, 'POST', { name: 'STAGING_DEPLOY_ENABLED', value: 'false' })
    const permission = await api(`${base}/actions/permissions`)
    if (!permission.enabled) await api(`${base}/actions/permissions`, 'PUT', { enabled: true, allowed_actions: permission.allowed_actions || 'all' })
    console.log(`${name}: environments staging/production configurados; branch de deploy main. Permissões existentes preservadas.`)
  }
  if (action === 'runs' || action === 'failures') {
    const runs = await api(`${base}/actions/runs?branch=main&event=push&per_page=3`)
    for (const run of runs.workflow_runs) console.log(JSON.stringify({ repository: name, name: run.name, sha: run.head_sha, status: run.status, conclusion: run.conclusion, url: run.html_url }))
    if (action === 'failures') for (const run of runs.workflow_runs.filter(item => item.conclusion === 'failure')) {
      const jobs = await api(`${base}/actions/runs/${run.id}/jobs`)
      for (const job of jobs.jobs.filter(item => item.conclusion === 'failure')) console.log(JSON.stringify({ repository: name, run: run.id, job: job.id, name: job.name, steps: job.steps.filter(step => step.conclusion === 'failure').map(step => step.name) }))
    }
  } else {
    const repo = await api(base)
    const envs = await api(`${base}/environments`)
    const vars = await api(`${base}/actions/variables`)
    const configured = []
    for (const env of envs.environments) {
      const secrets = await api(`${base}/environments/${env.name}/secrets`)
      configured.push({ name: env.name, secretNames: secrets.secrets.map(secret => secret.name) })
    }
    console.log(JSON.stringify({ repository: name, admin: repo.permissions?.admin, visibility: repo.visibility, environments: configured, stagingDeployEnabled: vars.variables.find(item => item.name === 'STAGING_DEPLOY_ENABLED')?.value === 'true' }))
  }
}
