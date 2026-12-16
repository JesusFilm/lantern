import {spawn} from 'node:child_process';
import {readLimited, requireValue} from './runtime.ts';

// secret-tool is a Linux Secret Service adapter, not an OAuth or credential file.
// Include the original schema attribute so existing libsecret items are found.
export async function keyring<T>(service: string, account?: string, value?: T): Promise<T | undefined> {
  const schema = service === 'ipayroll' ? 'org.lantern.iPayroll' : 'org.lantern.AvailabilityImporter';
  const attrs = ['xdg:schema', schema, 'application', 'lantern', 'service', service];
  if (account) attrs.push('account', account);
  const args = value === undefined ? ['lookup', ...attrs] : ['store', '--label=Lantern availability importer', ...attrs];
  const child = spawn('secret-tool', args, {stdio: ['pipe', 'pipe', 'ignore'], timeout: 30000});
  const closed = new Promise<number | null>((resolve, reject) => {child.once('error', reject); child.once('close', resolve);});
  child.stdin.on('error', () => {});
  child.stdin.end(value === undefined ? undefined : JSON.stringify(value));
  try {
    const [status, output] = await Promise.all([closed, readLimited(child.stdout, 8192)]);
    requireValue(status === 0, 'Secret Service unavailable.');
    if (value === undefined) return JSON.parse(output);
  } finally { if (child.exitCode === null) child.kill(); }
}
