import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { root } from './tool-path.mjs';

export function expiryTaskDefinition(environment, branch, node = process.execPath, repository = root) {
  if (!['local', 'hosted-canary'].includes(environment) || !branch || !path.isAbsolute(repository) || !path.isAbsolute(node)) throw new Error('Invalid expiry task identity.');
  const name = `NestScout-TestExpiry-${createHash('sha256').update(repository + branch + environment).digest('hex').slice(0, 16)}`;
  const script = path.join(repository, 'scripts/local-test-accounts.mjs');
  const args = `"${script}" ${environment === 'hosted-canary' ? 'hosted-canary ' : ''}sweep`;
  return { name, node, repository, args };
}

export function expiryTaskInvocation(environment, branch, node = process.execPath, repository = root) {
  const definition = expiryTaskDefinition(environment, branch, node, repository);
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  return `$ErrorActionPreference='Stop'\n$env:NODE_NO_WARNINGS='1'\n$env:NODE_OPTIONS=$null\n$taskProcess=Start-Process -FilePath ${quote(definition.node)} -ArgumentList ${quote(definition.args)} -WorkingDirectory ${quote(definition.repository)} -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput ${quote(path.join(definition.repository, '.cache', 'test-account-expiry.log'))} -RedirectStandardError ${quote(path.join(definition.repository, '.cache', 'test-account-expiry.stderr.log'))}\nexit $taskProcess.ExitCode`;
}

export function scheduleTestExpiry(environment, branch) {
  if (process.platform !== 'win32') throw new Error('The current expiry scheduler adapter requires Windows Task Scheduler.');
  const definition = expiryTaskDefinition(environment, branch);
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const legacyInvocation = `$ErrorActionPreference='Continue'\nSet-Location -LiteralPath ${quote(definition.repository)} -ErrorAction Stop\n$env:NODE_NO_WARNINGS='1'\n$env:NODE_OPTIONS=$null\n& ${quote(definition.node)} ${quote(path.join(root, 'scripts/local-test-accounts.mjs'))} ${environment === 'hosted-canary' ? "'hosted-canary' " : ''}'sweep' *> ${quote(path.join(root, '.cache', 'test-account-expiry.log'))}\nexit $LASTEXITCODE`;
  const invocation = expiryTaskInvocation(environment, branch);
  const execute = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const argumentsText = `-WindowStyle Hidden -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(invocation, 'utf16le').toString('base64')}`;
  const legacyArguments = `-WindowStyle Hidden -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(legacyInvocation, 'utf16le').toString('base64')}`;
  const script = `$ErrorActionPreference='Stop'
$name=${quote(definition.name)}
$execute=${quote(execute)}
$arguments=${quote(argumentsText)}
$working=${quote(definition.repository)}
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$existing=Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if($existing){
 $owner=$existing.Principal.UserId
 if($owner -notmatch '^S-1-'){ $owner=([Security.Principal.NTAccount]::new($owner)).Translate([Security.Principal.SecurityIdentifier]).Value }
 if($existing.Actions.Count -ne 1 -or $existing.Actions[0].WorkingDirectory -ne $working -or $owner -ne $sid){throw 'Existing expiry task identity mismatch'}
 $legacyDirect=$existing.Actions[0].Execute -eq ${quote(definition.node)} -and $existing.Actions[0].Arguments -ceq ${quote(definition.args)}
 $legacyPipe=$existing.Actions[0].Execute -eq $execute -and $existing.Actions[0].Arguments -ceq ${quote(legacyArguments)}
 if($legacyDirect -or $legacyPipe) {
  $action=New-ScheduledTaskAction -Execute $execute -Argument $arguments -WorkingDirectory $working
  Set-ScheduledTask -TaskName $name -Action $action | Out-Null
 } elseif($existing.Actions[0].Execute -ne $execute -or $existing.Actions[0].Arguments -cne $arguments){throw 'Existing expiry task action mismatch'}
} else {
 $action=New-ScheduledTaskAction -Execute $execute -Argument $arguments -WorkingDirectory $working
 $trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 30)
 $principal=New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
 $settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
 Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
}
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
$trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 30)
Set-ScheduledTask -TaskName $name -Settings $settings -Trigger $trigger | Out-Null
$t=Get-ScheduledTask -TaskName $name
[pscustomobject]@{task=$name;state=[string]$t.State;intervalMinutes=30;requiresLoggedOnUser=$true} | ConvertTo-Json -Compress`;
  try {
    return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      encoding: 'utf8', timeout: 30000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    }));
  } catch { throw new Error('Expiry task registration failed; verify current-user Task Scheduler permissions without granting Production access.'); }
}
